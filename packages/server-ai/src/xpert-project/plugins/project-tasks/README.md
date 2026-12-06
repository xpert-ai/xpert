# Built-in Project Tasks Plugin

`project-tasks` is registered with `@AgentMiddlewareStrategy` in the platform's built-in middleware catalog and provided by `XpertProjectModule`. It requires no separate npm plugin installation and no longer constructs a `ProjectToolset`.

The project's general agent loads this middleware from the registry by default. Other Assistants can enable **Project tasks** during Desktop or Cloud creation. `ProjectTasksCapabilityProvider`, registered in the same module, composes a required middleware connection to the primary Agent through the shared Assistant capability mechanism. The capability defaults to off, requires tool calling, and records provenance so Assistant settings can remove its generated contribution later. It also composes `ProjectMiddleware` for selecting or creating a project within the conversation. The shared composition helper deduplicates that provider when another capability, such as Live Dashboard, already contributes it. `ProjectTasksMiddleware` itself retains only task tools. Capability configuration creates no project, executor or permission grant.

Studio users can also add **Plugin → Project Tasks** and connect it to an Agent. Existing nodes and their tool selections are preserved by capability composition. Tool toggles and runtime user preferences use the standard Middleware Tools flow. The middleware does not set `meta.builtin: true`: that flag hides a middleware and prevents users from adding it, unlike the registration source `source.kind: builtin`.

## Tools

| Tool                             | Capability                                                                                                                                      |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `project_list_tasks`             | List current project tasks and their projected Invocation status.                                                                               |
| `project_create_tasks`           | Create todo tasks and return their IDs, revisions, and completion requirements without starting execution.                                      |
| `project_update_tasks`           | Update business tasks and steps without writing execution state owned by the Runtime.                                                           |
| `project_decide_task`            | Let the responsible Agent or an authorized human explicitly accept a result or request rework based on the current implementation and evidence. |
| `project_list_task_runtimes`     | List authorized Runtime bindings in the caller's workspace.                                                                                     |
| `project_dispatch_task`          | Explicitly delegate an existing task; the host supplies the operation's idempotency key.                                                        |
| `project_get_task`               | Read task details and authorized execution results.                                                                                             |
| `project_update_task_plan`       | Revise the task graph with host revision and graph validation.                                                                                  |
| `project_read_task_result`       | Read an authorized report page pinned to the observed result revision.                                                                          |
| `project_recover_task_delivery`  | Recollect missing report files or artifacts without rerunning development.                                                                      |
| `project_control_task_execution` | Stop the selected execution or retry eligible result notifications.                                                                             |

Middleware options are an empty object. Project, conversation, user, organization, execution ID, and Agent identity come from host context; tool arguments and Plugin configuration cannot supply them. Studio can discover tool schemas without an active project, but execution is rejected before any service access. Every invocation rechecks project permissions.

The project's general agent explicitly uses `callerType: project_agent` and `agentKey: general_agent`. Other Assistants use their own Xpert/Agent identity. Legacy Assistant hosts that omit callerType retain existing Assistant semantics; identity is never inferred from an Agent's name. The execution ID comes from the current turn's Runnable config, falling back to host middleware context. The dispatch service validates the persisted relationships between execution, conversation, project, and workspace.

Creation and update tools use strict input schemas with explicit bounds. All tools provide localized `metadata.toolName` values and detailed validation errors. The host propagates the middleware icon, and tool events use the stable provider name `project-tasks`.

### Creating a task hierarchy

`project_create_tasks` accepts `kind: "task" | "summary"` and an optional `parentTaskId`, and returns the saved hierarchy fields. Create the summary first, then use its returned ID when creating children. A summary groups work and cannot itself be dispatched to a Runtime. Creating either kind records the task without starting execution.

The parent must be an existing ordinary summary in the same tenant, organization and project, and must not be completed or cancelled. Provider-owned and Pipeline-owned summaries cannot receive children through this generic creation path. The parent check and child insertion share the project transaction lock, so a parent that finishes while creation waits is rejected. Existing tasks still change hierarchy through the revision-checked graph API; ordinary task updates and `saveAll` cannot reparent or detach them.

