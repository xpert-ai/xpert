import { PROJECT_CONFIGURATION_VIEW } from '@xpert-ai/contracts'
import { FILES_VIEW_KEY, FILES_VIEW_SLOT } from '../../workspace-files-view/model'

export const TASKS_VIEW_PROVIDER = 'platform.project-tasks'
export const timeline = { slot: 'task.management', viewKey: `${TASKS_VIEW_PROVIDER}__timeline` } as const
export const files = { slot: FILES_VIEW_SLOT, viewKey: FILES_VIEW_KEY } as const
export const configuration = { slot: 'project.configuration', viewKey: PROJECT_CONFIGURATION_VIEW } as const
