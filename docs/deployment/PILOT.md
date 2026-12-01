# MASP Single-Host Pilot

## What this release runs

- One application image serves the integration API (`/api/v1/*`), remote worker
  control (`/api/v1/worker-control/*`), the browser API (`/api/ui/v1/*`) and the
  browser console at `/console/`, all on port 8000. The image builds the console
  in a Node stage; the host needs neither Node nor a separate web server.
- The server-rendered legacy UI is retired. Former pages such as `/`,
  `/scans/{id}`, `/engines` and `/system` redirect to their console screens, and
  its form endpoints no longer exist. `docker-compose.frontend.yml` (nginx serving
  the same build) remains an optional overlay for local work only.
- Processes: `app`, `worker` (Linux engines), and the opt-in profiles `icap`,
  `deferred` (copies referenced objects), `manifest` (reads upload manifests from
  the same read-only share) and `notifications` (SIEM webhook).

## Upgrade notes

### Offline YARA packages (pilot.33)

Open **Scan infrastructure > Engines > YARA > Rules**. Choose the prepared
source ZIP under **Rule packages**, select **Validate package**, then review
and confirm activation. Refresh after an uncertain response. **Restore previous
set** switches back to the previous package or local files. Existing scans may
finish with their original package. The report records its SHA-256.

Verify YARA is included in the scan profile being used and request a worker
health check after deployment. The default pilot app and Linux worker share the
rules directory. Remote workers need the same source package and selection on
their configured directory; uploading here does not distribute it automatically.
Keep old package directories while scans can still use them. Backup/restore
already includes the rules directory and its active selection.

Use **Local rule files** for individual files. They are used when no package is
active. Package metadata includes a rule declaration count, source version,
source URL and license. Compilation rejects duplicate identifiers and unresolved
dependencies. Informational categories (packer, hunting, indicator, metadata)
retain findings without a detection. Other matches use recorded severity, with
medium as the default; confidence is an adapter value, not a false-positive
probability.

To prepare future packages on the builder, run `tools/build_yara_package.py
--help`. Keep source licenses and attribution with the ZIP. Source packages
are compiled on trusted hosts using the installed YARA version. Upload limits
are 4 MiB compressed and 32 MiB expanded. Validation allows up to 60 seconds
for compilation. Deployment-scale throughput and false-positive evaluation
against institutional files remain outstanding.


### Deployment branding (pilot.31)

Release builders can supply a local JSON file to `package_pilot_release.py
--brand-file PATH`. Provide a `name` and a `glyph` (SVG path data on a
64 by 64 canvas). The console, printed report and browser tab use the packaged
identity. The default build uses MASP. Keep proprietary assets outside Git.
Existing installs keep the same service names, environment keys and data.

### Find directory users and role groups (pilot.28)

1. Open **Administration > Directory sign-in** with a local administrator account.
   For initial setup, save the host, TLS settings, search account, its password
   and the common base DN with LDAP off. Active Directory accepts a full DN,
   UPN or `DOMAIN\username` as the search account.
2. Under **Search directory**, choose **Users** and enter at least the first two
   characters of a short username. Results use the saved filter and base.
   **Use as test username** fills the sign-in test. With the default filter
   `(sAMAccountName={username})`, enter the short account name without a domain.
3. Choose **Groups** and search by the start of the group common name. Select
   **Use as administrator group** or **Use as analyst group**, check the full DN
   and confirm **Review LDAP changes** to save it. The search displays at most
   20 matches. Narrow the prefix if the list is limited. Groups outside the
   search base can still be mapped by entering their full DN manually.
4. Run **Test LDAP connection** with the test user's password and expected role.
   A rejected search account points to the saved bind identity or credential.
   A successful search with zero matches points to the username, base, filter
   or visibility. LDAP code 32 indicates a missing base and 50 reports
   insufficient access. A role mismatch after sign-in calls for checking the
   user's direct membership. Once verified, enable LDAP and save.

Searching and testing do not create accounts. The first successful sign-in
creates the MASP directory user and subsequent sign-ins recalculate its role.

### LDAP setup and connection recovery (pilot.27)

Install the single-file update without wizard flags and sign in with a local
administrator. In **Administration > Directory sign-in**, keep LDAP off during initial
setup. Save the directory host (certificate DNS name), port/TLS method, bind
account DN/password, user search base and at least one direct role-group DN.
Under Advanced settings add the public PEM CA chain when using an internal CA.
Test the saved settings with an actual directory username, its password and the
expected role. After successful verification enable LDAP and confirm the save.
Verify a new sign-in in a separate browser session before closing the local one.

Save stores settings without contacting the directory. If the browser loses
its connection, reopen the console using its normal intranet URL or restore the
SSH tunnel for localhost access. Select **Reload LDAP** to inspect the current
settings before deciding whether to save again. Tests connect from the MASP
application to the directory. Verify the corresponding DNS, TCP port, TLS
trust and directory settings if the server reports a directory error. The
browser stops waiting after 15 seconds for reads/writes and 60 seconds for
tests. A client timeout can leave the outcome of a server operation unknown.

### Console-managed LDAP (pilot.26)

