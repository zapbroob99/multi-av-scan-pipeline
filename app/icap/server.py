"""Asyncio ICAP server that fronts the MASP scan pipeline.

Reads an ICAP REQMOD/RESPMOD message, scans the encapsulated file through the
same intake + engines + decision logic as the REST API, and answers allow
(``204``) or block (``200`` with a replacement HTTP response). Fail-closed:
if a definitive verdict is not reached inside the wait window, the transfer is
blocked.
"""

from __future__ import annotations

import asyncio
import json
from dataclasses import replace

from starlette.concurrency import run_in_threadpool

from app.database import init_db, set_setting
from app.icap import activity
from app.icap import protocol
from app.services import icap_routes
from app.icap.config import IcapConfig, load_icap_config
from app.services.ingest import UploadTooLargeError, store_bytes
from app.services.decisions import ScanDecision
from app.services.profile_policy import NOT_ALLOWED, PolicyRejectedError, archive_handling, not_allowed
from app.services.scan_intake import (
    enqueue_scan_from_stored_sample,
    scan_is_terminal,
    wait_for_settled_batch,
    wait_for_terminal_scan,
)
from app.services.scan_assessment import archive_decision, resolve_scan_decision
from app.services.service_clients import (
    resolve_profile_routing,
    identity_for_service_client_key,
    profile_snapshot_json,
)

ICAP_SOURCE = "icap"
_MAX_HEAD_BYTES = 64 * 1024


class IcapBodyError(Exception):
    """The encapsulated body could not be read as a complete, well-formed unit.

    Raised instead of silently returning a truncated buffer, so a framing
    anomaly is never scanned as if it were the whole file. The caller maps it to
    the configured fail policy (block when fail-closed).
    """


class IcapBodyTooLargeError(IcapBodyError):
    """The encapsulated body exceeded the configured size cap while reading."""


def log(message: str) -> None:
    print(f"[icap] {message}", flush=True)


# Docker's userland port proxy rewrites the source address of forwarded
# connections to the bridge gateway, so every client can arrive as the same
# private address. When that happens the app-level allowlist cannot tell clients
# apart and the HOST FIREWALL is the only real source restriction. MASP cannot
# detect this from inside the container with certainty -- it only ever sees the
# address it is given -- so it reports the observed address on every connection
# and flags the private-range case, which is what the operator has to check
# against the real client during acceptance.
_PRIVATE_IPV4_PREFIXES = ("10.", "192.168.", "172.")


def looks_like_container_gateway(peer_ip: str | None) -> bool:
    """Heuristic: does this source address look like a NAT/bridge gateway?

    Deliberately conservative and advisory only -- it never changes the
    allow/reject outcome, it only annotates the log so an operator can tell a
    real client address from a rewritten one.
    """
    if not peer_ip:
        return False
    if peer_ip.startswith(("10.", "192.168.")):
        return True
    if peer_ip.startswith("172."):
        try:
            second = int(peer_ip.split(".")[1])
        except (IndexError, ValueError):
            return False
        return 16 <= second <= 31
    return False


def describe_peer(peer_ip: str | None) -> str:
    if peer_ip is None:
        return "unknown source"
    if looks_like_container_gateway(peer_ip):
        return f"{peer_ip} (private address; may be a NAT/bridge gateway rather than the real client)"
    return str(peer_ip)


_READ_SUBBLOCK_BYTES = 64 * 1024


async def _read(awaitable, timeout: float | None):
    """Await a single read op with an optional idle deadline.

    The deadline bounds how long one read may block with no progress; a stall
    becomes a fail-closed body error. It is not a total-transfer deadline —
    :func:`_read_exact_idle` renews it per sub-block so a large but steadily
    flowing body is not penalized.
    """
    if timeout is None or timeout <= 0:
        return await awaitable
    try:
        return await asyncio.wait_for(awaitable, timeout)
    except asyncio.TimeoutError as exc:
        raise IcapBodyError("read timed out") from exc


async def _read_exact_idle(
    reader: asyncio.StreamReader, size: int, idle_timeout: float | None
) -> bytes:
    """Read exactly ``size`` bytes, applying ``idle_timeout`` per sub-block read.

    Progress (any bytes) resets the idle deadline, so a large chunk arriving
    steadily never times out, while a peer that goes silent mid-chunk does. EOF
    before ``size`` bytes is a truncated body.
    """
    buffer = bytearray()
    while len(buffer) < size:
        want = min(_READ_SUBBLOCK_BYTES, size - len(buffer))
        block = await _read(reader.read(want), idle_timeout)
        if not block:
            raise IcapBodyError("truncated chunk in encapsulated body")
        buffer += block
    return bytes(buffer)


