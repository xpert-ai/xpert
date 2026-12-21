const id = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value)
const uuid = (value) =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const focusKeys = ['pipelineInstanceId', 'pipelineRoundId', 'pipelineNodeId']

export function parseProjectNavigation(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    value.target !== 'project.pipelines' ||
    !id(value.projectId)
  )
    return null
  if (
    Object.keys(value).some(
      (key) => !['target', 'projectId', 'organizationId', 'preserveView', ...focusKeys].includes(key)
    )
  )
    return null
  if (value.organizationId != null && !id(value.organizationId)) return null
  // A dashboard run can follow the current round. A node always names a specific round.
  const focus = focusKeys.filter((key) => value[key] !== undefined)
  if (focus.some((key) => !uuid(value[key]))) return null
  if (focus.length && !value.pipelineInstanceId) return null
  if (value.pipelineNodeId && !value.pipelineRoundId) return null
  return {
    target: 'project.pipelines',
    projectId: value.projectId,
    ...(value.organizationId !== undefined ? { organizationId: value.organizationId } : {}),
    ...Object.fromEntries(focus.map((key) => [key, value[key]]))
  }
}
