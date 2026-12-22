import { STATE_VARIABLE_HUMAN } from '@xpert-ai/contracts'

export const PLAN_MODE_HUMAN_INPUT_KEY = 'planMode'

function isRecord(value: unknown): value is Record<string, any> {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function getPlanModeHumanInput(value: unknown): Record<string, any> | null {
    if (!isRecord(value)) {
        return null
    }

    const human = value[STATE_VARIABLE_HUMAN]
    return isRecord(human) ? human : null
}

export function isPlanModeEnabledFromState(value: unknown): boolean {
    return getPlanModeHumanInput(value)?.[PLAN_MODE_HUMAN_INPUT_KEY] === true
}

export function hasExplicitPlanModeFlag(value: unknown): boolean {
    const human = getPlanModeHumanInput(value)
    return !!human && Object.prototype.hasOwnProperty.call(human, PLAN_MODE_HUMAN_INPUT_KEY)
}