async def read_chunked_body(
    reader: asyncio.StreamReader,
    *,
    max_bytes: int | None = None,
    already_read: int = 0,
    read_timeout: float | None = None,
) -> tuple[bytes, bool]:
    """Read one HTTP chunked stream. Returns (decoded bytes, is_ieof).

    The cumulative size cap is enforced *while reading* (``already_read`` carries
    bytes counted by an earlier preview read of the same body), so an oversized
    transfer is rejected before it is fully buffered. Any framing anomaly — a
    non-hex chunk size, a truncated chunk, or EOF before the terminating
    zero-chunk — raises :class:`IcapBodyError` rather than returning a partial
    body.
    """
    out = bytearray()
    is_ieof = False
    while True:
        size_line = await _read(reader.readline(), read_timeout)
        if not size_line:
            raise IcapBodyError("connection closed before the chunked body ended")
        if not size_line.endswith(b"\r\n"):
            raise IcapBodyError(f"chunk size line not terminated by CRLF: {size_line!r}")
        head, _, ext = size_line.strip().partition(b";")
        if b"ieof" in ext:
            is_ieof = True
        try:
            chunk_size = int(head or b"0", 16)
        except ValueError as exc:
            raise IcapBodyError(f"invalid chunk size: {size_line!r}") from exc
        if chunk_size < 0:
            raise IcapBodyError(f"negative chunk size: {size_line!r}")
        if chunk_size == 0:
            # Terminating chunk: the stream must close with exactly a blank CRLF.
            # A missing final CRLF (EOF) or an unexpected chunk trailer is
            # malformed and fails closed.
            terminator = await _read(reader.readline(), read_timeout)
            if terminator != b"\r\n":
                raise IcapBodyError(f"chunked body not closed by a blank line: {terminator!r}")
            break
        if max_bytes is not None and already_read + len(out) + chunk_size > max_bytes:
            raise IcapBodyTooLargeError(
                f"chunked body exceeds {max_bytes} bytes"
            )
        chunk = await _read_exact_idle(reader, chunk_size, read_timeout)
        try:
            trailer = await _read(reader.readexactly(2), read_timeout)
        except asyncio.IncompleteReadError as exc:
            raise IcapBodyError("truncated chunk in encapsulated body") from exc
        if trailer != b"\r\n":
            raise IcapBodyError(f"chunk not terminated by CRLF: {trailer!r}")
        out += chunk
    return bytes(out), is_ieof


async def read_encapsulated_body(
    head: protocol.IcapHead,
    reader: asyncio.StreamReader,
    writer: asyncio.StreamWriter,
    *,
    max_bytes: int | None = None,
    read_timeout: float | None = None,
) -> tuple[bytes, bytes]:
    """Read the encapsulated HTTP header block + body, honoring Preview.

    Returns ``(http_header_bytes, body_bytes)``. The header block is kept (not
    discarded) so an allow can be answered by echoing the original message back
    when the client did not offer ``Allow: 204``.
    """
    # RFC 3507 requires REQMOD/RESPMOD to carry an Encapsulated header that ends
    # in a body or null-body section. A missing or malformed one must fail closed
    # — without this, an absent/garbled header parses to "no body" and the
    # request is allowed through completely unscanned.
    raw_encapsulated = head.headers.get("encapsulated")
    if raw_encapsulated is None or not protocol.encapsulated_well_formed(
        raw_encapsulated, head.method
    ):
        raise IcapBodyError(
            f"missing or malformed Encapsulated header: {raw_encapsulated!r}"
        )

    hdr_len = protocol.header_block_length(head.encapsulated)
    if hdr_len > _MAX_HEAD_BYTES:
        raise IcapBodyError(
            f"encapsulated header block of {hdr_len} bytes exceeds "
            f"{_MAX_HEAD_BYTES}"
        )
    http_header = b""
    if hdr_len:
        try:
            http_header = await _read(reader.readexactly(hdr_len), read_timeout)
        except asyncio.IncompleteReadError as exc:
            raise IcapBodyError("truncated encapsulated header block") from exc

    if protocol.body_section(head.encapsulated) is None:
        return http_header, b""  # null-body: nothing to scan

    body, is_ieof = await read_chunked_body(
        reader, max_bytes=max_bytes, read_timeout=read_timeout
    )
    has_preview = "preview" in head.headers
    if has_preview and not is_ieof:
        # The client sent only a preview; ask for the rest, then append it. The
        # size cap carries the preview bytes already read so the combined body
        # is bounded.
        writer.write(protocol.build_continue())
        await writer.drain()
        rest, _ = await read_chunked_body(
            reader,
            max_bytes=max_bytes,
            already_read=len(body),
            read_timeout=read_timeout,
        )
        body += rest
    return http_header, body


