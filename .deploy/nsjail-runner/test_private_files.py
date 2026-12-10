import base64
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from private_files import PrivateFiles, PrivateFilesError, MAX_BYTES, MAX_FILE_BYTES, clear_stale_mounts, handle_request


class PrivateFilesTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.temp.name)
        self.commands = []

        def command(args, **_kwargs):
            self.commands.append(args)
            if args[0] == "umount":
                for entry in pathlib.Path(args[1]).iterdir():
                    shutil.rmtree(entry) if entry.is_dir() and not entry.is_symlink() else entry.unlink()
        self.mock = patch("private_files.subprocess.run", side_effect=command)
        self.mock.start()
        self.files = PrivateFiles(self.root / "private", "environment-a", os.getuid(), os.getgid(), 2)
        self.handle = self.files.prepare("process-a")

    def tearDown(self):
        self.mock.stop()
        self.temp.cleanup()

    def write(self, path="auth/state.json", content=b"private-value", expected=None):
        return self.files.write(self.handle, path, base64.b64encode(content).decode(), expected)

    def test_scoped_idempotent_preparation_and_generation_loss(self):
        self.assertEqual(self.files.prepare("process-a"), self.handle)
        self.assertIn(f"size={MAX_BYTES}", self.commands[0][4])
        for change in ({"processId": "process-b"}, {"generation": "0" * 32}, {"environmentId": "other"}):
            with self.assertRaises(PrivateFilesError):
                self.files.resolve({**self.handle, **change})
        recreated = PrivateFiles(self.root / "other", "environment-a", os.getuid(), os.getgid())
        with self.assertRaises(PrivateFilesError):
            recreated.resolve(self.handle)

    def test_compare_and_swap_and_claim_is_single_use(self):
        first = self.write()
        with self.assertRaises(PrivateFilesError):
            self.write()
        self.write(content=b"refreshed", expected=first["sha256"])
        self.assertEqual(base64.b64decode(self.files.read(self.handle, "auth/state.json", 100)["contentBase64"]), b"refreshed")
        root = self.files.claim(self.handle, "process-a")
        self.assertFalse(root.is_relative_to(self.root / "workspace"))
        with self.assertRaises(PrivateFilesError):
            self.write("another")
        with self.assertRaises(PrivateFilesError):
            self.files.claim(self.handle, "process-a")

    def test_symlink_hardlink_special_file_and_traversal_rejected(self):
        outside = self.root / "outside"
        outside.write_text("outside-value")
        attachment = self.files.resolve(self.handle)
        (attachment.root / "link").symlink_to(outside)
        os.link(outside, attachment.root / "hard")
        os.mkfifo(attachment.root / "pipe")
        (attachment.root / "dir").symlink_to(self.root, target_is_directory=True)
        for path in ("../outside", "/outside", "dir/outside", "link", "hard", "pipe", "auth//state", "a\\b"):
            with self.subTest(path=path), self.assertRaises(PrivateFilesError):
                self.files.read(self.handle, path, 100)
            with self.subTest(write=path), self.assertRaises(PrivateFilesError):
                self.write(path)
        self.assertEqual(outside.read_text(), "outside-value")

    def test_size_limits_and_tombstone(self):
        with self.assertRaises(PrivateFilesError):
            self.write(content=b"a" * (MAX_FILE_BYTES + 1))
        self.write(content=b"larger-than-read")
        with self.assertRaises(PrivateFilesError):
            self.files.read(self.handle, "auth/state.json", 1)
        self.files.release(self.handle)
        with self.assertRaises(PrivateFilesError):
            self.files.prepare("process-a")
        self.files.prepare("process-b")
        with self.assertRaises(PrivateFilesError):
            self.files.prepare("process-c")

    def test_read_and_release_require_confirmed_process_tree_exit(self):
        self.write()
        self.files.claim(self.handle, "process-a")
        runtime = SimpleNamespace(private_files=self.files, services={}, starting_service_ids=set())
        payload = {"handle": self.handle, "path": "auth/state.json", "maxBytes": 100}
        for operation in ("read", "release"):
            with self.assertRaises(PrivateFilesError):
                handle_request(runtime, operation, payload)
        service = SimpleNamespace(refresh=Mock(), process=Mock(), cgroup_cleaned=False)
        runtime.services["process-a"] = service
        service.process.poll.return_value = 0
        with self.assertRaises(PrivateFilesError):
            handle_request(runtime, "read", payload)
        service.cgroup_cleaned = True
        self.assertIn("sha256", handle_request(runtime, "read", payload))
        self.assertEqual(handle_request(runtime, "release", payload), {"released": True})

    def test_sealed_unstarted_identity_allows_collection_but_never_reuse(self):
        self.write()
        self.files.claim(self.handle, "process-a")
        runtime = SimpleNamespace(private_files=self.files, services={}, starting_service_ids=set(),
                                  cancelled_unstarted_ids={"process-a"})
        payload = {"handle": self.handle, "path": "auth/state.json", "maxBytes": 100}
        self.assertIn("sha256", handle_request(runtime, "read", payload))
        self.assertEqual(handle_request(runtime, "release", payload), {"released": True})
        with self.assertRaises(PrivateFilesError):
            self.files.claim_for_start(self.handle, "process-a")
        with self.assertRaises(PrivateFilesError):
            self.files.claim_for_start(None, "process-a")

    def test_start_requires_the_original_handle_and_process(self):
        for handle, process_id in ((None, "process-a"), (self.handle, "process-b"),
                                   ({**self.handle, "generation": "0" * 32}, "process-a")):
            with self.subTest(process=process_id), self.assertRaises(PrivateFilesError):
                self.files.claim_for_start(handle, process_id)
        self.assertFalse(self.files.resolve(self.handle).claimed)
        self.files.claim_for_start(self.handle, "process-a")
        with self.assertRaises(PrivateFilesError):
            self.files.claim_for_start(self.handle, "process-a")
        self.assertIsNone(self.files.claim_for_start(None, "ordinary-process"))

    def test_reservation_blocks_collection_and_duplicate_preparation(self):
        self.write()
        runtime = SimpleNamespace(private_files=self.files, services={}, starting_service_ids={"process-a"})
        for operation, payload in (("prepare", {"processId": "process-a"}),
                                   ("read", {"handle": self.handle, "path": "auth/state.json", "maxBytes": 100}),
                                   ("release", {"handle": self.handle})):
            with self.subTest(operation=operation), self.assertRaises(PrivateFilesError) as rejected:
                handle_request(runtime, operation, payload)
            self.assertEqual(rejected.exception.status, 409)
        runtime.starting_service_ids.clear()
        runtime.services["process-a"] = SimpleNamespace(refresh=Mock(), process=Mock(), cgroup_cleaned=True)
        runtime.services["process-a"].process.poll.return_value = None
        self.files.claim(self.handle, "process-a")
        for operation in ("read", "release"):
            with self.assertRaises(PrivateFilesError):
                handle_request(runtime, operation, {"handle": self.handle, "path": "auth/state.json", "maxBytes": 100})

    def test_collection_bounds_and_release_are_explicit(self):
        self.write(content=b"a" * MAX_FILE_BYTES)
        result = self.files.read(self.handle, "auth/state.json", MAX_FILE_BYTES)
        self.assertEqual(len(base64.b64decode(result["contentBase64"])), MAX_FILE_BYTES)
        for maximum in (True, 0, -1, MAX_FILE_BYTES + 1):
            with self.subTest(maximum=maximum), self.assertRaises(PrivateFilesError):
                self.files.read(self.handle, "auth/state.json", maximum)
        runtime = SimpleNamespace(private_files=self.files, services={}, starting_service_ids=set())
        for _ in range(2):
            self.assertEqual(handle_request(runtime, "release", {"handle": self.handle}), {"released": True})
        self.assertEqual(sum(command[0] == "umount" for command in self.commands), 1)

    def test_mount_failure_does_not_register_an_attachment(self):
        with patch("private_files.subprocess.run", side_effect=subprocess.CalledProcessError(1, "mount")):
            with self.assertRaises(PrivateFilesError) as rejected:
                self.files.prepare("process-b")
        self.assertEqual(rejected.exception.status, 503)
        self.assertNotIn("process-b", self.files.attachments)
        self.assertEqual(list(self.files.root.iterdir()), [self.files.resolve(self.handle).root])


