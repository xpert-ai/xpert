"""Process-bound volatile files. No workspace paths or caller-selected mounts.

Invariants: a claimed attachment cannot be written or reused; reads and release
require confirmed process-tree termination. Generation loss never creates state.
"""
from __future__ import annotations

import base64
import hashlib
import os
import pathlib
import re
import stat
import subprocess
import threading
import uuid
from contextlib import contextmanager
from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, Iterator

DIRECTORY = "/run/xpert-private"
MAX_BYTES = 64 * 1024 * 1024
MAX_FILE_BYTES = 4 * 1024 * 1024
PROCESS_ID = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
HASH = re.compile(r"^[a-f0-9]{64}$")


def clear_stale_mounts(root: pathlib.Path) -> None:
    """Only Runner-owned attachment mountpoints beneath the validated state root."""
    mountinfo = pathlib.Path('/proc/self/mountinfo')
    if not mountinfo.exists():
        return
    for line in mountinfo.read_text().splitlines():
        fields = line.split()
        if len(fields) < 6:
            continue
        # mountinfo escapes whitespace and backslashes in mountpoint paths.
        target = pathlib.Path(re.sub(r"\\(040|011|012|134)", lambda match: chr(int(match[1], 8)), fields[4]))
        try:
            parts = target.relative_to(root).parts
        except ValueError:
            continue
        if (len(parts) == 3 and re.fullmatch(r"[a-f0-9]{16,64}", parts[0]) and parts[1] == "private"
                and re.fullmatch(r"[a-f0-9]{32}", parts[2])):
            try:
                subprocess.run(["umount", str(target)], check=True, capture_output=True)
            except subprocess.SubprocessError:
                raise SystemExit("Stale private attachment remains in use; refusing state cleanup") from None


class PrivateFilesError(Exception):
    def __init__(self, message: str, status: int = HTTPStatus.BAD_REQUEST, *, code: str | None = None):
        super().__init__(message)
        self.status = status
        self.code = code


@dataclass
class Attachment:
    handle: dict[str, Any]
    root: pathlib.Path
    claimed: bool = False
    released: bool = False


