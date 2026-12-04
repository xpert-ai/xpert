import { SKILL_ENGINEERING_MIDDLEWARE_NAME, SKILL_FEEDBACK_MIDDLEWARE_NAME } from '@xpert-ai/contracts'
import { skillEngineeringIcon } from './icon'
export const NAMESPACE = 'skill_engineering'
export const PROVIDER = SKILL_ENGINEERING_MIDDLEWARE_NAME
export const FEEDBACK_PROVIDER = SKILL_FEEDBACK_MIDDLEWARE_NAME
export const FEATURE = 'skill_engineering.coordinate'
export const FEEDBACK_FEATURE = 'skill_engineering.feedback'
export const VIEW_KEY = 'workbench'
export const PLUGIN_NAME = '@xpert-ai/plugin-skill-engineering'
export const ICON = skillEngineeringIcon
export const label = (en_US: string, zh_Hans: string) => ({ en_US, zh_Hans })
