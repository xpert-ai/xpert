"""Keep the isolation probe compatible with the authenticated Runner endpoint."""

import threading
import unittest
from unittest import mock

import poc_validate
import runner


class PocHealthContractTest(unittest.TestCase):
    def setUp(self) -> None:
        self.server = runner.ThreadingHTTPServer(("127.0.0.1", 0), runner.RunnerHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.close_server)
        self.patch(runner, "RUNNER_TOKEN", "probe-test-token")
        self.patch(poc_validate, "RUNNER_URL", f"http://127.0.0.1:{self.server.server_port}")
        self.probe = poc_validate.PocProbe()
        self.probe.client = poc_validate.RunnerClient("probe-test-token")

    def patch(self, target, name, value):
        patcher = mock.patch.object(target, name, value)
        self.addCleanup(patcher.stop)
        return patcher.start()

    def close_server(self) -> None:
        self.server.shutdown()
        self.thread.join(timeout=5)
        self.server.server_close()

    def prepare_oom_result(self, *, exit_code=137, events=1) -> None:
        # Only the resource workload is simulated; health uses the real HTTP handler.
        self.patch(poc_validate, "USE_CGROUP_V2", True)
        self.patch(poc_validate, "MEMORY_LIMIT_BYTES", 128 * 1024 * 1024)
        self.patch(poc_validate, "RLIMIT_AS_MB", 512)
        self.patch(poc_validate, "read_cgroup_events", mock.Mock(return_value={}))
        self.patch(poc_validate, "wait_for_cgroup_event", mock.Mock(return_value=(
            {"NSJAIL.123": {"oom_kill": events}}, "oom_kill", events,
        )))
        self.patch(self.probe, "exec", mock.Mock(return_value={
            "exitCode": exit_code, "output": "", "timedOut": False, "truncated": False,
        }))

    def test_current_authenticated_health_passes(self) -> None:
        self.probe.check_health()

    def test_invalid_token_remains_rejected(self) -> None:
        self.probe.check_invalid_token()

    def test_missing_or_disabled_required_capability_is_rejected(self) -> None:
        for capability in runner.health_response()["capabilities"]:
            for value in (None, False):
                response = runner.health_response()
                if value is None:
                    del response["capabilities"][capability]
                else:
                    response["capabilities"][capability] = value
                with self.subTest(capability=capability, value=value), mock.patch.object(
                    runner, "health_response", return_value=response,
                ), self.assertRaises(AssertionError):
                    self.probe.check_health()

    def test_invalid_status_or_protocol_is_rejected(self) -> None:
        for field, value in (("status", "error"), ("protocolVersion", 3)):
            response = runner.health_response()
            response[field] = value
            with self.subTest(field=field), mock.patch.object(
                runner, "health_response", return_value=response,
            ), self.assertRaises(AssertionError):
                self.probe.check_health()

    def test_oom_check_accepts_current_health_and_records_containment(self) -> None:
        self.prepare_oom_result()
        self.probe.check_memory_limit()
        self.assertEqual(self.probe.metrics["oomExitCode"], 137)
        self.assertEqual(self.probe.metrics["memoryCgroupEvent"], "oom_kill")
        self.assertEqual(self.probe.metrics["memoryCgroupOomEvents"], 1)

    def test_oom_check_still_requires_failed_workload(self) -> None:
        self.prepare_oom_result(exit_code=0)
        with self.assertRaises(AssertionError):
            self.probe.check_memory_limit()

    def test_oom_check_still_requires_cgroup_evidence(self) -> None:
        self.prepare_oom_result(events=0)
        with self.assertRaises(AssertionError):
            self.probe.check_memory_limit()

    def test_oom_check_reports_unhealthy_runner_response(self) -> None:
        self.prepare_oom_result()
        response = runner.health_response()
        response["status"] = "error"
        with mock.patch.object(runner, "health_response", return_value=response):
            with self.assertRaisesRegex(AssertionError, "status.*error"):
                self.probe.check_memory_limit()


if __name__ == "__main__":
    unittest.main()
