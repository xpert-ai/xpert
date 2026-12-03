import type { TXpertProjectSkills } from '@xpert-ai/contracts'
import type { ProjectSkillManifestEntry } from '../../shared/volume/project-skill-manifest'

export function projectSkillSummary(entry: ProjectSkillManifestEntry): TXpertProjectSkills['items'][number] {
    return {
        id: entry.id,
        name: entry.name,
        path: `skills/${entry.id}/SKILL.md`,
        enabled: entry.enabled,
        source: entry.source,
        ...(entry.skillIndexId ? { skillIndexId: entry.skillIndexId } : {}),
        ...(entry.description ? { description: entry.description } : {}),
        ...(entry.version ? { version: entry.version } : {}),
        ...(entry.managedVersion ? { managedVersion: entry.managedVersion } : {})
    }
}
