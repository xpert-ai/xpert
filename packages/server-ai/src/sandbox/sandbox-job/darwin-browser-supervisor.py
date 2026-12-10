"""Run one development Browser Job in its own launchd resource coalition."""
import ctypes
import errno
import json
import os
import plistlib
import re
import select
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import time
import uuid

lib = ctypes.CDLL(None, use_errno=True)
PROC_PIDCOALITIONINFO = 20
PROC_PIDUNIQIDENTIFIERINFO = 17
LOCAL_PEERPID = 2
stopping = False


def stop(*unused):
    global stopping
    stopping = True


def coalition(pid):
    # proc_pidcoalitioninfo begins with resource and jetsam coalition IDs.
    info = (ctypes.c_uint64 * 5)()
    if lib.proc_pidinfo(pid, PROC_PIDCOALITIONINFO, 0, info, ctypes.sizeof(info)) == ctypes.sizeof(info):
        return info[0]


def members(group):
    # The first two fields of coalition_resource_usage count tasks started/exited.
    usage = (ctypes.c_uint64 * 128)()
    if lib.coalition_info_resource_usage(ctypes.c_uint64(group), usage, ctypes.sizeof(usage)) != 0:
        raise OSError(ctypes.get_errno(), 'Cannot read resource coalition accounting')
    return usage[0] - usage[1]


def signal_members(group, sig):
    size = lib.proc_listpids(1, 0, None, 0)
    if size <= 0:
        raise RuntimeError('Cannot enumerate processes')
    pids = (ctypes.c_int * (size // 4 + 64))()
    used = lib.proc_listpids(1, 0, pids, ctypes.sizeof(pids))
    if used <= 0:
        raise RuntimeError('Cannot enumerate processes')
    for pid in pids[:used // 4]:
        if pid == os.getpid() or pid <= 1:
            continue
        # Capture the PID version before checking membership. A recycled PID
        # cannot receive the signal if either observation races with process exit.
        identity = ctypes.create_string_buffer(56)
        if lib.proc_pidinfo(pid, PROC_PIDUNIQIDENTIFIERINFO, 0, identity, 56) != 56 or coalition(pid) != group:
            continue
        token = (ctypes.c_uint32 * 8)()
        token[5] = pid
        token[7] = struct.unpack_from('=I', identity.raw, 32)[0]
        error = lib.proc_signal_with_audittoken(token, sig)
        if error not in (0, errno.ESRCH):
            raise OSError(error, 'Cannot signal coalition member')


def worker(address):
    with socket.socket(socket.AF_UNIX) as control:
        control.connect(address)
        msg, fds, flags, _ = socket.recv_fds(control, 1, 3)
        if msg != b'J' or len(fds) != 3 or flags & socket.MSG_CTRUNC:
            return
        with control.makefile('rb') as stream:
            spec = json.loads(stream.readline())
        group = coalition(os.getpid())
        if not group or group != spec['coalition'] or members(group) != 1:
            raise RuntimeError('Browser Job needs an exclusive launchd resource coalition')
        try:
            child = subprocess.Popen(spec['argv'], cwd=spec['cwd'], env=spec['env'],
                                     stdin=fds[0], stdout=fds[1], stderr=fds[2], close_fds=True)
        except OSError:
            control.sendall(b'{"state":"not_started","exitCode":127}\n')
            return
        finally:
            for fd in fds:
                os.close(fd)
        deadline = None
        while True:
            # EOF also covers the API or broker dying during execution.
            if select.select([control], [], [], .03)[0] or child.poll() is not None or stopping:
                if deadline is None:
                    deadline = time.monotonic() + .4
                if child.poll() is not None and members(group) == 1:
                    control.sendall(json.dumps(dict(state='exited', exitCode=child.returncode)).encode() + b'\n')
                    return
                signal_members(group, signal.SIGTERM if time.monotonic() < deadline else signal.SIGKILL)
                time.sleep(.025)


def launchctl(*args, **kwargs):
    return subprocess.run(['/bin/launchctl', *args], stdin=subprocess.DEVNULL, capture_output=True,
                          text=True, timeout=10, **kwargs)


def broker(owner, argv):
    label = 'ai.xpert.browser-job.' + uuid.uuid4().hex
    domain = 'gui/' + str(os.getuid())
    target = domain + '/' + label
    os.write(3, b'{"ready":true}\n')
    with tempfile.TemporaryDirectory(prefix='xpert-browser-', dir='/tmp') as directory, socket.socket(socket.AF_UNIX) as server:
        address = directory + '/control'
        server.bind(address)
        server.listen(1)
        server.settimeout(10)
        plist = directory + '/job.plist'
        with open(plist, 'wb') as out:
            plistlib.dump(dict(Label=label, ProgramArguments=[sys.executable, '-I', __file__, '--worker', address],
                               RunAtLoad=True, KeepAlive=False, ProcessType='Interactive'), out)
        submitted = launchctl('bootstrap', domain, plist)
        if submitted.returncode:
            raise RuntimeError('launchd could not register Browser Job: ' + submitted.stderr.strip())
        try:
            with server.accept()[0] as connection:
                pid = connection.getsockopt(0, LOCAL_PEERPID)
                info = launchctl('print', target, check=True).stdout
                group = coalition(pid)
                if not group or not re.search(r'^\s*pid = ' + str(pid) + r'$', info, re.M) or not re.search(
                        r'resource coalition = \{\s*ID = ' + str(group) + r'\b', info):
                    raise RuntimeError('Could not verify Browser Job ownership')
                if stopping or os.getppid() != owner:
                    return dict(state='not_started', exitCode=127)
                socket.send_fds(connection, [b'J'], [0, 1, 2])
                connection.sendall(json.dumps(dict(argv=argv, cwd=os.getcwd(), env=dict(os.environ),
                                                   coalition=group)).encode() + b'\n')
                cancelled = False
                while not select.select([connection], [], [], .05)[0]:
                    if not cancelled and (stopping or os.getppid() != owner):
                        connection.shutdown(socket.SHUT_WR)
                        cancelled = True
                with connection.makefile('rb') as stream:
                    return json.loads(stream.readline())
        finally:
            launchctl('bootout', target, check=True)


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    if sys.argv[1] == '--worker':
        worker(sys.argv[2])
    else:
        receipt = broker(int(sys.argv[1]), sys.argv[2:])
        os.write(3, json.dumps(dict(version=1, coverage='descendants', **receipt)).encode())