`project_get_task` returns `childTasks` for the requested task: direct children in the same tenant, organization and project, ordered by creation time and ID. Each summary contains only `id`, `title`, `kind`, `status` and `revision`; no children returns an empty array. The query runs on demand after project authorization and parent lookup, without recursively reading descendants or inspecting their Invocations. Read a child by ID when its requirements or authorized execution evidence are needed. A summary's child statuses support navigation and coordination, not acceptance: each decision still validates the current candidate and evidence. Read errors are surfaced rather than represented as an empty hierarchy.

Task responsibility is filled from trusted Assistant identity without a discovery tool. Creation defaults an omitted assignee to the current Assistant and returns the saved assignee ID; explicit creation assignments remain intact. At dispatch, an explicitly selected group member becomes responsible, including when the task was initially owned by its creator. For an external Runtime such as Codex, an existing assignee is preserved; an unassigned task defaults to the current Assistant. A Project general agent has no Assistant identity to supply for an unassigned external task. Human users and Runtime bindings are never used as Assistant IDs.

Default and explicit assignments must belong to the Project; historical Assistant versions resolve through the existing family binding rules. A group member's pinned historical version remains the Runtime target, while task responsibility uses its current Assistant ID. If that current identity cannot be resolved, dispatch fails without falling back to the caller or existing owner. Dispatch checks the caller-supplied revision and all admission gates before saving responsibility and the attempt in the same transaction. The owner is committed before external startup, and an attempt persistence failure rolls back the owner and revision. Idempotent replay retains the recorded owner and request identity rather than filling an old attempt retrospectively. Ordinary progress updates never replace an existing owner.

## Plugin task projections

`platform.project.tasks.graph(context)` only reads saved tasks and current execution facts. Plugins call `refresh(context)` after committing domain changes; the `{ status: 'queued' }` response confirms a persisted refresh request, not completion of task synchronization. The graph can briefly show the previous state while the worker runs. Refresh authorization and the worker's access check both use the trusted tenant, organization and user from that request.

Refresh uses the platform Managed Queue (`@xpert-ai/platform / project-task-projection / refresh`) and its existing Redis connections, identity restoration, retries, stalled-job recovery and shutdown draining. Each acknowledged request has a unique lightweight wake-up job; a 250 ms delay and scoped Redis revision/completion markers coalesce expensive snapshots. A fixed project job ID is deliberately avoided: BullMQ would drop refreshes arriving while that job is active. Redundant deliveries skip already synchronized revisions. Redis keys include the environment queue prefix, tenant, organization and project; coalescing markers expire after seven days and can be reconstructed from retained jobs.

Each API limits this handler to one local execution. The existing RedisLockService additionally protects each project across replicas with a renewable 120-second lease. Plugin `snapshot` and `linked` callbacks run outside database transactions and have 30-second wait limits. Task and execution writes use a short transaction and its own manager, with a 2-second lock timeout and 5-second statement timeout. After locking the project row, the writer verifies the Redis lease and refresh revision, and verifies them again before committing. Redis checks are bounded and fail closed. This ordering prevents an expired worker from overwriting its successor; no plugin callback acquires another database connection while holding the project lock.

Failures preserve the saved graph, retain scoped diagnostics when possible, and throw to the platform queue (60 attempts with 5-second backoff). The next successful synchronization clears its diagnostic. Retries beyond that budget require another refresh. Callback timeouts discard late snapshots but cannot cancel arbitrary plugin work. Redis outages return a synchronization-status warning without hiding saved tasks. Recovery depends on the platform queue's Redis persistence; it does not replay Agent executions.

No new database table or migration is required. Deploy the host before plugins that use `refresh`; Bid intentionally does not fall back to write-on-read `graph`. A domain write whose enqueue fails remains saved and needs a subsequent refresh request. `{ status: 'queued' }` is returned only after the queue accepts the wake-up job.

