"""Generation-bound process cancellation; ordinary service stop remains restartable.

The runtime lock serializes start reservation and cancellation. A cancelled identity
is sealed on disk before success is returned. A request racing an in-flight launch
remains unresolved until the original process can be observed and stopped.
"""
import json
import os
from http import HTTPStatus


def require_generation(runtime, generation, error):
    if not isinstance(generation, str) or generation != runtime.private_files.generation:
        raise error("Original process generation is unavailable", HTTPStatus.CONFLICT)


def tombstone_path(runtime, state_root, service_id):
    return state_root / runtime.runtime_id / "process-cancellations" / (service_id + ".json")


def guard_start(runtime, state_root, service_id, error):
    if tombstone_path(runtime, state_root, service_id).exists():
        raise error("Process identity was cancelled", HTTPStatus.CONFLICT)


def cancelled_states(runtime, state_root):
    root = state_root / runtime.runtime_id / "process-cancellations"
    return [json.loads(path.read_text()) for path in root.glob("*.json")
            if path.stem not in runtime.services]


def cancel_process(runtime, state_root, service_id, generation, maximum, error, now):
    with runtime.lock:
        runtime.ensure_active()
        require_generation(runtime, generation, error)
        path = tombstone_path(runtime, state_root, service_id)
        if path.exists():
            return json.loads(path.read_text())
        if service_id in runtime.starting_service_ids:
            raise error("Original process is still starting", HTTPStatus.CONFLICT)
        service = runtime.services.get(service_id)
        if service:
            service.stop()
            state = service.state()
            if state["exitCode"] is None or not service.cgroup_cleaned:
                raise error("Process termination is not confirmed", HTTPStatus.CONFLICT)
        else:
            if service_id in runtime.attempted_service_ids:
                raise error("Original process launch outcome is unknown", HTTPStatus.CONFLICT)
            retained = set(runtime.services).union(runtime.starting_service_ids, runtime.attempted_service_ids)
            retained.update(p.stem for p in path.parent.glob("*.json"))
            if service_id not in retained and len(retained) >= maximum:
                raise error("NsJail runtime service record limit reached", HTTPStatus.TOO_MANY_REQUESTS)
            state = {"serviceId": service_id, "status": "stopped", "exitCode": None,
                     "actualPort": None, "signal": None, "startedAt": None, "stoppedAt": now(),
                     "transportMode": "none", "processOutcome": {"state": "not_started", "reason": "cancelled"}}
        state["generation"] = generation
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(".tmp")
        with temporary.open("w") as output:
            json.dump(state, output)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
        directory = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
        if state.get("processOutcome", {}).get("state") == "not_started":
            runtime.cancelled_unstarted_ids.add(service_id)
        return state
