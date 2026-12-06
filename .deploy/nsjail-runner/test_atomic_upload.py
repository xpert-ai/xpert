import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
from atomic_upload import atomic_upload


class AtomicUploadTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.directory.name)
        self.parent = os.open(self.root, os.O_RDONLY | os.O_DIRECTORY)

    def tearDown(self):
        os.close(self.parent)
        self.directory.cleanup()

    def write(self, name, content):
        atomic_upload(self.parent, name, content, os.geteuid(), os.getegid())

    def test_atomic_replacement_preserves_permissions_and_old_open_generation(self):
        target = self.root / 'note'
        target.write_bytes(b'old')
        target.chmod(0o640)
        with target.open('rb') as old:
            self.write('note', b'new')
            self.assertEqual(old.read(), b'old')
        self.assertEqual(target.read_bytes(), b'new')
        self.assertEqual(target.stat().st_mode & 0o777, 0o640)
        self.assertEqual([p.name for p in self.root.iterdir()], ['note'])

    def test_failed_publish_leaves_original_content_and_cleans_temporary_file(self):
        (self.root / 'note').write_bytes(b'original')
        with mock.patch('atomic_upload.os.replace', side_effect=OSError('commit failed')):
            with self.assertRaisesRegex(OSError, 'commit failed'):
                self.write('note', b'new')
        self.assertEqual((self.root / 'note').read_bytes(), b'original')
        self.assertEqual([p.name for p in self.root.iterdir()], ['note'])

    def test_rejects_symbolic_and_hard_link_targets(self):
        target = self.root / 'note'
        target.write_bytes(b'original')
        (self.root / 'alias').symlink_to(target)
        os.link(target, self.root / 'hard')
        for name in ['alias', 'hard']:
            with self.assertRaises(OSError):
                self.write(name, b'bad')
        self.assertEqual(target.read_bytes(), b'original')

    @unittest.skipUnless(sys.platform == 'linux' and os.geteuid() == 0, 'requires Linux root to exercise jail identity')
    def test_original_jail_identity_cannot_overwrite_root_private_files(self):
        self.root.chmod(0o777)
        target = self.root / 'private'
        target.write_bytes(b'private')
        target.chmod(0o600)
        script = '''
import os, sys
sys.path.insert(0, sys.argv[1])
from atomic_upload import atomic_upload
fd = os.open(sys.argv[2], os.O_RDONLY | os.O_DIRECTORY)
try:
    atomic_upload(fd, 'created', b'new', os.getuid(), os.getgid())
    try:
        atomic_upload(fd, 'private', b'bad', os.getuid(), os.getgid())
    except PermissionError:
        pass
    else:
        raise AssertionError('private file was writable')
finally:
    os.close(fd)
'''
        subprocess.run([sys.executable, '-I', '-c', script, str(pathlib.Path(__file__).resolve().parent), str(self.root)],
                       user=10001, group=10001, extra_groups=[], check=True)
        self.assertEqual((self.root / 'created').stat().st_uid, 10001)
        self.assertEqual(target.read_bytes(), b'private')
