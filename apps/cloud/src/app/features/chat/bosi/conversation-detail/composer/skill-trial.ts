import type { RuntimeCapabilitiesSelection } from '@xpert-ai/chatkit-types'
import type { BosiSkillTrialIntent } from '../../bosi-skill-trial-intent.service'

export function toSkillTrialRuntimeCapabilities(intent: BosiSkillTrialIntent): RuntimeCapabilitiesSelection {
  return {
    mode: 'allowlist',
    skills: {
      workspaceId: intent.workspaceId,
      ids: [intent.skillPackageId]
    },
    plugins: {
      nodeKeys: []
    },
    subAgents: {
      nodeKeys: []
    }
  }
}

export function readNonEmptyString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}