class PrivateFiles:
    def __init__(self, root: pathlib.Path, environment_id: str, uid: int, gid: int, maximum: int = 32):
        self.root, self.environment_id = root, environment_id
        self.uid, self.gid, self.maximum = uid, gid, maximum
        self.generation = uuid.uuid4().hex
        self.attachments: dict[str, Attachment] = {}
        self.lock = threading.RLock()

    def prepare(self, process_id: Any) -> dict[str, Any]:
        if not isinstance(process_id, str) or not PROCESS_ID.fullmatch(process_id):
            raise PrivateFilesError("Invalid private process reference")
        with self.lock:
            existing = self.attachments.get(process_id)
            if existing:
                if existing.released:
                    raise PrivateFilesError("Private attachment was released", HTTPStatus.GONE)
                return dict(existing.handle)
            if len(self.attachments) >= self.maximum:
                raise PrivateFilesError("Private attachment limit reached", HTTPStatus.TOO_MANY_REQUESTS)
            attachment_id = uuid.uuid4().hex
            root = self.root / attachment_id
            root.mkdir(parents=True, mode=0o700)
            try:
                subprocess.run(["mount", "-t", "tmpfs", "-o",
                                f"size={MAX_BYTES},mode=0700,uid={self.uid},gid={self.gid},nodev,nosuid,noexec",
                                "tmpfs", str(root)], check=True, capture_output=True)
            except subprocess.SubprocessError:
                root.rmdir()
                raise PrivateFilesError("Private attachment unavailable", HTTPStatus.SERVICE_UNAVAILABLE) from None
            handle = {"version": 1, "environmentId": self.environment_id, "processId": process_id,
                      "generation": self.generation, "attachmentId": attachment_id, "directory": DIRECTORY}
            self.attachments[process_id] = Attachment(handle, root)
            return dict(handle)

    def resolve(self, handle: Any, allow_released: bool = False) -> Attachment:
        if not isinstance(handle, dict) or not isinstance(handle.get("processId"), str):
            raise PrivateFilesError("Invalid private attachment")
        attachment = self.attachments.get(handle["processId"])
        if not attachment or attachment.handle != handle or (attachment.released and not allow_released):
            raise PrivateFilesError("Private attachment unavailable", HTTPStatus.NOT_FOUND,
                                    code="private_attachment_unavailable")
        return attachment

    def claim(self, handle: Any, process_id: str) -> pathlib.Path:
        with self.lock:
            attachment = self.resolve(handle)
            if attachment.handle["processId"] != process_id or attachment.claimed:
                raise PrivateFilesError("Private attachment cannot be reused", HTTPStatus.CONFLICT)
            attachment.claimed = True
            return attachment.root

    def claim_for_start(self, handle: Any, process_id: str) -> pathlib.Path | None:
        with self.lock:
            if handle is None:
                if process_id in self.attachments:
                    raise PrivateFilesError("Private attachment is required for its original process", HTTPStatus.CONFLICT)
                return None
            return self.claim(handle, process_id)

    @contextmanager
    def parent(self, attachment: Attachment, path: Any, create: bool = False) -> Iterator[tuple[int, str]]:
        if (not isinstance(path, str) or not path or len(path) > 1024 or "\x00" in path
                or "\\" in path or any(part in ("", ".", "..") for part in path.split("/"))):
            raise PrivateFilesError("Invalid private file path")
        descriptors: list[int] = []
        try:
            fd = os.open(attachment.root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            descriptors.append(fd)
            parts = path.split("/")
            for part in parts[:-1]:
                if create:
                    try:
                        os.mkdir(part, mode=0o700, dir_fd=fd)
                        os.chown(part, self.uid, self.gid, dir_fd=fd, follow_symlinks=False)
                    except FileExistsError:
                        pass
                fd = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
                descriptors.append(fd)
            yield fd, parts[-1]
        except FileNotFoundError:
            raise PrivateFilesError("Private file not found", HTTPStatus.NOT_FOUND) from None
        except OSError:
            raise PrivateFilesError("Private file access rejected") from None
        finally:
            for fd in reversed(descriptors):
                os.close(fd)

    @staticmethod
    def read_at(fd: int, name: str, maximum: int) -> bytes:
        file_fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
        with os.fdopen(file_fd, "rb") as file:
            info = os.fstat(file.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > maximum:
                raise PrivateFilesError("Private file rejected or exceeds limit")
            content = file.read(maximum + 1)
            if len(content) > maximum:
                raise PrivateFilesError("Private file exceeds limit")
            return content

    def read(self, handle: Any, path: Any, maximum: Any) -> dict[str, str]:
        if type(maximum) is not int or maximum < 1 or maximum > MAX_FILE_BYTES:
            raise PrivateFilesError("Invalid private file limit")
        with self.lock:
            attachment = self.resolve(handle)
            with self.parent(attachment, path) as (fd, name):
                content = self.read_at(fd, name, maximum)
            return {"contentBase64": base64.b64encode(content).decode(), "sha256": hashlib.sha256(content).hexdigest()}

    def write(self, handle: Any, path: Any, encoded: Any, expected_hash: Any) -> dict[str, str]:
        if not isinstance(encoded, str) or len(encoded) > 4 * ((MAX_FILE_BYTES + 2) // 3):
            raise PrivateFilesError("Private file exceeds limit")
        if expected_hash is not None and (not isinstance(expected_hash, str) or not HASH.fullmatch(expected_hash)):
            raise PrivateFilesError("Invalid private file revision")
        try:
            content = base64.b64decode(encoded, validate=True)
        except ValueError:
            raise PrivateFilesError("Invalid private file content") from None
        if len(content) > MAX_FILE_BYTES:
            raise PrivateFilesError("Private file exceeds limit")
        with self.lock:
            attachment = self.resolve(handle)
            if attachment.claimed:
                raise PrivateFilesError("Private attachment is sealed", HTTPStatus.CONFLICT)
            with self.parent(attachment, path, create=True) as (fd, name):
                try:
                    previous = self.read_at(fd, name, MAX_FILE_BYTES)
                    current_hash = hashlib.sha256(previous).hexdigest()
                except FileNotFoundError:
                    current_hash = None
                if current_hash != expected_hash:
                    raise PrivateFilesError("Private file revision conflict", HTTPStatus.CONFLICT)
                temporary = ".write-" + uuid.uuid4().hex
                try:
                    output = os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600, dir_fd=fd)
                    with os.fdopen(output, "wb") as file:
                        os.fchown(file.fileno(), self.uid, self.gid)
                        file.write(content)
                        file.flush()
                        os.fsync(file.fileno())
                    os.rename(temporary, name, src_dir_fd=fd, dst_dir_fd=fd)
                finally:
                    try:
                        os.unlink(temporary, dir_fd=fd)
                    except FileNotFoundError:
                        pass
            return {"sha256": hashlib.sha256(content).hexdigest()}

    def release(self, handle: Any) -> None:
        with self.lock:
            attachment = self.resolve(handle, allow_released=True)
            if attachment.released:
                return
            try:
                subprocess.run(["umount", str(attachment.root)], check=True, capture_output=True)
            except subprocess.SubprocessError:
                raise PrivateFilesError("Private attachment remains in use", HTTPStatus.CONFLICT) from None
            attachment.root.rmdir()
            attachment.released = True

    def destroy(self) -> None:
        with self.lock:
            for attachment in self.attachments.values():
                if not attachment.released:
                    self.release(attachment.handle)


def handle_request(runtime: Any, operation: str, payload: Any) -> Any:
    """Called under the runtime lock; no separate state registry or process creation."""
    if not isinstance(payload, dict):
        raise PrivateFilesError("Invalid private files request")
    files = runtime.private_files
    if operation == "prepare":
        process_id = payload.get("processId")
        if not isinstance(process_id, str) or not PROCESS_ID.fullmatch(process_id):
            raise PrivateFilesError("Invalid private process reference")
        if process_id in runtime.services or process_id in runtime.starting_service_ids:
            raise PrivateFilesError("Process already reserved", HTTPStatus.CONFLICT)
        return files.prepare(process_id)
    handle = payload.get("handle")
    attachment = files.resolve(handle, allow_released=operation == 'release')
    if operation == 'release' and attachment.released:
        return {"released": True}
    process_id = attachment.handle["processId"]
    service = runtime.services.get(process_id)
    if service:
        service.refresh()
    terminated = (service is not None and service.process.poll() is not None and service.cgroup_cleaned)
    terminated = terminated or process_id in getattr(runtime, 'cancelled_unstarted_ids', set())
    if operation in ("read", "release") and (process_id in runtime.starting_service_ids or (attachment.claimed and not terminated)):
        raise PrivateFilesError("Private process termination is not confirmed", HTTPStatus.CONFLICT)
    if operation == "read":
        return files.read(handle, payload.get("path"), payload.get("maxBytes"))
    if operation == "write":
        return files.write(handle, payload.get("path"), payload.get("contentBase64"), payload.get("expectedHash"))
    if operation == "release":
        files.release(handle)
        return {"released": True}
    raise PrivateFilesError("Private files operation not found", HTTPStatus.NOT_FOUND)
