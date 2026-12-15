import { builtinIcon } from '../../../shared/icons/builtin-icons'
export const ScheduleTrigger = 'schedule'

export type TScheduleTriggerConfig = {
    enabled: boolean
    cron: string
    task: string
}

export const icon = builtinIcon('schedule')