class StalePrivateMountTest(unittest.TestCase):
    def test_mountinfo_escaped_state_root_is_recognized(self):
        root = pathlib.Path("/var/lib/xpert-nsjail/review space\tline\nback\\slash")
        owned = root / ("a" * 32) / "private" / ("b" * 32)
        escaped = str(owned).replace("\\", r"\134").replace(" ", r"\040").replace("\t", r"\011").replace("\n", r"\012")
        with patch.object(pathlib.Path, "exists", return_value=True), \
             patch.object(pathlib.Path, "read_text", return_value=f"1 0 0:1 / {escaped} rw - tmpfs tmpfs rw"), \
             patch("private_files.subprocess.run") as unmount:
            clear_stale_mounts(root)
        unmount.assert_called_once_with(["umount", str(owned)], check=True, capture_output=True)

    def test_only_exact_runner_attachment_mounts_are_unmounted(self):
        root = pathlib.Path("/var/lib/xpert-nsjail")
        owned = root / ("a" * 32) / "private" / ("b" * 32)
        foreign = [root / "unrelated", pathlib.Path("/outside") / owned.relative_to(root),
                   owned / "nested", root / "not-a-runtime" / "private" / ("c" * 32)]
        mountinfo = "\n".join(f"1 0 0:1 / {path} rw - tmpfs tmpfs rw" for path in [owned, *foreign])
        with patch.object(pathlib.Path, "exists", return_value=True), \
             patch.object(pathlib.Path, "read_text", return_value=mountinfo), \
             patch("private_files.subprocess.run") as unmount:
            clear_stale_mounts(root)
        unmount.assert_called_once_with(["umount", str(owned)], check=True, capture_output=True)

    def test_busy_private_mount_stops_cleanup(self):
        root = pathlib.Path("/var/lib/xpert-nsjail")
        owned = root / ("a" * 32) / "private" / ("b" * 32)
        with patch.object(pathlib.Path, "exists", return_value=True), \
             patch.object(pathlib.Path, "read_text", return_value=f"1 0 0:1 / {owned} rw - tmpfs tmpfs rw"), \
             patch("private_files.subprocess.run", side_effect=subprocess.CalledProcessError(1, "umount")):
            with self.assertRaisesRegex(SystemExit, "refusing state cleanup"):
                clear_stale_mounts(root)


if __name__ == "__main__":
    unittest.main()