The integration suite is `services/task-projection/project-task-projection.integration.spec.ts`. Set `XPERT_PROJECTION_TEST_DATABASE_URL` and `XPERT_PROJECTION_TEST_REDIS_URL` to disposable test services. It uses its own PostgreSQL schema with a two-connection pool, flushes the test Redis database, and exercises real platform queue delivery, coalescing, access restoration, trailing refresh, lease takeover, rollback and retries.

## Migration and scope

`ProjectToolset`, `CreateProjectToolsetCommand`, its handler, and the Toolset barrel exports have been removed. The original six task management and delegation tool names remain stable; result acceptance adds `project_decide_task`. External code importing the old class or command should configure the `project-tasks` middleware instead. Direct Project-to-Toolset binding remains unsupported.

Delegation preserves requestId, Invocation identity, authorization policies, serialized project dispatch, and explicit `modelSource` requirements. To deploy the complete capability, apply the task association migration, the reliable reply migration, and `20261006-project-task-decisions.sql` in that order.

`project_dispatch_task` and `project_decide_task` omit `requestId` from their model-facing schemas. The tool layer derives a versioned UUID from the project, conversation, thread, caller identity, operation and persisted tool-call ID. Replaying that call reconstructs the same key, including after an Agent run changes. Mutable arguments and the current Agent execution ID are deliberately excluded: changed arguments for the same call must reach the existing conflict checks. Missing tool-call identity fails before issuing a command; there is no random fallback. Models cannot supply or override the key.

The existing dispatch intent or task decision persists that key. Background recovery reads the original intent, preserving earlier records and their existing keys. Internal commands and management APIs retain the full `requestId` contract; no database migration is required. A new tool call gets a new key, so semantic repeats generated by the model are not deduplicated by text similarity. When an earlier call's outcome is uncertain, the Agent must inspect `project_get_task` before intentionally requesting another attempt or decision.

Explicit delegation supports retries with the same host-managed requestId and result inspection. Retrying can recover a reservation that has not started; running executions and executions with an uncertain outcome are never relaunched. Completion requirements are separate from reported step progress. Runtime success does not automatically complete a business task, and finishing every step does not automatically accept a task with an existing Runtime attempt.

## Reliable replies and task progress

After applying the task association migration, apply `handoff/runtime-messaging/migrations/20261006-runtime-reliable-replies.sql` before enabling the background workers. The host recovers pending dispatch intents, observes existing invocations independently of the parent turn, and delivers result references through durable outbox and inbox records. A bounded wait and an asynchronous follow-up compete for the same result claim. Busy conversations queue the result; user stops, pauses, and approval or input waits block automatic continuation.

After delegation, the coordinating Assistant reads the tool results and finishes other actionable coordination, including dispatching independent ready work where the executor's concurrency policy permits it. A running receipt does not end the turn or replace the Assistant's response. Once no other work can proceed without the delegated results, the Assistant reports interim status and ends its turn. Durable result delivery can then resume coordination without another user message, subject to the stop, pause and input/approval barriers above. Do not poll unchanged status, use sleep loops, or dispatch the same work merely to wait. Inspect an uncertain outcome before deciding whether a new attempt is needed. Completion of the Runtime or review report still requires an explicit `project_decide_task` acceptance decision.

Automatic task updates require the latest implementation attempt, unchanged requirements, and the expected task revision. Actual execution maps to `in_progress`, confirmed success to `review`, and confirmed failure to `blocked`. Cancelling a run does not cancel the business task. User decisions and provider-owned tasks are preserved. Observing a child changes only that task; it does not copy the child's status to the summary or increment the summary's revision. Coordinators manage summary state explicitly, so the arrival order of sibling results cannot hide a blocked summary.

See [Reliable Runtime replies](../../../handoff/runtime-messaging/README.md) for authorization, recovery, delivery inspection, and redrive behavior.

## OS and Pro boundary

OS includes the review prompts and report protocol, version-bound evidence checks, acceptance decisions, and Tasks & Timeline presentation. Runtime first authorizes the binding and checks background support. The required host-only `ProjectReviewEnvironment` then checks review-mode support; reviewer assignment and review dispatch both use this ordering. The invocation factory does not compose review prompts, decide review eligibility or verify candidates.

