import { Injectable } from '@nestjs/common'
import {
    AgentRuntimeStrategy,
    createRuntimeCapability,
    type AgentInvocation,
    type IAgentRuntimeStrategy,
    type AgentRuntimeStart,
    type AgentRuntimeContext,
    type AgentRuntimeObservation
} from '@xpert-ai/plugin-sdk'
import { invocationError } from '../../agent-invocation/invocation-runtime'

export const BACKGROUND_PROVIDER = 'xpert-background-worker'
export const admitWorker = createRuntimeCapability<{ accept(id: string): Promise<AgentRuntimeObservation> }>(
    'xpert.internal.accept_worker'
)

export function isBackgroundWorker(invocation: AgentInvocation) {
    return (
        invocation.request?.target?.provider === BACKGROUND_PROVIDER &&
        invocation.request.target.bindingId === 'spawn_agent' &&
        invocation.request.target.reference === invocation.scope.callerXpertId &&
        !!invocation.request.dispatch
    )
}

@Injectable()
@AgentRuntimeStrategy(BACKGROUND_PROVIDER)
export class BackgroundWorkerStrategy implements IAgentRuntimeStrategy {
    readonly capabilities = { recovery: 'session' as const, background: true, cancellation: false, interactions: false }
    async start(_request: AgentRuntimeStart, ctx: AgentRuntimeContext): Promise<AgentRuntimeObservation> {
        return ctx.capabilities.require(admitWorker).accept(ctx.invocationId)
    }
    async inspect(): Promise<AgentRuntimeObservation> {
        // Only a leased host command can run a worker. Reads use the persisted invocation.
        throw invocationError('Unsupported')
    }
}
