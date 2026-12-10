"""Real Runner probe using disposable runtimes and synthetic file content only."""
import base64
import json
import os
import pathlib
import shlex
import time
import urllib.error
import urllib.request
import uuid

TOKEN = os.environ["XPERT_NSJAIL_RUNNER_TOKEN"]
ROOT = pathlib.Path(os.environ.get("XPERT_NSJAIL_WORKSPACE_ROOT", "/sandbox"))


def rpc(path, data=None, method=None, expected=None):
    request = urllib.request.Request("http://127.0.0.1:8090" + path,
        data=json.dumps(data).encode() if data is not None else None,
        headers={"authorization": "Bearer " + TOKEN, "content-type": "application/json"},
        method=method or ("POST" if data is not None else "GET"))
    try:
        with urllib.request.urlopen(request, timeout=45) as response:
            body = response.read()
            if expected: raise AssertionError("Expected rejected request")
            return json.loads(body) if body else None
    except urllib.error.HTTPError as error:
        if error.code != expected: raise AssertionError(f"Unexpected RPC HTTP {error.code} at {path}") from None
        return json.loads(error.read())


runtime_id = uuid.uuid4().hex
workspace = ROOT / ("private-probe-" + runtime_id)
workspace.mkdir(mode=0o700)
os.chown(workspace, 1000, 1000)
prefix = f"/v1/runtimes/{runtime_id}"


def create():
    rpc("/v1/runtimes", {"runtimeId": runtime_id, "workspacePath": str(workspace), "workingDirectory": "/workspace"})


def prepare(process_id):
    return rpc(prefix + "/private-files/prepare", {"processId": process_id})


def start(handle, command):
    return rpc(prefix + "/services", {"serviceId": handle["processId"], "command": command, "cwd": "/workspace",
        "privateFiles": handle, "startupMode": "process", "env": [], "port": None, "readyPattern": None})


def wait(process_id):
    for _ in range(100):
        service = next((item for item in rpc(prefix + "/services") if item["serviceId"] == process_id), None)
        if service and service["status"] in ("stopped", "failed"):
            return service
        time.sleep(0.1)
    raise AssertionError("Process did not terminate")


