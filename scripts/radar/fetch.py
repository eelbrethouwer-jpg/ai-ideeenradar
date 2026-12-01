"""HTTP-ophalen met host-allowlist, tijdslimiet, groottelimiet en nette herpogingen. Geen cookies, geen omleidingen naar andere hosts."""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request

MAX_BYTES = 2_000_000
USER_AGENT = "ai-ideeenradar (+https://github.com/eelbrethouwer-jpg/ai-ideeenradar)"


class FetchError(Exception):
    """Een bron kon niet (volledig) worden opgehaald. De pijplijn gaat door met andere bronnen."""


class _SameHostRedirect(urllib.request.HTTPRedirectHandler):
    """Alleen omleidingen binnen dezelfde host. Zo kan een Authorization-header (alleen voor api.github.com) nooit naar een andere host meegaan."""

    def __init__(self, allowed: frozenset[str]):
        self.allowed = allowed

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D401
        target = urllib.parse.urlsplit(newurl)
        origin = urllib.parse.urlsplit(req.full_url).hostname
        if target.scheme != "https" or target.hostname != origin or origin not in self.allowed:
            raise FetchError(f"omleiding naar andere host geweigerd: {target.hostname}")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class Fetcher:
    """Eén plek voor alle netwerkverkeer; in tests vervangbaar door een nep-object met dezelfde methodes."""

    def __init__(self, allowed_hosts: list[str], token: str | None = None, sleep=time.sleep, retries: int = 2):
        self.allowed = frozenset(allowed_hosts)
        self.token = token
        self.sleep = sleep
        self.retries = retries
        self.requests = 0
        self._opener = urllib.request.build_opener(_SameHostRedirect(self.allowed))

    def get(self, url: str, accept: str = "application/json", timeout: int = 25) -> bytes:
        parts = urllib.parse.urlsplit(url)
        if parts.scheme != "https" or (parts.hostname or "") not in self.allowed:
            raise FetchError(f"host niet toegestaan: {parts.hostname}")
        headers = {"User-Agent": USER_AGENT, "Accept": accept}
        if self.token and parts.hostname == "api.github.com":
            headers["Authorization"] = f"Bearer {self.token}"  # alleen naar GitHub, nooit naar andere hosts
        last: Exception | None = None
        for attempt in range(self.retries + 1):
            self.requests += 1
            try:
                with self._opener.open(urllib.request.Request(url, headers=headers), timeout=timeout) as response:
                    data = response.read(MAX_BYTES + 1)
                if len(data) > MAX_BYTES:
                    raise FetchError("antwoord te groot")
                return data
            except urllib.error.HTTPError as error:
                last = error
                if error.code in (403, 429, 500, 502, 503, 504) and attempt < self.retries:
                    retry_after = error.headers.get("Retry-After") if error.headers else None
                    self.sleep(min(float(retry_after), 30) if retry_after and retry_after.isdigit() else 2 ** attempt * 2)
                    continue
                raise FetchError(f"HTTP {error.code} voor {parts.hostname}") from error
            except (urllib.error.URLError, TimeoutError, OSError) as error:
                last = error
                if attempt < self.retries:
                    self.sleep(2 ** attempt * 2)
                    continue
                raise FetchError(f"netwerkfout voor {parts.hostname}") from error
        raise FetchError(str(last))

    def json(self, url: str) -> object:
        try:
            return json.loads(self.get(url).decode("utf-8"))
        except (ValueError, UnicodeDecodeError) as error:
            raise FetchError("ongeldige JSON") from error
