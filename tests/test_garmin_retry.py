import contextlib
import io
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

from requests.exceptions import Timeout

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from garmin_retry import call, http_status


class FakeHttpError(Exception):
    def __init__(self, status, headers=None):
        super().__init__("must not log this raw response or credential")
        self.status_code = status
        self.headers = headers or {}


class GarminRetryTests(unittest.TestCase):
    def test_500_then_success(self):
        fn = Mock(side_effect=[FakeHttpError(500), "ok"])
        sleep = Mock()
        log = io.StringIO()
        with contextlib.redirect_stderr(log):
            self.assertEqual(call("search_activities", fn, sleep=sleep), "ok")
        self.assertEqual(fn.call_count, 2)
        sleep.assert_called_once_with(3)
        self.assertIn("search_activities: FakeHttpError HTTP 500", log.getvalue())
        self.assertNotIn("credential", log.getvalue())

    def test_429_retry_after(self):
        fn = Mock(side_effect=[FakeHttpError(429, {"Retry-After": "21"}), "ok"])
        sleep = Mock()
        self.assertEqual(call("wellness", fn, sleep=sleep), "ok")
        sleep.assert_called_once_with(21)

    def test_auth_429_not_retried(self):
        fn = Mock(side_effect=FakeHttpError(429))
        sleep = Mock()
        with self.assertRaises(FakeHttpError):
            call("obtain_token", fn, token=True, attempts=2, sleep=sleep)
        self.assertEqual(fn.call_count, 1)
        sleep.assert_not_called()

    def test_nontransient(self):
        for status in (400, 401, 403, 404):
            fn = Mock(side_effect=FakeHttpError(status))
            with self.assertRaises(FakeHttpError):
                call("test", fn, sleep=Mock())
            self.assertEqual(fn.call_count, 1)

    def test_timeout_bounded(self):
        fn = Mock(side_effect=Timeout())
        sleep = Mock()
        with self.assertRaises(Timeout):
            call("search", fn, sleep=sleep)
        self.assertEqual(fn.call_count, 3)
        self.assertEqual(sleep.call_count, 2)

    def test_long_retry_after_stops(self):
        fn = Mock(side_effect=FakeHttpError(429, {"Retry-After": "120"}))
        sleep = Mock()
        with self.assertRaises(FakeHttpError):
            call("search", fn, sleep=sleep)
        sleep.assert_not_called()

    def test_status_from_response(self):
        error = Exception()
        error.response = Mock(status_code=503)
        self.assertEqual(http_status(error), 503)
