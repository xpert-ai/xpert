"""Process lifecycle and service readiness must be independent of file attachments."""
import contextlib
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
import uuid
from unittest import mock

import runner


class ServiceStartupTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.temp.name)
        self.workspace = self.root / "workspace"
        self.workspace.mkdir()
        self.patches = contextlib.ExitStack()
        self.patches.enter_context(mock.patch.object(runner, "STATE_ROOT", self.root / "state"))
        self.patches.enter_context(mock.patch.object(runner, "JAIL_UID", os.geteuid()))
        self.patches.enter_context(mock.patch.object(runner, "JAIL_GID", os.getegid()))
        self.runtime = runner.Runtime("a" * 32, self.workspace, "/workspace")

    def tearDown(self):
        self.runtime.destroy()
        self.patches.close()
        self.temp.cleanup()

    def payload(self, private=False, **options):
        payload = {"command": "fixture", "cwd": "/workspace", "env": [],
                   "serviceId": uuid.uuid4().hex, **options}
        if private:
            payload["privateFiles"] = {"processId": payload["serviceId"]}
        return payload

    @contextlib.contextmanager
    def launch(self, payload, code, exited=False):
        real_popen = subprocess.Popen

        def popen(*args, **kwargs):
            process = real_popen(*args, **kwargs)
            if exited:
                process.wait(timeout=2)
            return process

        root = self.root / "private" if "privateFiles" in payload else None
        with mock.patch.object(self.runtime.private_files, "claim_for_start", return_value=root) as claim, \
             mock.patch.object(runner, "nsjail_args", return_value=[sys.executable, "-c", code]) as arguments, \
             mock.patch.object(runner.subprocess, "Popen", side_effect=popen), \
             mock.patch.object(runner, "discover_nsjail_cgroups", return_value=()), \
             mock.patch.object(runner.NETWORK, "acquire", return_value=None):
            yield
            claim.assert_called_once_with(payload.get("privateFiles"), payload["serviceId"])
            self.assertEqual(arguments.call_args.kwargs["private_root"], root)

    def test_early_exit_depends_on_explicit_mode_not_attachment(self):
        for mode in (None, "service", "process"):
            for private in (False, True):
                for exit_code in (0, 7):
                    payload = self.payload(private, **({"startupMode": mode} if mode else {}))
                    with self.subTest(mode=mode, private=private, exit_code=exit_code), \
                         self.launch(payload, f"raise SystemExit({exit_code})", exited=True):
                        if mode == "process":
                            service = runner.start_service(self.runtime, payload)
                            self.assertEqual(service.state()["exitCode"], exit_code)
                            self.assertEqual(service.status, "stopped" if exit_code == 0 else "failed")
                            self.assertIs(self.runtime.services[payload["serviceId"]], service)
                        else:
                            with self.assertRaisesRegex(runner.RunnerError, "exited before becoming ready"):
                                runner.start_service(self.runtime, payload)

    def test_service_readiness_is_never_bypassed_by_an_attachment(self):
        for private in (False, True):
            for condition in ({"port": 8080}, {"readyPattern": "READY"}):
                payload = self.payload(private, **condition)
                with self.subTest(private=private, condition=condition), \
                     self.launch(payload, "pass", exited=True), \
                     mock.patch.object(runner, "probe_port", return_value=True), \
                     mock.patch.object(runner, "logs_match", return_value=True):
                    with self.assertRaisesRegex(runner.RunnerError, "exited before becoming ready"):
                        runner.start_service(self.runtime, payload)

    def test_live_services_still_require_their_readiness_condition(self):
        for private in (False, True):
            for condition in ({"port": 8080}, {"readyPattern": "READY"}):
                payload = self.payload(private, startupMode="service", **condition)
                with self.subTest(private=private, condition=condition), \
                     self.launch(payload, "import time; time.sleep(30)"), \
                     mock.patch.object(runner, "probe_port", side_effect=[False, True]) as port, \
                     mock.patch.object(runner, "logs_match", side_effect=[False, True]) as logs:
                    service = runner.start_service(self.runtime, payload)
                    self.assertEqual(service.status, "running")
                    self.assertEqual((port if "port" in condition else logs).call_count, 2)
                    service.stop()

    def test_process_reports_running_without_a_readiness_wait(self):
        for private in (False, True):
            payload = self.payload(private, startupMode="process")
            with self.subTest(private=private), self.launch(payload, "import time; time.sleep(30)"), \
                 mock.patch.object(runner.time, "sleep", side_effect=AssertionError("Unexpected readiness wait")):
                service = runner.start_service(self.runtime, payload)
                self.assertEqual(service.status, "running")
            service.stop()

    def test_invalid_or_conflicting_modes_are_rejected_before_any_side_effect(self):
        invalid = [{"startupMode": value} for value in (None, "", "other", [], {}, 1, True)]
        invalid += [{"startupMode": "process", **condition} for condition in (
            {"port": 8080}, {"readyPattern": "READY"}, {"port": 8080, "readyPattern": "READY"})]
        for private in (False, True):
            for options in invalid:
                with self.subTest(private=private, options=options), \
                     mock.patch.object(runner, "reserve_service_start") as reserve, \
                     mock.patch.object(self.runtime.private_files, "claim_for_start") as claim, \
                     mock.patch.object(runner.subprocess, "Popen") as popen:
                    with self.assertRaises(runner.RunnerError):
                        runner.start_service(self.runtime, self.payload(private, **options))
                    reserve.assert_not_called()
                    claim.assert_not_called()
                    popen.assert_not_called()

    def test_service_exit_during_default_grace_is_not_reported_as_running(self):
        for private in (False, True):
            payload = self.payload(private)
            with self.subTest(private=private), self.launch(payload, "import time; time.sleep(0.05)"):
                with self.assertRaisesRegex(runner.RunnerError, "exited before becoming ready"):
                    runner.start_service(self.runtime, payload)


if __name__ == "__main__":
    unittest.main()
