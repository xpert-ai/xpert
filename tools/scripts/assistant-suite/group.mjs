import { LocalPluginCliError } from '../local-plugin-cli.mjs'

const reject = (message) => {
  throw new LocalPluginCliError(message)
}

export function suiteGroupIdentity(installation, title) {
  if (
    installation.schemaVersion !== 'xpert-assistant-suite-release@1' ||
    !installation.readyForTesting ||
    installation.status !== 'completed' ||
    !installation.orchestrator ||
    !Array.isArray(installation.roles) ||
    !installation.roles.length
  )
    reject('Provide a completed suite with an orchestrator and published role Assistants.')
  const team = [installation.orchestrator, ...installation.roles]
  const ids = team.map((role) => role?.id)
  if (
    new Set(ids).size !== team.length ||
    ids.length > 31 ||
    team.some(
      (role) =>
        typeof role?.id !== 'string' ||
        !role.id ||
        installation.entries?.[role.key]?.id !== role.id ||
        installation.entries[role.key].stage !== 'published'
    )
  )
    reject('The suite has duplicate or unpublished members.')
  if (!title || title.length > 200 || title !== title.trim()) reject('A group title of 1–200 characters is required.')
  return { schemaVersion: 'xpert-assistant-group@1', scope: installation.scope, title, ids }
}

function restoreProgress(previous, ids) {
  // Only a legacy ready receipt proves all invitations finished. Never infer progress from a partial room.
  const ready = previous.status === 'ready'
  const confirmed = ready && previous.confirmed === undefined ? ids : previous.confirmed
  if (
    (!ready && previous.status !== 'joining') ||
    !Array.isArray(confirmed) ||
    !confirmed.length ||
    confirmed.length > ids.length ||
    confirmed.some((id, index) => id !== ids[index]) ||
    (ready && confirmed.length !== ids.length) ||
    (previous.pending !== undefined && previous.pending !== ids[confirmed.length])
  )
    reject('Incomplete or inconsistent membership checkpoint. Inspect the group before recovering this receipt.')
  return confirmed
}

/** Create a new group from a published suite. Never adopt an existing room by title or invite humans. */
export async function ensureSuiteGroup({ installation, title, previous, save, request }) {
  const identity = suiteGroupIdentity(installation, title)
  const { ids } = identity
  if (
    previous &&
    (previous.schemaVersion !== identity.schemaVersion ||
      previous.title !== title ||
      JSON.stringify(previous.ids) !== JSON.stringify(ids) ||
      JSON.stringify(previous.scope) !== JSON.stringify(identity.scope))
  )
    reject('This group receipt belongs to a different scope or suite.')
  if (previous && !previous.groupId)
    reject('Creation result unknown. Inspect the group list before recovering this receipt.')
  let state
  if (previous) {
    state = { ...previous, confirmed: restoreProgress(previous, ids) }
  } else {
    await save({ ...identity, status: 'creating' })
    const created = await request('POST', '', { title, assistantId: ids[0] })
    if (!created?.id) reject('Missing group creation receipt.')
    state = { ...identity, groupId: created.id, status: 'joining', confirmed: [ids[0]] }
    await save(state)
  }
  const path = '/' + encodeURIComponent(state.groupId)
  // Read after every write, including a pending invitation recovered after a lost response.
  for (;;) {
    const group = await request('GET', path)
    const members = group.members ?? []
    if (
      group.id !== state.groupId ||
      group.xpertId !== ids[0] ||
      group.title !== title ||
      !group.viewerParticipantId ||
      !members.some((m) => m.active && m.kind === 'user' && m.role === 'owner' && m.id === group.viewerParticipantId) ||
      members.some(
        (m) => m.active && m.kind !== 'assistant' && (m.kind !== 'user' || m.id !== group.viewerParticipantId)
      )
    )
      reject('Group ownership, membership or primary Assistant changed. No more invitations sent.')
    const assistants = members.filter((m) => m.kind === 'assistant')
    const active = assistants.filter((m) => m.active).map((m) => m.subjectId)
    if (state.pending && !active.includes(state.pending))
      reject('Invitation result unknown. Inspect the group before retrying.')
    const confirmed = state.pending ? [...state.confirmed, state.pending] : state.confirmed
    if (
      active.length !== confirmed.length ||
      !confirmed.every((id) => active.includes(id)) ||
      assistants.some((m) => !m.active && ids.includes(m.subjectId))
    )
      reject('Membership changed. No more invitations sent.')

    const pending = ids[confirmed.length]
    const checkpoint = { ...identity, groupId: state.groupId, status: pending ? 'joining' : 'ready', confirmed }
    if (state.pending || !pending) await save(checkpoint)
    if (!pending) return checkpoint
    state = { ...checkpoint, pending }
    await save(state)
    await request('POST', path + '/members', { kind: 'assistant', subjectId: pending })
  }
}
