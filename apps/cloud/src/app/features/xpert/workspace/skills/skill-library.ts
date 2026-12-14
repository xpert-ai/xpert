import type { ISkillPackage } from '../../../../@core'
import { splitMarkdownFrontmatter } from '../../../../@shared/files/preview/markdown-frontmatter'

export const installMethods = [
  {
    id: 'github',
    icon: 'ri-github-fill',
    titleKey: 'XP.Skill.AddSkillFromGithubTitle',
    hintKey: 'XP.Skill.GithubInstallHint'
  },
  {
    id: 'local',
    icon: 'huge-file-zip',
    titleKey: 'XP.Skill.UploadSkills',
    hintKey: 'XP.Skill.UploadSkillsHint'
  },
  {
    id: 'repository',
    icon: 'huge-layers',
    titleKey: 'XP.Skill.RegisterFromRepository',
    hintKey: 'XP.Skill.RegisterFromRepositoryHint'
  }
] as const

export type InstallMethod = (typeof installMethods)[number]['id']
export type SkillSource = InstallMethod | 'embedded'

export function skillSource(skill: ISkillPackage): SkillSource {
  if (skill.skillIndexId || skill.skillIndex) return 'repository'
  const provider = skill.metadata?.provenance?.['sourceProvider']
  if (provider === 'github') return 'github'
  return provider || skill.sharedSkillId ? 'embedded' : 'local'
}

export function readmeBody(content?: string) {
  return splitMarkdownFrontmatter(content ?? '').body.trim()
}

export function skillInitials(name: string) {
  const parts = name.trim().split(/[\s_./-]+/u)
  return (parts.length > 1 ? parts[0].slice(0, 1) + parts[1].slice(0, 1) : parts[0].slice(0, 2)).toUpperCase()
}

const tones = ['--color-text-accent', '--chart-2', '--chart-1', '--chart-3', '--chart-5'] as const
export function skillTone(key: string) {
  let hash = 0
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return `color-mix(in oklab, var(${tones[hash % tones.length]}) 84%, var(--foreground))`
}
