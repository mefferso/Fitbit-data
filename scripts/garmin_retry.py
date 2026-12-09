"""Bounded retries and safe, actionable diagnostics for Garmin API calls."""
import sys
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

from requests.exceptions import ConnectionError, Timeout


def http_status(error):
    response = getattr(error, "response", None)
    status = getattr(error, "status_code", None)
    if status is None and response is not None:
        status = getattr(response, "status_code", None)
    return status if isinstance(status, int) and 100 <= status <= 599 else None


def retry_after(error):
    # Garmin's HttpError may not expose headers; never guess a header.
    response = getattr(error, "response", None)
    headers = getattr(response, "headers", None)
    if headers is None:
        headers = getattr(error, "headers", None)
    value = headers.get("Retry-After") if headers is not None else None
    if value is None:
        return None
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        try:
            return max(0, (parsedate_to_datetime(value) -
                           datetime.now(timezone.utc)).total_seconds())
        except (TypeError, ValueError, OverflowError):
            return None


def diagnostic(error):
    status = http_status(error)
    return f"{type(error).__name__}" + (f" HTTP {status}" if status else "")


def call(operation, function, *args, attempts=3, token=False, sleep=time.sleep, **kwargs):
    """Retry only transient failures; token requests have a stricter budget."""
    for attempt in range(1, attempts + 1):
        try:
            return function(*args, **kwargs)
        except Exception as error:
            status = http_status(error)
            transient = status in (408, 429, 500, 502, 503, 504) or (
                status is None and isinstance(error, (ConnectionError, Timeout))
            )
            delay = retry_after(error)
            # Avoid burning Garmin's limited token issuance quota on throttling.
            if token and status == 429:
                transient = False
            if delay is None:
                delay = (15 if token or status == 429 else 3) * 2 ** (attempt - 1)
            retry = transient and attempt < attempts and delay <= 60
            print(f"Garmin {operation}: {diagnostic(error)}; "
                  f"attempt {attempt}/{attempts}; "
                  + (f"retry in {delay:.0f}s" if retry else "not retrying"),
                  file=sys.stderr, flush=True)
            if not retry:
                raise
            sleep(delay)
