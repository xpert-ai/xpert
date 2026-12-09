# Passive inspection before a startup receipt

`IAgentRuntimeStrategy.inspectUnstarted` is optional. It can prove that an original invocation was rejected before execution when no startup handle was saved. It must never call `start`, acquire a workspace/account, create a process, or retry business input.

The host authorizes the original target and resolves the pinned provider before inspection. It skips this path when a handle or a reported outcome exists, the startup lease is live or invalid (including an empty string), or another host owns the execution. A reported outcome needs execution settlement, not admission inspection. The inspection context provides a separate identity snapshot, a cooperative abort signal and capability availability (`has`) only; it exposes neither implementations nor checkpoint authority, and receives no business prompt. The abort signal is not a hard deadline or proof of termination.

Return `undefined` or `unknown` if the outcome cannot be proved. An absent handle alone is not proof. A confirmed rejection must return `failed` (or a confirmed `cancelled`) with an invocation-bound provider receipt and settled completion evidence. Version 2 completion evidence must match the original host-assigned attempt target; a provider without that evidence must remain unknown. Admission inspection cannot return business success.

The host validates the existing completion contract and saves against exactly the inspected revision. A concurrent checkpoint or renewed lease invalidates the observation; it is never merged into a newer revision. Persistence, events and task result delivery use the ordinary Invocation store.

Providers without this optional method retain their existing behavior. This extension adds no retry authority, HTTP endpoint or storage schema.