def client_accepts_204(head: protocol.IcapHead) -> bool:
    """RFC 3507 4.6: a 204 is only legal when the client offered ``Allow: 204``
    or sent a preview (a preview may always be answered with 204)."""
    allow_values = {value.strip() for value in head.header("allow").split(",")}
    if "204" in allow_values:
        return True
    return "preview" in head.headers


def _snapshot(scan) -> dict:
    try:
        value = json.loads(getattr(scan, "profile_snapshot_json", None) or "{}")
    except (TypeError, json.JSONDecodeError):
        return {}
    return value if isinstance(value, dict) else {}


def judges_every_member(scan) -> bool:
    return (scan is not None and scan.batch_id is not None and getattr(scan, "scan_role", "") == "container"
            and archive_handling(_snapshot(scan)) == "scan_members")


# What the person whose upload or download was refused sees. It names the kind
# of reason only: "malware detected" is said only when an engine detected
# something. A file the client's rules refuse is told its NOT_ALLOWED message,
# from the same table the ledger and the report label it with.
MESSAGE_MALWARE = "Blocked by MASP: malware detected."
MESSAGE_ARCHIVE_MEMBER = "Blocked by MASP: a file inside the archive was blocked."
MESSAGE_ARCHIVE_UNSCANNED = "Blocked by MASP: the archive could not be fully checked."
MESSAGE_NOT_ASSESSED = "Blocked by MASP: the file could not be fully scanned."
MESSAGE_NOT_FINISHED = "Blocked by MASP: the scan did not finish in time."
MESSAGE_NOT_SCANNED = "Blocked by MASP: the file could not be scanned."
MESSAGE_UNREADABLE = "Blocked by MASP: the transfer could not be read completely."
MESSAGE_TOO_LARGE = NOT_ALLOWED["size"].message

_DECISION_MESSAGES = {
    "malware_detected": MESSAGE_MALWARE,
    "archive_member_blocked": MESSAGE_ARCHIVE_MEMBER,
    "archive_incomplete": MESSAGE_ARCHIVE_UNSCANNED,
    "archive_member_unscanned": MESSAGE_ARCHIVE_UNSCANNED,
}
_NOT_ALLOWED_POLICIES = {"profile_content_policy", "profile_archive_policy", "profile_rule_block"}


def decision_message(decision: ScanDecision, scan=None) -> str:
    """The end-user message for a block decision; anything not malware is said as such."""
    if decision.policy in _NOT_ALLOWED_POLICIES:
        entry = not_allowed(_snapshot(scan))
        if entry is not None:
            return entry.message
    return _DECISION_MESSAGES.get(decision.policy, MESSAGE_NOT_ASSESSED)


def resolve_icap_action(scan, config: IcapConfig, decision: ScanDecision | None = None) -> tuple[str, str, str]:
    """Map a (possibly unfinished) scan to 'allow' or 'block', the operator's reason
    and the end user's message.

    The gateway adds no rule of its own here: MASP_ICAP_BLOCK_ARCHIVES is applied
    at intake as a not-allowed violation, so the scan's decision already holds it.
    """
    fail_action = "block" if config.fail_closed else "allow"
    if scan is None or not scan_is_terminal(scan):
        return fail_action, "Blocked: scan did not finish within the wait window", MESSAGE_NOT_FINISHED
    if decision is None:
        decision = resolve_scan_decision(scan)
    if decision.action == "wait":
        return fail_action, "Blocked: archive members did not finish within the wait window", MESSAGE_NOT_FINISHED
    explained = (decision.policy.startswith("archive_") or decision.policy in _NOT_ALLOWED_POLICIES)
    reason = f"Blocked: {decision.reason}" if explained else "Blocked by scan decision"
    if decision.action == "block":
        return "block", reason, decision_message(decision, scan)
    if decision.action == "review" and config.block_on_review:
        return "block", reason, MESSAGE_NOT_ASSESSED
    return "allow", "", ""