`review/ProjectReviewModule` wires the environment adapter through explicit NestJS injection. The default OS adapter retains the existing Computer OpenCode evidence-only confinement and rejects execution review without a verifier. It does not trust support flags in target configuration. The Computer executor and isolated workspace are implemented by Pro; the Pro module composition selects its Computer adapter. Shared Project services do not import Computer code or inspect provider names or environment configuration.

Project composes the shared execution-review protocol with pure environment startup instructions before launching the CLI. Computer owns its workspace layout and candidate comparison. The adapter compares the persisted candidate outside Project transactions; under the Project lock, acceptance rechecks the inspected revisions and confirms other attempts have stopped. No adapter can accept a task itself. This boundary adds no plugin SDK Capability or runtime registry.

## Persisted review candidate identity

The existing `IXpertProjectTask.reviewSubject` contract has a nullable JSONB mapping on the task entity. It records the implementation task ID, implementation execution ID and specification digest for a review work item. Ordinary tasks keep `null`; this binding does not store a verdict or turn a task into an accepted delivery. A retry must retain the same candidate identity, while a new implementation needs its own binding.

The field is host-owned. Generic create/update/save and step-update paths reject attempts to set or clear it, including `null`. Apply `20261110000000-task-review-subtasks.sql` before deploying a host with this entity mapping; its deployment check verifies the column type and nullability, and repeated application preserves existing task data. Review dispatch creates the binding through the workflow below.

The graph edit endpoint also rejects parent or dependency changes for a bound review task, using the persisted row under the project lock rather than adding authority fields to the public graph. Schedule edits remain available, including plan forms that submit unchanged parent and dependency fields. Ordinary task mutations cannot mark a bound review task completed, nor complete a summary referenced by a host-recorded implementation's `coordination.taskId`. This includes implicit completion from finished steps; a rejected transaction rolls back its step writes. Other ordinary tasks retain their existing completion behavior. These guards reserve completion for review-result projection and coordinated acceptance.

## Independent review work items and coordination

Implementation dispatch can assign `purpose.reviewer: { bindingId, mode: "evidence_only" }`. The binding must be authorized and support the existing confined review adapter. A subsequent implementation attempt cannot silently omit that assignment. Acceptance requires a readable report from the assigned binding and mode and an explicit coordinator decision; runtime success alone is insufficient.

Dispatch a review against the implementation task with `reviewAsSubtask: true`. Under the project lock, the host creates a bound ordinary review task: a sibling under the implementation's summary, or a child of a standalone implementation. The receipt names this review task. Retrying the same request returns the existing attempt; an intentional new review attempt for the same candidate reuses the review task. A new implementation execution gets a new review work item, preserving earlier findings. A cancelled review task cannot be silently reopened.

A confirmed successful review with readable Markdown completes the review work item, including when it identifies defects or limitations. It never accepts the implementation. Invalid reports block the review task; newer attempts and task revisions fence late observations. `project_get_task` exposes scoped `reviewTasks` references without inspecting their Invocations. This uses the persisted task binding and adds no authority fields to `ProjectTaskNode`.

For a child under an ordinary summary, the host pins `purpose.coordination` to the parent's current specification; callers cannot supply it. Children may receive explicit acceptance or rework decisions independently, without completing the summary. To complete the summary, read it with `project_get_task`, assess the referenced implementation and review, then call `project_decide_task` with its `decisionOptions[].decisionRef`, `outcome` and `rationale`. `checks` is optional; the Agent does not assemble execution IDs, digests or evidence arrays. Other non-review children must already be completed. The parent decision and referenced child's decision/status are saved atomically. Rework is allowed while siblings remain unfinished. Parent requirement changes or moving the implementation to another parent invalidate the old coordination evidence.

Ordinary `outcome: "rework"` records feedback and resets the affected task(s) to `todo`; it does not start another execution. Execution-mode review requires a host environment integration. The shared dispatch/acceptance workflow delegates protocol instructions and candidate comparison to Runtime; the default OS Runtime rejects execution-review admission and both operations. Shared contracts or historical read projections alone do not enable execution or acceptance.

