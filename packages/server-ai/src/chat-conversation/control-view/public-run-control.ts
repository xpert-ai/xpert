import { stopRecoveryAction } from '../thread-run-owner'
import type { TChatThreadRunControl } from '@xpert-ai/contracts'

export type PublicRunControl = Pick<TChatThreadRunControl, 'executionId' | 'state' | 'pauseId'> & {
    recovery?: 'recover' | 'force'
}

/** Keep old SDK control handles, never serialize checkpoints, input nodes or pending business results. */
export function publicRunControl(
    control?: TChatThreadRunControl | null,
    thread?: Parameters<typeof stopRecoveryAction>[0],
    revoked = false
): PublicRunControl | null {
    const recovery = thread && stopRecoveryAction(thread, revoked)
    return control
        ? {
              executionId: control.executionId,
              state: control.state,
              ...(recovery ? { recovery } : {}),
              ...(control.pauseId ? { pauseId: control.pauseId } : {})
          }
        : null
}