async def scan_and_decide(
    filename: str,
    content_type: str,
    data: bytes,
    config: IcapConfig,
) -> tuple[str, str]:
    """Store, scan, wait, and return ('allow' or 'block', end-user message). Never raises."""
    if not data:
        return "allow", ""  # nothing to scan
    try:
        stored_sample = store_bytes(
            filename, content_type, data, max_size_bytes=config.max_bytes
        )
    except UploadTooLargeError:
        log(f"{filename}: over size cap -> {'block' if config.fail_closed else 'allow'}")
        activity.count("fail_actions")
        activity.event("fail_action", f"Upload over the size cap -> {'block' if config.fail_closed else 'allow'}")
        return ("block", MESSAGE_TOO_LARGE) if config.fail_closed else ("allow", "")

    try:
        loop = asyncio.get_running_loop()
        started = loop.time()
        identity = identity_for_service_client_key(config.service_client_key)
        identity, engines = resolve_profile_routing(identity, source=ICAP_SOURCE)
        # Off the event loop: a profile that inspects archives opens them here.
        scan = await run_in_threadpool(
            enqueue_scan_from_stored_sample,
            stored_sample,
            case_name="ICAP",
            priority="Normal",
            note="Submitted via ICAP gateway.",
            source=ICAP_SOURCE,
            engines=engines,
            service_client_id=identity.client.id,
            scan_profile_id=identity.profile.id,
            profile_snapshot_json=profile_snapshot_json(identity, engines),
            refuse_archives=config.block_archives,
        )
        scan = await wait_for_terminal_scan(scan.id, config.wait_seconds)
        decision = None
        if scan is not None and scan_is_terminal(scan) and judges_every_member(scan):
            # The archive is decided on all of its members, inside the same window.
            remaining = config.wait_seconds - (loop.time() - started)
            settled = await wait_for_settled_batch(scan.batch_id, remaining)
            decision = await run_in_threadpool(archive_decision, scan) if settled else ScanDecision(
                action="wait", label="Wait", tone="neutral", confidence="low",
                policy="archive_members_in_progress", reason="Archive members are still being scanned.",
                reasons=["Archive members are still being scanned."])
        action, reason, message = resolve_icap_action(scan, config, decision)
        log(f"{filename} (scan {stored_sample.sha256[:12]}): {action}")
        activity.count("allowed" if action == "allow" else "blocked")
        if action == "block":
            activity.event("blocked", reason, scan_id=scan.id if scan else None)
        return action, message
    except PolicyRejectedError as exc:
        # A decision, not a failure: the client's profile refuses this content,
        # so it is blocked whatever the fail mode, and no scan was created.
        log(f"{filename}: rejected by profile policy ({exc.kind}) -> block")
        activity.count("policy_rejected")
        activity.event("policy_rejected", f"{filename}: {exc.reason}")
        return "block", exc.not_allowed.message
    except Exception as exc:  # noqa: BLE001 - fail-closed on any orchestration error
        log(f"{filename}: scan error {exc!r} -> {'block' if config.fail_closed else 'allow'}")
        activity.count("errors")
        activity.event("error", f"Scan error {exc!r} -> {'block' if config.fail_closed else 'allow'}")
        return ("block", MESSAGE_NOT_SCANNED) if config.fail_closed else ("allow", "")


async def respond_fail_action(
    writer: asyncio.StreamWriter,
    head: protocol.IcapHead,
    config: IcapConfig,
    reason: str,
) -> None:
    """Answer a request that could not be scanned, per the configured fail mode.

    Used when the body cannot be read as a complete unit. A non-204 allow cannot
    be expressed (the original body was never fully/validly read, so it cannot be
    echoed), so block is the safe fallback there.
    """
    action = "block" if config.fail_closed else "allow"
    log(f"{reason} -> {action}")
    activity.count("fail_actions")
    activity.event("fail_action", f"{reason} -> {action}")
    if action == "allow" and client_accepts_204(head):
        writer.write(protocol.build_no_content())
    else:
        writer.write(protocol.build_block_response(message=MESSAGE_UNREADABLE))
    await writer.drain()


async def _acquire_scan_slot(
    semaphore: asyncio.Semaphore, timeout: float | None
) -> bool:
    """Acquire a scan slot within ``timeout``. Returns False on timeout."""
    if timeout is None or timeout <= 0:
        await semaphore.acquire()
        return True
    try:
        await asyncio.wait_for(semaphore.acquire(), timeout)
        return True
    except asyncio.TimeoutError:
        return False