try:
    assert rpc("/health")["capabilities"]["processPrivateFiles"] is True
    assert rpc("/health")["capabilities"]["processStartup"] is True
    create()
    assert rpc("/health")["capabilities"]["processCancellation"] is True
    request = urllib.request.Request("http://127.0.0.1:8090" + prefix + "/services", headers={"authorization": "Bearer " + TOKEN})
    with urllib.request.urlopen(request) as response:
        generation = response.headers["x-xpert-runtime-generation"]
        response.read()
    sealed_path = prefix + "/services/sealed?generation=" + generation
    sealed = rpc(sealed_path, method="DELETE")
    assert sealed["processOutcome"] == {"state": "not_started", "reason": "cancelled"}
    assert sealed["exitCode"] is None and rpc(sealed_path, method="DELETE") == sealed
    rpc(prefix + "/services", {"serviceId": "sealed", "command": "exit 0", "cwd": "/workspace", "env": [], "startupMode": "process", "generation": generation}, expected=409)
    rpc(prefix + "/services/foreign?generation=" + "0" * 32, method="DELETE", expected=409)
    # Real short processes and readiness failures have identical semantics with or without files.
    for attached in (False, True):
        for exit_code in (0, 7):
            process_id = f"startup-{attached}-{exit_code}"
            attachment = prepare(process_id) if attached else None
            payload = {"serviceId": process_id, "command": f"exit {exit_code}", "cwd": "/workspace",
                       "env": [], "startupMode": "process"}
            if attachment:
                payload["privateFiles"] = attachment
            rpc(prefix + "/services", {**payload, "readyPattern": "NEVER"}, expected=400)
            rpc(prefix + "/services", payload)
            assert wait(process_id)["exitCode"] == exit_code
            if attachment:
                rpc(prefix + "/private-files/release", {"handle": attachment})
        service_id = f"readiness-{attached}"
        attachment = prepare(service_id) if attached else None
        payload = {"serviceId": service_id, "command": "exit 0", "cwd": "/workspace",
                   "env": [], "readyPattern": "NEVER"}
        if attachment:
            payload["privateFiles"] = attachment
        rpc(prefix + "/services", payload, expected=400)
        assert wait(service_id)["status"] == "failed"
        if attachment:
            rpc(prefix + "/private-files/release", {"handle": attachment})
    handle = prepare("refresh")
    rpc(prefix + "/private-files/write", {"handle": handle, "path": "seed", "contentBase64": base64.b64encode(b"synthetic-private").decode(), "expectedHash": None})
    result = rpc(prefix + "/exec", {"command": "test ! -e /run/xpert-private && test ! -e /workspace/seed", "timeoutMs": 10000, "maxOutputBytes": 1024})
    assert result["exitCode"] == 0
    start(handle, "test \"$(cat /run/xpert-private/seed)\" = synthetic-private && printf refreshed > /run/xpert-private/seed && sleep 2")
    rpc(prefix + "/private-files/read", {"handle": handle, "path": "seed", "maxBytes": 100}, expected=409)
    assert wait("refresh")["exitCode"] == 0
    result = rpc(prefix + "/private-files/read", {"handle": handle, "path": "seed", "maxBytes": 100})
    assert base64.b64decode(result["contentBase64"]) == b"refreshed"
    rpc(prefix + "/services", {"serviceId": "refresh", "command": "exit 0", "cwd": "/workspace", "env": []}, expected=409)
    rpc(prefix + "/private-files/write", {"handle": handle, "path": "seed", "contentBase64": "", "expectedHash": result["sha256"]}, expected=409)
    logs = rpc(prefix + "/services/refresh/logs")
    assert "synthetic-private" not in json.dumps(logs) and "refreshed" not in json.dumps(logs)
    rpc(prefix + "/private-files/release", {"handle": handle})
    bounded = prepare("bounded")
    rpc(prefix + "/private-files/write", {"handle": bounded, "path": "limit", "contentBase64": base64.b64encode(b"x" * 4194305).decode(), "expectedHash": None}, expected=400)
    rpc(prefix + "/private-files/write", {"handle": bounded, "path": "limit", "contentBase64": base64.b64encode(b"x" * 4194304).decode(), "expectedHash": None})
    rpc(prefix + "/private-files/read", {"handle": bounded, "path": "limit", "maxBytes": 4194305}, expected=400)
    assert len(base64.b64decode(rpc(prefix + "/private-files/read", {"handle": bounded, "path": "limit", "maxBytes": 4194304})["contentBase64"])) == 4194304
    # Many small files distinguish tmpfs capacity from the image probe's lower RLIMIT_FSIZE.
    fill = """import errno, os, pathlib
root = pathlib.Path('/run/xpert-private')
fs = os.statvfs(root)
assert fs.f_blocks * fs.f_frsize == 64 * 1024 * 1024
try:
    for index in range(70):
        (root / str(index)).write_bytes(b'x' * 1048576)
except OSError as error:
    assert error.errno == errno.ENOSPC
else:
    raise AssertionError('Private filesystem exceeded its capacity')
"""
    start(bounded, "python3 -c " + shlex.quote(fill))
    assert wait("bounded")["exitCode"] == 0
    rpc(prefix + "/private-files/release", {"handle": bounded})
    cancelled = prepare("cancelled")
    start(cancelled, "sleep 120 & wait")
    def sleeping_children():
        matches = []
        for process in pathlib.Path('/proc').iterdir():
            if not process.name.isdigit():
                continue
            try:
                if (process / 'cmdline').read_bytes() == b'sleep\x00120\x00':
                    matches.append(process.name)
            except (FileNotFoundError, ProcessLookupError, PermissionError):
                pass
        return matches
    for _ in range(100):
        if sleeping_children():
            break
        time.sleep(0.05)
    assert sleeping_children(), 'Expected a live child before cancellation'
    rpc(prefix + "/services/cancelled", method="DELETE")
    wait("cancelled")
    assert not sleeping_children(), 'Cancellation left a live child'
    rpc(prefix + "/private-files/release", {"handle": cancelled})
    stale = prepare("stale")
    rpc(prefix, method="DELETE")
    create()
    missing = rpc(prefix + "/private-files/read", {"handle": stale, "path": "seed", "maxBytes": 100}, expected=404)
    assert missing["code"] == "private_attachment_unavailable"
    print(json.dumps({"privateFiles": "passed", "processIsolation": True, "capacityMiB": 64,
        "singleFileMiB": 4, "cancelTree": True, "generationLoss": "no-replay", "startupMode": "independent-of-files"}))
finally:
    rpc(prefix, method="DELETE")
    import shutil
    shutil.rmtree(workspace)