Upgrade an existing pilot with
`sudo bash /tmp/masp-pilot-0.1.0-pilot.26-install.run`.
Open **Administration > Directory sign-in** as an administrator. Existing deployment
settings appear on first load. Enter directory host, TLS method, search-account
DN/password, search base and role-group DNs.
Advanced settings include directory attributes, timeouts and public PEM CA
certificates. Save with the switch off while preparing a connection, use
**Test saved settings**, then enable and save it.

LDAP testing asks for a test user's username, password and expected role. It
checks credentials, group mapping and local-username collisions. Test results describe one request. A test
uses the displayed saved revision and is refused after a concurrent edit.

Search-account passwords can be replaced at any time. Blank keeps
the existing credential. First save copies an inherited environment credential
into encrypted database storage. New logins read current settings
without restarting the app. Existing sign-in sessions follow their existing
lifecycle. Preserve a working local administrator account for recovery.
The console record replaces that provider's environment configuration. After
saving here, change the connection in the console. Installer wizard flags
configure and test environment fallbacks only.

Credentials use the existing `MASP_SECRET_ENCRYPTION_KEY` outside the database.
Keep this key with deployment backups. The pilot upgrade generates it when
empty or still a placeholder, and preserves an existing configured key.
Other deployments must configure a valid Fernet key before saving a credential.
All API processes must run pilot.26 or newer before console overrides are used.
Older processes read environment configuration only.

### Single-file offline upgrade

For an existing pilot registered at `/opt/masp/current`, copy the generated
`masp-pilot-<version>-install.run` to the server, for example into `/tmp`, then run
`sudo bash /tmp/masp-pilot-<version>-install.run`.
The installer checks its payload, extracts a new release under `/opt/masp`, and
invokes the existing upgrade flow with the bundled image. That flow carries the
settings forward, backs up the installation, switches versions and runs acceptance
checks. Confirm the upgrade when prompted. Services stop briefly during backup
and switching. A successful run ends with `MASP upgraded`.

The single-file artifact includes the application image. Existing PostgreSQL and
ClamAV images stay on the server. For another installation root, set
`MASP_INSTALL_ROOT` in the root environment. First installation uses the offline
installation procedure below.

For a failed attempt, follow the error and rollback instructions in the log at
`/var/log/masp-upgrade.log`. The extracted release and temporary offline image
remain available so the underlying upgrade can be resumed. An existing release
directory is preserved and reported on a repeated installer run.

Build the single file after packaging and exporting the matching Docker image
with `python tools/package_pilot_installer.py --release dist/masp-pilot-<version>.zip
--image dist/masp-pilot-<version>-image.tar`.
`bash masp-pilot-<version>-install.run --check` verifies its payload without
installing. The adjacent `.run.sha256` records the complete installer's checksum.

From pilot.20, clamd reports archives it could not fully scan (a scan limit inside the archive)
and encrypted archives and PDFs instead of answering OK. MASP records them as "ClamAV could not
scan", not as malware, and the client's profile decides: a profile whose inconclusive choice is
Block now blocks password-protected zips and PDFs that were previously allowed as clean.

- Rebuild the image and run every API, worker and intake process at the same
  version. Storage grants, user-management locks and fenced scan finalization
  assume no mixed old/new writers.
- Startup migrations add columns, tables and indexes in place and not
  concurrently. On a large existing history, take a backup and schedule a
  maintenance window; see also the one-time `samples.size_bytes` migration in
  the security checklist.
- Tell integrators about two outcome changes: a scan in which no engine
  completed now ends `failed` with no risk score instead of `completed` with zero
  risk, and a clean scan records `info`/0 instead of `low`/10.
  `decision.action` is unchanged.
- `MASP_SHOW_DEV_LOGIN_HINTS` was removed; delete it from the environment file.
- Linux workers also run the built-in `file_type` and `hash_list` engines by
  default. An explicit `MASP_WORKER_ENGINE_KEYS` must list them to run them.