async def handle_modification(
    head: protocol.IcapHead,
    reader: asyncio.StreamReader,
    writer: asyncio.StreamWriter,
    config: IcapConfig,
) -> bool:
    """Handle one REQMOD/RESPMOD. Returns whether the connection may be reused.

    A body framing error leaves the stream desynchronized, so the connection is
    closed (returns False) after answering; a normal request keeps it alive.
    """
    body_reader = read_encapsulated_body(
        head,
        reader,
        writer,
        max_bytes=config.max_bytes,
        read_timeout=config.read_timeout_seconds,
    )
    try:
        # A total body deadline bounds slow-drip clients that keep resetting the
        # per-read idle timeout (e.g. one byte just under the idle window), which
        # would otherwise hold a scan slot indefinitely.
        if config.body_timeout_seconds and config.body_timeout_seconds > 0:
            http_header, data = await asyncio.wait_for(
                body_reader, config.body_timeout_seconds
            )
        else:
            http_header, data = await body_reader
    except asyncio.TimeoutError:
        await respond_fail_action(writer, head, config, "total body deadline exceeded")
        return False
    except IcapBodyTooLargeError:
        await respond_fail_action(writer, head, config, "body over size cap")
        return False
    except (IcapBodyError, asyncio.IncompleteReadError) as exc:
        await respond_fail_action(writer, head, config, f"unreadable body: {exc!r}")
        return False

    # The encapsulated HTTP message names the file (download path, disposition,
    # multipart part); without one the method keeps naming it as before.
    named, content_type = protocol.encapsulated_file_info(http_header, data)
    filename = named or f"icap_{head.method.lower()}.bin"
    action, message = await scan_and_decide(filename, content_type or "application/octet-stream", data, config)

    if action == "allow":
        if client_accepts_204(head):
            writer.write(protocol.build_no_content())
        else:
            # Client did not offer Allow: 204 — echo the original message back.
            writer.write(
                protocol.build_unmodified_response(head.encapsulated, http_header, data)
            )
    else:
        writer.write(protocol.build_block_response(message=message or MESSAGE_NOT_SCANNED))
    await writer.drain()
    return True