## Feedback-linked rework

The independent reviewer submits ordinary Markdown. The coordinator reads it,
records an explicit rework decision using the returned `decisionRef`, then dispatches
`purpose.rework: {reviewExecutionId, feedback}`. Feedback is natural language;
there are no model-generated finding IDs. The host validates the exact review
subject and pins its result revision and digest. Rework receives that report and
coordinator feedback, while a fresh review checks the repaired candidate.

A coordinator may also request rework before an independent review exists, such as
recovery from an execution failure. In that case, omit `purpose.rework`, reuse the
existing task with `purpose: {type: "implementation"}`, and provide concrete recovery
directions in the top-level `instructions` field. A coordinator Assistant execution
ID is not a review execution ID. Any assigned independent review remains required
for the new candidate.

If execution succeeded but report/artifact delivery failed, use
`project_recover_task_delivery` with the current invocation revision. Recovery
re-reads the original report path and/or selected files without another execution.
Successful delivery parts remain unchanged. It creates a new result revision and
records delivery history; it does not accept the task. Cancelled task results cannot be edited through the task recovery tool; completed
review tasks may still recover pending report or artifact delivery.

## Decision references

The Agent-facing `project_decide_task` has three required arguments:

```json
{
    "decisionRef": "<copy from project_get_task.decisionOptions>",
    "outcome": "accept",
    "rationale": "The independent report covers the requested behavior and limitations."
}
```

Read the referenced implementation/review results before deciding. A reference is
an observation of the task revision, implementation specification/result evidence,
and current review execution/report revision and hash. It is neither a permission
nor a business verdict. The host resolves the references and rechecks project and
caller access, candidate contents, pending work and task concurrency. A summary
reference also records its selected implementation child's decision atomically;
other implementation children must already be completed for acceptance. A child
reference alone never accepts its parent. Successful acceptance already records
completion; do not follow it with ordinary status or checklist completion updates.

References are deterministic and require no database table, signing key, cache or
background poll. They become stale when the bound data changes. `ContextChanged`
requires rereading the task and reassessing evidence, not guessing new arguments
or restarting development. Pending reviews, missing reports and inaccessible
results return actionable diagnostics in `decisionOptions`; they do not synthesize
acceptance. A recreated Computer may require a new review of the unchanged candidate
because an old runtime receipt cannot verify a new environment generation.

Host-generated request IDs retain replay semantics: a repeated recorded tool call
returns its original decision, while changing the conclusion under that identity
is rejected. A lost response does not justify a new acceptance call before reading
the decision history. The lower-level service/REST decision contract remains for
existing trusted callers; do not use it as the Agent tool schema. This changes the
Agent tool schema: refresh its tools and skills when upgrading. Previously queued
old-format tool arguments are not automatically translated.

## Result acceptance

When a host Runtime integration supports execution review, an authorized background Runtime may be assigned with `reviewer.mode: "execution"`. Dispatch its review using the exact implementation/evidence references and explicit Project-relative `candidatePaths`; `reviewAsSubtask` keeps it as an independently tracked work item. Runtime supplies the environment and report instructions. Execution reviews may deliver files using the Runtime-defined output base; evidence-only reviews retain their no-file-delivery restriction.

The review's Runtime success or a `pass` report alone does not accept its implementation. An explicit `project_decide_task` acceptance first asks Runtime to compare the pinned candidate, outside the Project transaction. Current revisions, evidence and assignment are rechecked under the Project lock; unfinished Project work blocks acceptance. Candidate comparison is point-in-time evidence, not a filesystem lock or a business-test verdict. Changed or inaccessible candidates require a fresh valid review. Rework does not require a successful candidate comparison. The host-only Runtime factory methods add no SDK snapshot field, plugin capability or environment implementation; providers cannot grant themselves review support through target configuration.