- Set `MASP_FORWARDED_ALLOW_IPS` for the TLS proxy (see
  [TLS reverse proxy](PRODUCTION.md#tls-reverse-proxy)). Without it the console
  cannot save anything behind HTTPS and remote workers are refused.

Console read paths are bounded, which is not a capacity guarantee. Before
promotion, repeat `tools/benchmark_browser_postgres.py` against an isolated
loopback acceptance database with deployment-shaped rows and worker writes; the
tool destroys the target `public` schema and refuses deployed hosts. The history
of individual console slices and their bounds is in
[frontend separation](../architecture/FRONTEND_SEPARATION.md).

This runbook deploys a single-host pilot on one Linux VM. The stack
contains the web/admin application, REST API, ICAP gateway, one Linux worker,
ClamAV, YARA, Static Metadata, and a private bundled PostgreSQL. Defender and
ESET are deliberately excluded from this stage.

## Topology

```text
Admin / REST clients --HTTPS/443--> reverse proxy --HTTP/8000--> MASP app
Storage ICAP client ---private TCP/1344-------------------------> MASP ICAP

MASP app + ICAP + worker --> private compose network --> PostgreSQL + ClamAV
                                    |
                                    +--> /srv/masp/storage
```

PostgreSQL has no published host port. Samples use a host directory instead of
an opaque Docker volume so it can later be exported to remote Defender or ESET
workers. Opening PostgreSQL or sharing storage is not required for this pilot.

## Host prerequisites

- Supported enterprise Linux, 8 vCPU, 16 GB RAM, and 150-200 GB disk.
- Docker Engine and Docker Compose v2.
- Static IP, DNS, NTP, and SSH from the administration network.
- Persistent `/srv/masp/storage` and sufficient backup capacity.
- DNS and HTTPS certificate for the admin/REST endpoint.
- Outbound DNS and HTTPS to the approved image registry and ClamAV update
  service, or an institution-managed mirror.
- An agreed host antivirus exclusion for the storage directory (see below).

## Host antivirus exclusion

The storage directory holds real malware by design. Host endpoint protection
will treat it as an active infection: it quarantines or deletes the samples,
which corrupts scan records, destroys evidence, and can leave the platform
looping on files that vanish underneath it. On some products it will also flag
the MASP host itself as compromised.

Before the first sample arrives, agree with the security team on an exclusion
covering the whole storage tree, including the `samples/` and `staging/`
subdirectories:

```text
/srv/masp/storage/**
```

Requirements for the exclusion:

- **Scope it to the path, not to a process**, because samples are written by the
  containerized services and read by the engine containers.
- **Do not exclude the rest of the host.** The exclusion is for the sample store
  only; the operating system, Docker, and MASP binaries stay protected.
- **Compensating control:** the directory is `0750` and owned by the
  unprivileged container id, samples are stored non-executable, and nothing in
  MASP ever executes a sample. The engines are the intended reader.
- **Record it** in the change ticket. An exclusion silently removed during a
  later endpoint-policy rollout is a common cause of "MASP suddenly loses
  samples"; if that symptom appears, re-check the exclusion first.
- Mount the storage filesystem `noexec,nosuid,nodev` so an excluded directory
  still cannot be used to run anything.

Required inbound flows:

| Source | Destination | Port | Purpose |
|---|---|---:|---|
| Admin and REST clients | HTTPS proxy/LB | 443/TCP | Admin UI and REST API |
| Storage ICAP nodes | MASP private IP | 1344/TCP | Upload scanning |
| Admin jump hosts | MASP Linux VM | 22/TCP | Operations |

ICAP is plain RFC 3507 TCP. Keep it on a private network and restrict the host
firewall to the configured storage client nodes.

### The host firewall is the authoritative source restriction

`MASP_ICAP_ALLOWED_IPS` matches the source address the ICAP process *observes*,
which is not always the client's real address. Docker's userland port proxy
rewrites forwarded connections to the bridge gateway, so every client can arrive
as the same private address (`172.18.0.1` was observed on this pilot). When that
happens the allowlist cannot distinguish clients at all — it either accepts
everything that reaches the port or rejects everything — and **only the host
firewall actually restricts sources**. Configure the firewall accordingly and
treat the allowlist as defense in depth, never as the primary control.

MASP cannot determine this from inside the container, so it reports what it
sees. Every connection logs its observed source, and private-range addresses are
flagged as possibly rewritten:

```bash
docker compose -p masp-pilot -f docker-compose.pilot.yml \
  --env-file .env.pilot logs icap | grep -E 'accepted connection|rejected connection'
```

**Verify during acceptance, from the real client node** (not from the host):
connect and read that line. If it shows the client's real address, the allowlist
works as intended. If it shows a gateway address, record that the firewall is
the only source control, and either accept that or make the real address survive
— bind ICAP to the private host interface, disable the userland proxy, or run
the ICAP service with host networking.

## Release contents

The release ZIP is generated from a fixed `masp-pilot` commit/tag:

```bash
python3 tools/package_pilot_release.py --version 0.1.0-pilot.13
```

The bundle contains application source needed for the image build, the pilot
compose/env files, rules, verification tools, and this runbook. It never
contains `.env.pilot`, database contents, samples, or benchmark files.

`sbom.cdx.json` in the bundle is the software bill of materials (CycloneDX 1.5): the
hash-pinned Python packages the image installs (`requirements-lock.txt`), the
console's runtime npm packages and every container image by digest. The image's
operating system packages are listed inside it:

```bash
docker run --rm --entrypoint cat "$MASP_IMAGE" /app/os-packages.txt
```

## Configure

Extract the release under `/opt/masp`, then:

```bash
cd /opt/masp
cp .env.pilot.example .env.pilot
chmod 600 .env.pilot
```

Replace every `CHANGE_ME` value — `MASP_POSTGRES_PASSWORD`, `MASP_API_TOKEN`,
`MASP_ADMIN_PASSWORD` (the bootstrap admin login) and
`MASP_WORKER_ENROLLMENT_TOKEN` — and set `MASP_SECRET_ENCRYPTION_KEY` to a
Fernet key. The last two may instead be left empty, which disables remote worker
enrollment and secrets saved from the console (such as the VirusTotal key). `install.sh` refuses to proceed while any placeholder remains or a
secret is too short. Generate URL-safe values and the Fernet key:

```bash
python3 -c 'import secrets; print(secrets.token_urlsafe(32))'
# Fernet key; standard library only, same format as tools/generate_secret_key.py
python3 -c 'import base64, os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())'
```

Important settings:

- `MASP_APP_BIND=127.0.0.1:8000` when the HTTPS proxy is on the same host.
  Bind a private interface and firewall it to the proxy when the proxy is
  remote. Set `MASP_FORWARDED_ALLOW_IPS` to the proxy's address as the app
  container sees it and `MASP_SESSION_SECURE=1`; see
  [TLS reverse proxy](PRODUCTION.md#tls-reverse-proxy). Run
  `deploy/pilot/rehearse_tls.sh` on the host first; it checks the MASP side on
  a disposable project and reports `RESULT: PASS`.
- `MASP_ICAP_BIND=<masp-private-ip>:1344` for the storage client connection.
- `MASP_ICAP_SERVICE_CLIENT_KEY=legacy-default` uses compatibility routing. For
  dedicated ownership/routing, first create a client in **Service Clients** and
  set its stable key here, then run `install.sh --no-build` so the icap container
  picks it up. One gateway process maps to one client. `verify.sh` prints the
  client the running gateway resolves to, warns on `legacy-default` and stops on a
  key that names no enabled client with an enabled profile (every ICAP request
  would fail); **System > ICAP and SIEM** shows the same binding.
- `MASP_ICAP_ALLOWED_IPS=127.0.0.1,<client-ip-1>,<client-ip-2>`. The current
  allowlist accepts exact IP addresses, not CIDR ranges. Keep loopback for the
  local acceptance probe. **This allowlist is a secondary control — see below.**
- `MASP_STORAGE_DIR=/srv/masp/storage`.
- Deferred large-file intake is opt-in. Mount a dedicated source path, set
  `MASP_DEFERRED_FILESYSTEM_BACKEND_KEY`, `MASP_DEFERRED_SOURCE_DIR`, and an
  explicit `MASP_DEFERRED_BACKEND_CLIENTS_JSON` client mapping, then start
  `--profile deferred`. Add `--profile notifications` only after setting and
  testing an HTTPS `MASP_SIEM_WEBHOOK_URL`; the source mount is read-only.
  Add `--profile manifest` when the producer drops a JSON manifest beside each
  finished file instead of calling the API; `MASP_MANIFEST_CLIENT_KEY` must be
  a client granted that backend, and **System > Deferred intake** shows the
  worker, backlog and rejected manifests.
  Add `--profile storage` to run folder scanning: the `storage-protection`
  worker crawls the protected locations an administrator creates under
  **Folder scanning** on the same read-only mount, reads files in place and
  never writes to the share. A location's client must be granted its prefix.
  After all API/intake processes are upgraded, client **Storage** settings may
  replace the environment grants with explicit whole-backend/prefix access.
  Empty custom grants deny access. Roots remain deployment-owned; see
  [coordinated rollout/rollback](PRODUCTION.md#client-storage-access-rollout).
- Keep the 50 MiB upload and ICAP limits for the synchronous pilot.

The compose file hard-codes fail-closed ICAP and block-on-review. They cannot
be disabled through `.env.pilot`.

## Install

Online build/pull:

```bash
./deploy/pilot/install.sh --env-file .env.pilot
```

The script validates Linux, Docker, secrets, paths, ICAP exposure, and compose
configuration before starting services. First startup can take several minutes
while ClamAV downloads signatures.

For an offline target, build and export images on an approved connected Linux
builder using the exact release:

```bash
docker build -t masp-pilot:0.1.0-pilot.13 .
docker pull 'postgres:16-alpine@sha256:e013e867e712fec275706a6c51c966f0bb0c93cfa8f51000f85a15f9865a28cb'
docker pull 'clamav/clamav:stable@sha256:1b6443c4a7b456baa1abfaf9796815f8d21e2fb558dbaed5b682fd4552d8b0c3'
docker save -o masp-pilot-0.1.0-pilot.13-images.tar \
  masp-pilot:0.1.0-pilot.13 postgres:16-alpine clamav/clamav:stable
sha256sum masp-pilot-0.1.0-pilot.13-images.tar > \
  masp-pilot-0.1.0-pilot.13-images.tar.sha256
```

On the target, verify and load the archive, then install without building:

```bash
sha256sum -c masp-pilot-0.1.0-pilot.13-images.tar.sha256
docker load -i masp-pilot-0.1.0-pilot.13-images.tar
./deploy/pilot/install.sh --env-file .env.pilot --no-build
```

Some Docker versions do not preserve repository-digest aliases through
`docker save/load`. In that case, after verifying the signed/checksummed image
archive, set `MASP_POSTGRES_IMAGE=postgres:16-alpine` and
`MASP_CLAMAV_IMAGE=clamav/clamav:stable` in the offline target's env file. The
archive checksum then pins the transferred bytes.

An image archive does not keep ClamAV signatures current. The target still
needs an approved signature-update path before scanning production traffic.

#### One-command first installation without internet access

For a fresh Ubuntu 22.04 or 24.04 x86_64 host, `deploy/pilot/offline_install.sh` performs
the whole offline installation from a media directory holding the Docker and
tools package archives built for that release (`jammy` or `noble`), the `-images.tar` archive, a `clamav-signatures-<date>.tar`
and a `.sha256` beside each:

```bash
deploy/pilot/offline_install.sh --media /tmp/masp-media \
  --server-name masp.example.internal --server-ip 10.0.0.10 --icap-clients 10.0.0.50
```

It verifies every checksum, installs Docker, nginx, cifs-utils and unzip from the
carried packages, loads the images, generates `.env.pilot` with fresh secrets
(written to `/root/masp-install-credentials.txt`, root only), turns freshclam off
unless `--clamav-mirror` is given, loads the carried signatures, runs
`install.sh --no-build`, narrows `MASP_FORWARDED_ALLOW_IPS` to the Docker gateway,
configures nginx with `--cert/--key` or a temporary self-signed certificate plus
a CSR for the institution CA, restricts ICAP to the listed clients in the
`DOCKER-USER` chain through a `masp-firewall` systemd unit, and finishes with
`verify.sh`. Missing values are asked interactively unless `--yes` is given. It
can be rerun: finished steps are skipped and an existing `.env.pilot` is kept.
It does not enable UFW, so SSH access is never cut by the installer.

### ClamAV signatures without direct internet access

freshclam in the clamav container contacts `database.clamav.net` by default.
Where that is not allowed, copy `clamav.env.example` to `clamav.env` beside the
compose file and keep one option; the clamav container alone reads it:

- **Internal mirror** (recommended for an intranet): a host the security team
  approves serves `main`, `daily` and `bytecode` over HTTP(S), refreshed from
  outside (for example with Cisco Talos's `cvdupdate`). Set
  `FRESHCLAM_CONF_PrivateMirror=http://<mirror>`.
- **Proxy**: `FRESHCLAM_CONF_HTTPProxyServer` and `FRESHCLAM_CONF_HTTPProxyPort`.
- **No update path**: `CLAMAV_NO_FRESHCLAMD=true`, and carry the databases in by
  hand. On a connected machine collect `main.cvd`, `daily.cvd` or `daily.cld`,
  `bytecode.cvd` and any `*.sign` files, then on the server run:

  ```bash
  ./deploy/pilot/load_clamav_signatures.sh --env-file .env.pilot /path/to/signatures
  ```

  Run it before scanning real traffic. Without it clamd still starts, but on the
  database bundled in the ClamAV image, which dates from the image build and is
  usually months old. On a running stack the script asks clamd to reload in
  place. Repeat at least weekly; System > Overview warns when the signatures
  are two days old and fails the check at seven.

  To collect the files on a connected machine with Docker:

  ```bash
  docker volume create masp-signatures
  docker run --rm -v masp-signatures:/var/lib/clamav clamav/clamav:stable freshclam --foreground --stdout
  docker create --name masp-signatures -v masp-signatures:/var/lib/clamav clamav/clamav:stable
  docker cp masp-signatures:/var/lib/clamav ./clamav-signatures
  docker rm masp-signatures
  ```

The script verifies each database with `sigtool` before copying it, through the
clamav service's own image and volume.

## Verify MASP

Keep storage-client user traffic disabled during acceptance. First run the internal
stack verification:

```bash
./deploy/pilot/verify.sh --env-file .env.pilot
```

It requires all three Linux engines, checks clean/EICAR REST decisions and the
size cap, then checks ICAP OPTIONS, clean allow, and EICAR block. It runs from
inside the application/ICAP containers and does not expose the API token on the
command line. This script does not replace the PostgreSQL concurrency gate or
the real client framing check below.

### PostgreSQL concurrency gate

The PostgreSQL-gated tests deliberately drop and recreate the target database's
`public` schema. **They must never touch the pilot database.** The script below
therefore always creates its own throwaway PostgreSQL, runs the gated modules
against it, and removes it afterwards -- it offers no way to point at an
existing database:

```bash
./deploy/pilot/run_gated_tests.sh
```

The application image does not contain the test suite, by design: it handles
untrusted samples, so its runtime surface is kept minimal. The release bundle
ships `tests/`, and the script bind-mounts it read-only into a one-off container
started from the deployed image. The host does not need a project virtual
environment.

All PostgreSQL-gated cases must **run rather than skip** — a skip means the test
database URL never reached the tests and the gate did not actually execute, so
check the summary reports `0 skipped`. The script exits non-zero on failure.
Retain the output in the pilot acceptance record.

Then run the browser scale benchmark against a second throwaway, loopback-only
database. The command drops and recreates its `public` schema and deliberately
refuses ordinary database names:

```bash
MASP_TEST_POSTGRES_URL='postgresql://USER:PASSWORD@127.0.0.1:55432/masp_browser_acceptance' \
python tools/benchmark_browser_postgres.py \
  --confirm-reset-public-schema --rows 100000 --archive-rows 100000 \
  --output artifacts/postgres-browser-100k.json
```

Retain the JSON timings and `EXPLAIN (ANALYZE, BUFFERS)` plan summary. Default
budgets cover latest/deep Dashboard pages, no-match substring search, uncached
summary, deep/no-match archive pages, indexed deep batch pages and mixed eight-way
reads. This synthetic, warm-cache loopback gate does not replace a
deployment-shaped test with worker writes, real row widths, proxy/TLS traffic,
database monitoring and p95/p99 load.

### ICAP functional and fail-closed smoke

Also test from the real network segments:

```bash
# --expect-max-bytes must match whatever actually binds: MASP_UPLOAD_MAX_BYTES if it
# is set (nonzero), otherwise MASP_HTTP_UPLOAD_MAX_BYTES (1073741824 in the shipped
# example, since the example's MASP_UPLOAD_MAX_BYTES is 0, i.e. no separate policy).
python3 tools/verify_scan_api.py \
  --base-url https://masp.example.internal \
  --eicar --expect-max-bytes 1073741824 \
  --require-engine static_metadata --require-engine clamav --require-engine yara

python3 tools/icap_probe.py --host <masp-private-ip> --port 1344 --options
python3 tools/icap_probe.py --host <masp-private-ip> --port 1344 --expect allow
python3 tools/icap_probe.py --host <masp-private-ip> --port 1344 --eicar --expect block
```

Set `MASP_API_TOKEN` in the verification shell instead of passing it in shell
history.

The pilot blocks archives because members of a clean container are not yet
independently scanned on the synchronous path. Verify this with a harmless ZIP:

```bash
python3 -c "import zipfile; z=zipfile.ZipFile('/tmp/masp-clean.zip','w'); z.writestr('clean.txt','harmless'); z.close()"
python3 tools/icap_probe.py --host 127.0.0.1 --port 1344 \
  --file /tmp/masp-clean.zip --expect block
rm -f /tmp/masp-clean.zip
```

Also prove a malformed `Encapsulated` header fails closed. The ICAP response is
an outer `200` carrying an encapsulated HTTP `403`; an allow/204 is a failure:

```bash
python3 - <<'PY'
import socket

request = (
    b"REQMOD icap://127.0.0.1:1344/masp ICAP/1.0\r\n"
    b"Host: 127.0.0.1\r\n"
    b"Allow: 204\r\n"
    b"Encapsulated: opt-body=0\r\n"
    b"Connection: close\r\n\r\n"
)
with socket.create_connection(("127.0.0.1", 1344), timeout=10) as client:
    client.sendall(request)
    client.shutdown(socket.SHUT_WR)
    response = client.recv(65536)
if b"403 Forbidden" not in response or response.startswith(b"ICAP/1.0 204"):
    raise SystemExit(f"malformed request did not fail closed: {response[:200]!r}")
print("Malformed ICAP request: fail-closed PASS")
PY
```

## Configure the storage ICAP client

A storage product that already has a generic ICAP client needs no source-code
change. Configure its management console with:

| Field | Value |
|---|---|
| Server/host | MASP private IP or private DNS |
| Port | `1344` |
| Service | `masp` |
| URI, when requested | `icap://<masp-private-host>:1344/masp` |
| Mode | `REQMOD` for upload gating |
| Preview | Disabled initially |
| Allow 204 | Enabled when available |

Use RESPMOD only for a separate download/response scanning policy. Confirm that
the client keeps the upload unavailable until MASP returns allow. A block response,
connection failure, timeout, or malformed response must not release the file.

Before enabling user traffic, send one approved harmless upload from the real
storage-client test node and retain a security-reviewed, sanitized ICAP capture. Confirm
that the REQMOD encapsulated body is the actual file bytes expected by MASP. If
the client sends a `multipart/form-data` envelope, stop acceptance: the current
gateway treats the complete encapsulated body as `application/octet-stream` and
does not extract an individual multipart file part. Captures can contain file
content, hostnames, and addresses; store them only in the approved location,
sanitize before moving them to development, and delete temporary copies.

### Optional LDAP / Active Directory login

LDAP login is app-only and can coexist with local MASP accounts. Configure the
`MASP_LDAP_*` values in `.env.pilot`, ensure the app container trusts the
directory certificate chain, and restart the app. MASP requires LDAPS or
StartTLS, performs a service-account search followed by a user bind, and maps
direct directory group membership to `admin` or `analyst`. Keep the bootstrap
local admin as a tested break-glass account. See
[LDAP and Active Directory authentication](../security/LDAP_AUTHENTICATION.md)
for the complete variables, CA mount example, limitations, and acceptance test.

### Optional manual VirusTotal lookup

VirusTotal is reserved for explicitly initiated manual file scans and the
interactive **Scan Hash** page. API and ICAP submissions never invoke it because
the adapter consumes external quota; the restriction is applied before engine
jobs are created and enforced again by workers. Generate
`MASP_SECRET_ENCRYPTION_KEY` once
with `python tools/generate_secret_key.py`, set it in `.env.pilot`, and restart
the app and worker services. Then open **Admin > Engines**, add **VirusTotal**, enter the API
key and policy in its Settings drawer, save, and use **Test connection**. Permit
DNS plus outbound HTTPS to `www.virustotal.com:443`. The API key is encrypted
in the database and is never displayed again; environment-based
`MASP_VIRUSTOTAL_*` configuration remains supported. Disabling or removing the
engine disables its participation in manual file/hash scans. For manual file
scans, the worker sends only the locally computed SHA-256 and stores VirusTotal
as a normal engine result; it never uploads file content. For this file-scan
view, VirusTotal is enrichment: no report, zero detections, or a stale
zero-signal report does not turn an otherwise-clean local scan into Review.
Malicious reputation still blocks and suspicious reputation still reviews.

Use a licensed Premium/Enterprise API key approved for this organizational
workflow. VirusTotal's Public API terms do not permit automated business
workflows that do not contribute new files. Keep
`MASP_VIRUSTOTAL_ALLOW_UNDETECTED=0` until the data owner explicitly accepts
zero detections as an allow signal for the dedicated **Scan Hash** workflow.
Even then, the default 30-day `MASP_VIRUSTOTAL_MAX_AGE_DAYS` freshness gate
applies there. Timeouts, quota errors, and all non-200 upstream failures remain
real engine failures and reduce file-scan coverage.

The pilot may receive controlled user traffic only after all of these pass:

- disposable-PostgreSQL gated tests;
- internal verification plus clean, EICAR, archive, and malformed ICAP smoke;
- real client body/framing confirmation;
- the observed ICAP source address checked from the real client node, with the
  outcome recorded (real address, or firewall-only restriction);
- fail-closed behavior for timeout, connection failure, block, and malformed
  response;
- a retained backup/restore rehearsal.

## Back up and restore

Create a consistent pilot backup:

```bash
./deploy/pilot/backup.sh --env-file .env.pilot --output-dir /srv/masp/backups
```

The script stops every running MASP service that writes data (app, worker,
ICAP, deferred and manifest intake, notifications), leaving PostgreSQL and
ClamAV up, dumps PostgreSQL, archives sample storage and mutable YARA rules,
writes SHA-256 checksums, and then restarts exactly the services it stopped.
Restore pauses the same set, so no worker writes over the restored data.
Store `.env.pilot` separately in the approved secret-management system.

Restore is destructive and requires explicit confirmation:

```bash
./deploy/pilot/restore.sh \
  --env-file .env.pilot \
  --backup-dir /srv/masp/backups/masp-pilot-<timestamp> \
  --yes
```

The previous sample directory is retained with a `.pre-restore.<timestamp>`
suffix until the operator removes it.

## Monitor

`GET /health` is an unauthenticated liveness probe. `GET /metrics` serves
Prometheus metrics and requires the API bearer token; it reports queue depth,
the age of the oldest waiting scan, worker liveness, and per-engine result
counts. Disable it with `MASP_METRICS_ENABLED=0` if the pilot has no scraper.

Even in the pilot, set up the two alerts that correspond to a user-visible
outage, because ICAP is fail-closed and a stalled MASP blocks uploads:

- `masp_workers_online == 0` for 2 minutes,
- `masp_scan_oldest_queued_age_seconds > 300` for 5 minutes.

Queue depth alone is not a useful alert: a steady depth is normal under load,
while the *age* of the oldest waiting scan is what separates busy from stalled.
Watch host disk usage on the storage filesystem too. The full alert table is in
[PRODUCTION.md](PRODUCTION.md#monitoring-and-alerting).

In the console, **System > Overview** starts with a health check of the whole
scan chain -- workers, the queue (with why scans are waiting), engines, ClamAV
signature age, sample storage, manifest and deferred intake, the ICAP gateway
and SIEM notifications -- and administrators see its state in the top bar.
**System > ICAP and SIEM** shows each gateway's counters and recent refused
connections, fail-closed answers and blocked uploads, and failed notifications.
The gateway writes that record every 30 seconds, so a gateway that stops
reporting is shown as stopped. **Support bundle** on the overview downloads one
JSON file for a support request; it leaves out secrets, sample content,
filenames and hashes, includes non-secret configuration such as host names, and
is recorded in the audit trail.

Quick manual check:

```bash
curl -sS -H "Authorization: Bearer $MASP_API_TOKEN" \
  http://127.0.0.1:8000/metrics | grep -E '^masp_(workers_online|scan_oldest_queued_age_seconds)'
```

## Operate and upgrade

```bash
docker compose -p masp-pilot -f docker-compose.pilot.yml \
  --env-file .env.pilot ps
docker compose -p masp-pilot -f docker-compose.pilot.yml \
  --env-file .env.pilot logs -f app worker icap clamav
```

Deploy upgrades only from another fixed pilot release. Back up first, load or
build the new images, update `MASP_IMAGE`, run `up -d --wait`, and repeat all
acceptance checks.

`deploy/pilot/upgrade.sh` does all of that offline in one command. Extract the
new bundle beside the old one (for example `/opt/masp/masp-pilot-<version>`),
carry `masp-pilot-<version>-image.tar` and its `.sha256` next to it or in `/tmp`,
and run as root from the new bundle:

```bash
bash deploy/pilot/upgrade.sh --dry-run    # shows the carried settings; changes nothing running
bash deploy/pilot/upgrade.sh
```

It finds the running release through `/opt/masp/current` (`--from DIR`
otherwise) and runs its `verify.sh` first (`--skip-current-verify` to upgrade a
release that already fails). Before stopping anything it checks the bundle and
image checksums, loads the image, and carries `.env.pilot`: every existing value
is kept, settings the old file lacks are appended from the example, and only
these are changed: `MASP_IMAGE`; a relative `MASP_RULES_DIR=./rules` is copied to
`/srv/masp/rules`; a placeholder enrollment token is emptied and a placeholder
encryption key generated; `file_type,hash_list` join an explicit worker engine
list; and newly added proxy settings follow whether nginx runs on the host. The
result must pass `install.sh --dry-run` and every image it names must already be
on the host. Only then does it back up with the **old** release's `backup.sh`,
run `install.sh --no-build`, switch `/opt/masp/current` and the `masp` command
and run `verify.sh`. The old directory and image are left untouched. It never
restores by itself: if a step after the backup fails, it prints the exact
rollback command (old `install.sh`, old `restore.sh` with that backup, link
back), which is also shown after a successful upgrade. Rerunning after a failure
keeps the `.env.pilot` already prepared in the new bundle; delete it to carry the
old file again.

**Upgrading from a release whose containers ran as root:** the services now run
as the unprivileged id `10001`, so the existing storage and rules contents must
change ownership or replacing an existing file fails (overwriting a YARA rule is
the case that breaks; reads and deletes keep working because they depend on the
directory). Re-running `install.sh` does this — `pilot_prepare_data_dir` chowns
recursively and is idempotent. To do it by hand:

```bash
chown -R 10001:10001 /srv/masp/storage "$MASP_RULES_DIR"
```

This is the one upgrade step that is not just "swap the image", so verify it
before running the smoke: `ls -l /srv/masp/storage/samples | head` should show
`10001` as the owner.

When more than one host is involved (for example a remote Windows Defender worker),
upgrade in this order: **app/API host first, then the worker hosts.** New workers
register a durable `worker_nodes` row and still publish compatible per-process
heartbeats. A new app reads those rows plus the legacy single/bulk heartbeat
shapes, so it tolerates not-yet-upgraded workers; an old app cannot understand
the managed node inventory. Upgrading app first keeps worker coverage visible
across the transition. Assign every host a unique, restart-stable
`MASP_WORKER_NODE_ID`. The System page can then drain or disable that node
without stopping its heartbeat process.

Do not distribute the pilot PostgreSQL credential or mount pilot sample storage
on a remote engine host. Configure the app-side enrollment token and HTTPS
requirement, then enroll the host against
`https://<pilot-host>/api/v1/worker-control`:

```powershell
$env:MASP_WORKER_CONTROL_URL="https://<pilot-host>/api/v1/worker-control"
$env:MASP_WORKER_ENROLLMENT_TOKEN="<pilot bootstrap token>"
$env:MASP_WORKER_ENGINE_KEYS="microsoft_defender"
$env:MASP_WORKER_NODE_ID="pilot-defender-01"
python -m app.workers.control_api_worker --enroll
```

Store the returned token in an ACL-protected file, remove the enrollment token,
and run `app.workers.scan_worker` with `MASP_WORKER_TRANSPORT=control_api` and
`MASP_WORKER_AGENT_TOKEN_FILE` set. An internal CA is supplied through
`MASP_WORKER_CONTROL_CA_FILE`; disabling certificate verification is not a
supported pilot configuration. Re-enrollment is credential rotation and revokes
the prior active token for that node.

For a persistent Windows pilot node, use the SCM package, virtual service
identity, ACL, preflight, rotation, logging, and uninstall flow in
[Windows Worker Agent](WINDOWS_WORKER_AGENT.md). Do not promote the Defender
integration beyond lab status until every acceptance item there has evidence
from the target Windows image and Defender policy.

Apply the [phase 1 hardening upgrade checks](../security/HARDENING_PHASE_1.md)
before the next pilot: HTTP multipart bodies have a 64 MiB default deployment
ceiling; deferred sources reject links; authenticated control and webhook URLs
must not redirect. The first PostgreSQL sample-size BIGINT migration may lock
and rewrite the samples table. Plan a backup and maintenance window, and rerun
long-scan/download liveness checks with the upgraded worker bundle.

After every remote node has registered, create worker pools in the System page
from the labels published in `MASP_WORKER_LABELS`, then assign each remote engine
instance under **Engine placement**. Existing engines are deliberately unbound
after upgrade and retain adapter-key routing until an administrator assigns them.
Verify that every bound instance shows at least one active matching node before
enabling production scan traffic.

Wait for the first worker health interval and verify the managed node reports
healthy engine checks. Control-API workers report authenticated sample delivery
instead of shared-storage access. Use **Engines > Test
connection** to request an immediate worker-side refresh. Confirm the version and
last successful scan fields after the EICAR acceptance scan; heartbeat-only
coverage is not an engine-health acceptance result.

## MASP archive inspection bounds

The pilot/production Compose shared environment forwards these deployment settings:
`MASP_ARCHIVE_MAX_FILES` (1000), `MASP_ARCHIVE_MAX_TOTAL_BYTES` (262144000),
`MASP_ARCHIVE_MAX_SINGLE_FILE_BYTES` (52428800), `MASP_ARCHIVE_MAX_DEPTH` (8 path
components) and `MASP_ARCHIVE_MAX_NESTED_LEVELS` (3 archive nesting levels).
The defaults preserve existing behavior. Byte limits are integer bytes. They are
independent of HTTP/ICAP admission and clamd's own scanning limits. Recreate the
affected MASP services after editing deployment environment values. On upgrade,
review any existing custom MASP_ARCHIVE_MAX_* values: earlier pilot/production
Compose templates did not forward them, so previously ignored values now apply.
The console Configuration hub links to existing administrative editors; these
extraction bounds remain deployment-managed.
