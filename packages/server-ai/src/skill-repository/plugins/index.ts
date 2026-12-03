import { ClawHubSkillSourceProvider } from './clawhub'
import { GitHubSkillSourceProvider } from './github/index'
import { GiteaSkillSourceProvider } from './gitea/strategy'
import { ZipSkillSourceProvider } from './zip'
import { WorkspacePublicSkillSourceProvider } from './workspace-public'

export const SkillSourceProviders = [
    ClawHubSkillSourceProvider,
    GitHubSkillSourceProvider,
    GiteaSkillSourceProvider,
    ZipSkillSourceProvider,
    WorkspacePublicSkillSourceProvider
]
