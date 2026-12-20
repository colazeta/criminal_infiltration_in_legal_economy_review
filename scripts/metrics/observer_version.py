"""One deployment lookup per routine observation. Never cache across runs."""
import re
from urllib.error import HTTPError

from scripts.enrichment.service_client import current_commit as read_version


def current_commit():
    try:
        version = read_version()
    except HTTPError as exc:
        # Never log a response body or arbitrary headers, or retry a throttled request.
        delay = (exc.headers or {}).get('Retry-After', '')
        wait = delay if re.fullmatch(r'[0-9]{1,8}', delay) else 'unknown'
        raise RuntimeError(f'observer_version_http_{exc.code} retry_after_seconds={wait}') from None
    if not re.fullmatch(r'[0-9a-f]{40}', version):
        raise RuntimeError('observer_invalid_version')
    return version
