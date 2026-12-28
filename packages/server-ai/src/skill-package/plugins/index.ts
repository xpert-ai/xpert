import { SkillsMiddleware } from './skills-middleware'
import { SkillCreatorMiddleware } from './skill-creator-middleware'
import { WorkspaceSkillsManagementMiddleware } from './workspace-skills-management'

export const Strategies = [SkillsMiddleware, SkillCreatorMiddleware, WorkspaceSkillsManagementMiddleware]
