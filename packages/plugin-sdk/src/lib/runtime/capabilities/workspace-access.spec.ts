import { DefaultRuntimeCapabilityRegistry } from '../../core/runtime-capability'
import { WorkspaceAccessRuntimeCapability } from './workspace-access'
import { WorkspaceFilesRuntimeCapability } from './workspace-files'

it('resolves workspace access and existing file APIs by stable IDs across SDK copies', () => {
  const registry = new DefaultRuntimeCapabilityRegistry()
  for (const [id, key] of [
    ['platform.workspace.access', WorkspaceAccessRuntimeCapability],
    ['platform.workspace.files', WorkspaceFilesRuntimeCapability]
  ] as const) {
    const implementation = { id }
    registry.register(id, implementation)
    expect(key.id).toBe(id)
    expect(registry.require({ id: key.id })).toBe(implementation)
  }
})