async def handle_connection(
    reader: asyncio.StreamReader,
    writer: asyncio.StreamWriter,
    config: IcapConfig,
    scan_slots: asyncio.Semaphore | None = None,
) -> None:
    peer = writer.get_extra_info("peername")
    peer_ip = peer[0] if isinstance(peer, tuple) else None
    managed_source = False
    if config.allowed_ips and peer_ip not in config.allowed_ips:
        try:
            routes = await run_in_threadpool(icap_routes.read)
            managed_source = any(peer_ip in route.allowed_ips for route in routes.routes)
        except Exception as exc:  # noqa: BLE001 - a broken route table cannot widen access
            log(f"ICAP route lookup failed: {exc!r}")
    if config.allowed_ips and peer_ip not in config.allowed_ips and not managed_source:
        log(f"rejected connection from {describe_peer(peer_ip)} (not in allowlist)")
        activity.count("connections_rejected")
        activity.event("rejected", "Connection refused: source is not in MASP_ICAP_ALLOWED_IPS", peer=describe_peer(peer_ip))
        if looks_like_container_gateway(peer_ip):
            log(
                "hint: if this is a NAT/bridge gateway rather than the client's real "
                "address, the allowlist cannot distinguish clients -- fix the network "
                "path (bind ICAP to the private host interface, disable the userland "
                "proxy or use host networking) and treat the host firewall as the "
                "authoritative source restriction"
            )
        writer.close()
        return
    # Report the observed source on accepted connections too. Without this the
    # only way to learn what address MASP actually sees is to be rejected by it,
    # which is exactly the check the pilot acceptance has to perform.
    log(f"accepted connection from {describe_peer(peer_ip)}")
    activity.count("connections_accepted")

    read_timeout = config.read_timeout_seconds
    try:
        while True:
            try:
                raw_head = await _read(reader.readuntil(b"\r\n\r\n"), read_timeout)
            except (asyncio.IncompleteReadError, asyncio.LimitOverrunError):
                break
            except IcapBodyError:
                # Idle read timeout on the request line: drop a stalled peer.
                break

            try:
                head = protocol.parse_head(raw_head)
            except protocol.IcapProtocolError as exc:
                log(f"bad request from {peer_ip}: {exc}")
                activity.event("bad_request", f"Malformed ICAP request: {exc}", peer=describe_peer(peer_ip))
                writer.write(protocol.build_bad_request())
                await writer.drain()
                break

            try:
                route = await run_in_threadpool(
                    icap_routes.resolve, head.service, config.service_name, config.service_client_key
                )
            except Exception as exc:  # noqa: BLE001 - invalid routing must fail closed
                log(f"ICAP route lookup failed: {exc!r}")
                writer.write(protocol.build_block_response(message=MESSAGE_NOT_SCANNED))
                await writer.drain()
                break
            if route is None or (route.allowed_ips and peer_ip not in route.allowed_ips) or (
                not route.allowed_ips and config.allowed_ips and peer_ip not in config.allowed_ips
            ):
                activity.count("connections_rejected")
                activity.event("rejected", "Unknown ICAP service or source not allowed", peer=describe_peer(peer_ip))
                writer.write(protocol.build_block_response(message=MESSAGE_NOT_SCANNED))
                await writer.drain()
                break
            request_config = replace(config, service_client_key=route.client_key)

            if head.method == "OPTIONS":
                writer.write(
                    protocol.build_options_response(
                        preview_bytes=request_config.preview_bytes,
                        max_connections=request_config.max_connections,
                    )
                )
                await writer.drain()
                continue

            if head.method in {"REQMOD", "RESPMOD"}:
                activity.request()
                # Admission control: bound concurrent in-flight scans (the
                # expensive part). Beyond the limit a request waits only up to the
                # admission timeout; if no slot frees it fails closed rather than
                # queueing unboundedly. The body is still unread at that point, so
                # the desynchronized connection is closed.
                if scan_slots is None:
                    keep_alive = await handle_modification(head, reader, writer, request_config)
                elif not await _acquire_scan_slot(scan_slots, config.admission_timeout_seconds):
                    await respond_fail_action(
                        writer, head, request_config, "admission timeout (no scan slot)"
                    )
                    break
                else:
                    try:
                        keep_alive = await handle_modification(head, reader, writer, request_config)
                    finally:
                        scan_slots.release()
                if not keep_alive:
                    break
                continue

            # Unsupported method: refuse cleanly.
            writer.write(protocol.build_method_not_allowed())
            await writer.drain()
    except (ConnectionResetError, BrokenPipeError):
        pass
    finally:
        try:
            writer.close()
        except Exception:  # noqa: BLE001
            pass


async def serve(config: IcapConfig | None = None) -> None:
    config = config or load_icap_config()
    init_db()

    scan_slots = asyncio.Semaphore(config.max_connections)

    async def _client(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        await handle_connection(reader, writer, config, scan_slots)

    server = await asyncio.start_server(_client, config.host, config.port)
    activity.ACTIVITY = activity.IcapActivity(config)
    flusher = asyncio.create_task(_flush_activity(activity.ACTIVITY))
    log(
        f"MASP ICAP gateway listening on {config.host}:{config.port} "
        f"(service '{config.service_name}', client '{config.service_client_key}', "
        f"wait {config.wait_seconds}s, "
        f"fail-{'closed' if config.fail_closed else 'open'})"
    )
    if config.allowed_ips:
        log(
            f"source allowlist active ({len(config.allowed_ips)} entries); it matches the "
            "address this process observes, which is not necessarily the client's real "
            "address behind NAT or a container port proxy -- confirm with the "
            "'accepted connection from ...' lines and keep the host firewall as the "
            "authoritative restriction"
        )
    else:
        log(
            "source allowlist EMPTY: every source that can reach this port is accepted; "
            "the host firewall is the only source restriction"
        )
    try:
        async with server:
            await server.serve_forever()
    finally:
        flusher.cancel()


async def _flush_activity(recorder: activity.IcapActivity) -> None:
    """Publish the activity record; it is also the console's gateway heartbeat."""
    while True:
        try:
            await asyncio.to_thread(set_setting, recorder.key, recorder.snapshot())
        except Exception as exc:  # noqa: BLE001 - visibility must never stop the gateway
            log(f"activity record not written: {exc!r}")
        await asyncio.sleep(activity.FLUSH_SECONDS)


def main() -> None:
    try:
        asyncio.run(serve())
    except KeyboardInterrupt:
        log("shutting down")


if __name__ == "__main__":
    main()
