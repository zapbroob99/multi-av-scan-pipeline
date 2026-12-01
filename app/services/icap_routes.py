"""Admin-managed ICAP service paths on the existing listener."""
from __future__ import annotations

import hashlib
import ipaddress
import json
import re

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app import database as db
from app.services.service_clients import identity_for_service_client_key


SETTING = 'icap_service_routes_v1'
NAME = re.compile(r'[a-z0-9][a-z0-9_-]{1,63}\Z')


class Route(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    service: str = Field(min_length=2, max_length=64)
    client_key: str = Field(min_length=2, max_length=64)
    allowed_ips: list[str] = Field(max_length=32)


class RouteSnapshot(BaseModel):
    revision: str
    routes: list[Route]


class RouteChange(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    revision: str = Field(min_length=64, max_length=64)
    routes: list[Route] = Field(max_length=20)


def _revision(raw: str | None) -> str:
    return hashlib.sha256((raw or '').encode()).hexdigest()


def _decode(raw: str | None) -> list[Route]:
    if raw is None:
        return []
    try:
        entries = json.loads(raw)
        if not isinstance(entries, list) or len(entries) > 20:
            raise ValueError('Invalid ICAP route list')
        return [Route.model_validate(entry) for entry in entries]
    except (ValueError, TypeError) as exc:
        raise RuntimeError('Saved ICAP routes are invalid; routing is unavailable.') from exc


def read() -> RouteSnapshot:
    raw = db.get_setting(SETTING)
    return RouteSnapshot(revision=_revision(raw), routes=_decode(raw))


def resolve(service: str, default_service: str, default_key: str) -> Route | None:
    if service == default_service:
        return Route(service=service, client_key=default_key, allowed_ips=[])
    routes = read().routes
    for route in routes:
        if route.service == service:
            return route
    return None


def save(change: RouteChange, default_service: str) -> RouteSnapshot:
    names = set()
    for route in change.routes:
        if not NAME.fullmatch(route.service) or route.service == default_service or route.service in names:
            raise HTTPException(422, 'Service names must be unique and cannot replace the deployment service.')
        if not NAME.fullmatch(route.client_key) or route.client_key == 'legacy-default':
            raise HTTPException(422, 'Select a named service client.')
        names.add(route.service)
        if not route.allowed_ips:
            raise HTTPException(422, 'At least one source IP is required for each managed ICAP service.')
        if len(set(route.allowed_ips)) != len(route.allowed_ips):
            raise HTTPException(422, 'Duplicate source IP in an ICAP service.')
        try:
            for address in route.allowed_ips:
                if str(ipaddress.ip_address(address)) != address:
                    raise ValueError('Use canonical individual IP addresses.')
        except ValueError as exc:
            raise HTTPException(422, f'Invalid source IP: {exc}') from exc
        try:
            identity_for_service_client_key(route.client_key)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    value = json.dumps([route.model_dump() for route in change.routes], sort_keys=True, separators=(',', ':'))
    with db.connect() as connection:
        row = connection.execute('SELECT value FROM app_settings WHERE key = ?', (SETTING,)).fetchone()
        old = str(row['value']) if row is not None else None
        if change.revision != _revision(old):
            raise HTTPException(409, 'ICAP services changed. Refresh before saving.')
        if old is None:
            try:
                connection.execute('INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)', (SETTING, value))
            except db.IntegrityViolation as exc:
                raise HTTPException(409, 'ICAP services changed. Refresh before saving.') from exc
        else:
            result = connection.execute('UPDATE app_settings SET value = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ? AND value = ?', (value, SETTING, old))
            if result.rowcount != 1:
                raise HTTPException(409, 'ICAP services changed. Refresh before saving.')
    return RouteSnapshot(revision=_revision(value), routes=change.routes)