The Runtime reports execution facts only. Successful implementation moves the task to `review`; the Agent responsible for the delegation or an authorized human then calls `project_decide_task`. Ordinary update tools cannot mark a task with Runtime attempts as complete. Updates and dispatch share the project transaction lock to prevent a race in which an attempt appears between a completion check and the save. A decision records the task revision, latest implementation attempt, specification digest, result revision or Artifact version, checks performed, and rationale. The decision and status change are committed in one transaction; retrying the same requestId returns the original decision.

Independent review reuses `project_dispatch_task` with a host-validated review
purpose and pinned candidate references. Evidence-only mode assesses supplied
material with tools disabled; execution review runs authorized independent checks
in a separate candidate workspace. Both return ordinary Markdown describing what
was actually observed and what was not tested.

When a review is delegated, acceptance references its latest matching execution.
The coordinator reads the report and supplies the explicit decision and rationale.
The host validates ownership, candidate/specification identity and result revisions;
it does not extract a verdict from prose. Rework receives that exact report and
natural-language feedback. Artifact and invocation references remain versioned;
a raw workspace path never grants authority or establishes acceptance.

## Multiple Computer runtimes and explicit delivery

Project delegation supports Computer OpenCode, Computer Codex and Computer Qwen Code through authorized Runtime bindings. They require matching `agent-runtimes` adapters, a Computer image and host policy; a CLI binary alone does not register a Runtime. Independent evidence-only review still uses OpenCode, including when Codex or Qwen produced the implementation.

`project_dispatch_task` accepts optional `delivery: { mode: "files", paths: ["report.txt"] }` or `mode: "archive"`. Omission exports nothing. Relative file selection is pinned before dispatch, participates in idempotency and is checked again by the host collector. Explicit export is unavailable for evidence-only review. Execution success and export success remain separate; business acceptance references committed artifact versions and the immutable invocation result.

The Computer adapter owns the CLI protocol; Project owns task decisions. Project Assistants share the project root as their business working directory. Each invocation has a separate `executionDirectory` for runtime receipts, protocol output and ephemeral CLI configuration, plus its own scoped model grant. These directories do not isolate concurrent writes to shared business files or provide a separate security container for each task.

## Project context for coding runtimes

Project dispatch persists the task specification and delegation instructions without inspecting an environment type to compose implementation prompts. The invocation host passes a detached copy of the existing validated `ProjectTaskExecutionContext` through `AgentRuntimeContext.projectTask`. Reply routing stays in the host; this context grants no additional access.

The Agent Runtimes plugin supplements CLI input for explicit implementation tasks after the host runner supplies its receipt. It uses the receipt's actual business working directory, asks the coding agent to read `project.md` when present and discover relevant installed skills under `skills/`, and preserves the original task input. This instruction does not depend on provider names or Computer metadata. Remote adapters without a runner receipt receive no local-workspace instruction; this does not add support for new execution environments.

The coding agent applies the project target, file boundaries and environment instructions to builds and tests. If the delegated task conflicts with those constraints, it reports the concrete conflict to the coordinating Assistant. Requested delivery paths remain relative to the assigned workspace, including when work happens in another authorized directory. The prompt does not install skills, provision an environment, grant access or prove that files exist or were read. Host mounting and permission checks remain with the execution environment.

The bundled `cloud-coding` skill distinguishes two entry paths. For delegated Project delivery, the coordinator assigns implementation, setup, deployment and tests as task outcomes to the Coding Runtime, which starts the CLI; it must not nest another coding CLI or silently finish a failed delegation through its own Shell. For standalone work without a delegated Runtime, the existing direct Shell CLI workflow remains available. A selected `cloud-project-delivery` skill supplies the broader delivery process when installed; this instruction does not install or activate that skill.

Both evidence-only and execution reviews retain their separate prompts and receive no implementation workspace instructions. Existing evidence-only review confinement is unchanged. Install the matching host SDK and Agent Runtimes plugin to enable the prompt supplementation; older hosts that omit the task context do not receive it.

## Conversation presentation

The task graph displays the latest implementation executor for ordinary tasks and the latest review executor for tasks with a host-owned review binding. Each selection stays within that task and execution purpose; a newer attempt without a known executor shows no executor rather than falling back to an older attempt. Legacy executions without a purpose count as implementation. This uses the existing server-side binding and adds no public graph fields, database writes or acceptance decisions.

