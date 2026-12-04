"""Publish one upload without truncating the live file; use the caller's identity.
The host coordinates the workspace with file APIs before invoking this operation.
Never replace a linked target or a file this identity cannot open for writing.
"""
import errno
import os
import stat


def atomic_upload(parent: int, leaf: str, content: bytes, uid: int, gid: int) -> None:
    existing = None
    try:
        descriptor = os.open(leaf, os.O_WRONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    except FileNotFoundError:
        pass
    else:
        try:
            existing = os.fstat(descriptor)
            if not stat.S_ISREG(existing.st_mode) or existing.st_nlink != 1:
                raise OSError(errno.EPERM, 'Refusing to replace a non-regular or linked file')
        finally:
            os.close(descriptor)
    temporary = '.workspace-write-' + os.urandom(16).hex() + '.tmp'
    # Upload parents may be O_PATH descriptors, including write/search-only directories.
    # Such directories allow a commit without granting permission to list/fsync them.
    try:
        sync_parent = os.open('.', os.O_RDONLY | os.O_DIRECTORY, dir_fd=parent)
    except PermissionError:
        sync_parent = None
    try:
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                             stat.S_IMODE(existing.st_mode) if existing else 0o644, dir_fd=parent)
        with os.fdopen(descriptor, 'wb') as output:
            owner = (existing.st_uid, existing.st_gid) if existing else (uid, gid)
            current = os.fstat(output.fileno())
            if (current.st_uid, current.st_gid) != owner:
                os.fchown(output.fileno(), *owner)
            if existing:
                os.fchmod(output.fileno(), stat.S_IMODE(existing.st_mode) & 0o777)
            output.write(content)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, leaf, src_dir_fd=parent, dst_dir_fd=parent)
        if sync_parent is not None:
            os.fsync(sync_parent)
    finally:
        if sync_parent is not None:
            os.close(sync_parent)
        try:
            os.unlink(temporary, dir_fd=parent)
        except FileNotFoundError:
            pass
