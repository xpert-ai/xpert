import { ForbiddenException, Injectable, Logger } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import type { IXpertAgentExecution } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { RunCreateStreamCommand } from '../../ai/commands/run-create-stream.command'
import { AssertChatConversationAccessQuery, CancelConversationCommand } from '../../chat-conversation'
import { CancelExternalAssistantCommand } from '../../chat-conversation/commands/cancel-external-assistant.command'
import { ReadThreadControlViewQuery } from '../../chat-conversation/control-view/read-thread-control-view.query'
import { ThreadRunControlService } from '../../chat-conversation/thread-run-control.service'
import { XpertAgentExecutionOneQuery } from '../../xpert-agent-execution'

export const commandSchema = z
    .object({
        thread: z.string().min(1).max(100),
        run: z.string().uuid(),
        revision: z.string().regex(/^[1-9][0-9]*$/),
        action: z.enum(['pause', 'resume', 'cancel'])
    })
    .strict()
const denied = () => new ForbiddenException(t('server-ai:ActivityCenter.Denied'))

@Injectable()
export class ActivityThreadActions {
    private readonly logger = new Logger(ActivityThreadActions.name)
    constructor(
        private readonly queries: QueryBus,
        private readonly commands: CommandBus,
        private readonly controls: ThreadRunControlService
    ) {}
    async read(threadId: string, runId: string) {
        await this.queries.execute(new AssertChatConversationAccessQuery({ threadId }, 'contribute'))
        const { controlView: view } = await this.queries.execute(new ReadThreadControlViewQuery(threadId))
        if (view.threadId !== threadId || view.runId !== runId) throw denied()
        return {
            revision: view.revision,
            pause: view.actions.canPause,
            resume: view.actions.canResume && !!view.pauseId,
            cancel: view.actions.canTerminate
        }
    }
    async submit(input: z.output<typeof commandSchema>) {
        const { thread: threadId, run: runId, action } = input
        const latest = await this.read(threadId, runId)
        if (latest.revision !== input.revision || !latest[action]) throw denied()
        const execution = await this.queries.execute<XpertAgentExecutionOneQuery, IXpertAgentExecution>(
            new XpertAgentExecutionOneQuery(runId)
        )
        if (execution.threadId !== threadId) throw denied()
        if (action === 'pause') await this.controls.requestPause(threadId, runId)
        else if (action === 'cancel') {
            if (execution.metadata?.invocationKind === 'external_assistant')
                await this.commands.execute(new CancelExternalAssistantCommand(execution))
            else await this.commands.execute(new CancelConversationCommand({ threadId, executionId: runId }))
        } else {
            const { controlView: view } = await this.queries.execute(new ReadThreadControlViewQuery(threadId))
            if (view.runId !== runId || view.revision !== input.revision || !view.actions.canResume || !view.pauseId)
                throw denied()
            const { stream } = await this.commands.execute(
                new RunCreateStreamCommand(
                    threadId,
                    {
                        assistant_id: execution.xpertId,
                        stream_mode: ['values'],
                        stream_subgraphs: true,
                        on_disconnect: 'continue',
                        multitask_strategy: 'reject',
                        if_not_exists: 'reject',
                        input: { action: 'resume', target: { executionId: runId }, decision: { type: 'confirm' } }
                    },
                    { executionId: runId, pauseId: view.pauseId }
                )
            )
            stream.subscribe({ error: () => this.logger.warn('Resumed activity stream ended with an error') })
        }
        return { success: true, data: { submitted: true } }
    }
}
