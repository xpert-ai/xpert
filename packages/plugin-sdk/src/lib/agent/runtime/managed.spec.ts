import { agentRuntimeDeploymentSpecSchema } from './managed'

describe('managed sandbox deployment boundary', () => {
  const sandbox = {
    type: 'sandbox',
    command: 'example-worker',
    args: ['--input', 'task.md'],
    environment: { LANG: 'C.UTF-8' },
    timeoutMs: 60000
  }

  it('preserves the sandbox discriminator and bounded launch settings', () => {
    expect(agentRuntimeDeploymentSpecSchema.parse(sandbox)).toEqual(sandbox)
    for (const timeoutMs of [1000, 3600000]) {
      expect(agentRuntimeDeploymentSpecSchema.parse({ ...sandbox, timeoutMs }).timeoutMs).toBe(timeoutMs)
    }
  })

  it.each([
    { command: '' },
    { command: 'worker\0other' },
    { args: ['--input\0other'] },
    { environment: { LANG: 1 } },
    { timeoutMs: 999 },
    { timeoutMs: 3600001 },
    { timeoutMs: 1000.5 },
    { volumeRoot: '/host/private' },
    { workspaceRoot: '/host/private' },
    { tenantId: 'caller-selected' },
    { mounts: [] },
    { type: 'unknown-environment' }
  ])('rejects invalid launch data and undeclared authority: %j', (patch) => {
    expect(agentRuntimeDeploymentSpecSchema.safeParse({ ...sandbox, ...patch }).success).toBe(false)
  })

  it.each([
    { ...sandbox, type: 'process' },
    { type: 'sdk', environment: {}, timeoutMs: 60000 },
    { type: 'service', serverUrl: 'https://runtime.example.invalid', timeoutMs: 60000 }
  ])('keeps existing deployment contracts valid: $type', (deployment) => {
    expect(agentRuntimeDeploymentSpecSchema.parse(deployment)).toEqual(deployment)
  })
})