`reviewReportAvailable` is a read projection after confirmed completion and matching
host-owned task, project, invocation and purpose. It only indicates delivery of a
nonempty Markdown report. Cards display report availability; they do not infer a
business verdict from the report. The explicit task decision owns acceptance.

Creation and updates use ordinary tool steps, without a second Computer component or a creation resource card. Only a committed delegation emits an execution card; implementation and independent review retain separate identities. ChatKit displays execution cards during streaming and updates the original card on background results. `ProjectTaskCardProvider.createCard()` owns resource identity, labels, icons and navigation for both the initial dispatch receipt and subsequent `resolveMany()` refreshes; tools only emit the returned card.

Review cards show report delivery after validating their host associations. Runtime success without a valid review report is not displayed as approval. Coding execution cards open the independent viewer by `invocationId`; timeline execution dots and the task Dialog resolve to that same invocation. Task titles open a centered task Dialog. Legacy task cards and executions without a Coding target retain the timeline fallback. Viewing an execution remains separate from opening its responsible Agent conversation. Public replies summarize task names and outcomes, keeping technical identifiers in tool records unless diagnostics are requested. Previously saved creation cards remain readable; no history migration is performed.

### Pending report reads

`project_read_task_result` returns a normal pending observation when an authorized execution has no report yet. It does not refresh the executor or make a guessed revision valid. Failed, cancelled, waiting and unknown executions remain visible for a coordinator decision. HTTP report readers retain the existing 409 response.

For a running or queued execution delegated by this exact conversation and thread, repeated reads of the same missing report end the current model turn and rely on durable result delivery. Other tasks, parallel coordination and archived-prompt reads remain available. A new user/result message or a newer task observation invalidates that waiting observation. This does not accept a task, start a review or change task state.

Long-context task rehydration preserves a pending report wake while a fresh observation still identifies the same running invocation. A completed result, a changed invocation or an unavailable observation invalidates that wake; reading an unrelated task does not discard it.

## Runtime diagnostics and execution control

`project_get_task` exposes each execution's reported progress, diagnostic summary, observation/start times and terminal error. A `running` status means the execution remains active; it does not establish productive work. The Assistant judges whether a reported issue warrants waiting, investigation or termination. Failed/cancelled executions may leave working-tree changes, commits or pushed branches. Pending business steps and missing reports are not proof that no work occurred; recovery must inspect existing evidence and the unresolved cause before another dispatch.

`project_control_task_execution` accepts the observed `taskId`, `executionId`, an `action` (`cancel` or `retry-result-delivery`) and a concise `reason` in the tool call. It shares the Project Tasks view's edit authorization, project/owner checks and runtime control boundary. Cancellation targets only that execution and its owned process family. A pending or unknown result must not be described as stopped or replayed; only confirmed control evidence establishes termination. Retrying result delivery reopens eligible blocked/failed notifications to the pinned recipient. It does not replay consumed results, clear stop barriers, relaunch work or recollect report files (`project_recover_task_delivery` handles file recollection). `retry-requested` acknowledges the request, not successful delivery; read `project_get_task` to inspect current execution and delivery evidence. Neither action changes business acceptance or deletes the workspace.

An executor may attach a typed `progress.attention` episode to a nonterminal observation. Durable Runtime delivery then wakes the originating Assistant or Project Agent after its model turn ends, including while it is settling attached work. The Agent reads current evidence and chooses whether to wait, investigate, seek assistance or cancel; no diagnostic text or retry count forces cancellation. An episode is consumed once, independently of the final result. Recovered, stopped, paused, revoked or superseded work cannot silently reopen a caller. Ordinary progress remains observation-only. Group Assistants use the same inbox and existing group message queue. An attention event starts a new turn only after its member’s current model turn ends; it cannot become a steer into unrelated work. The continuation retains the originating human, member, Project and logical task. Final results have their own claim and receipt, including when a group member directly delegates an external CLI.
