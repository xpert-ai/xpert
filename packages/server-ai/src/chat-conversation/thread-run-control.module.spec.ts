import { ModulesContainer } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { ServerAIModule } from '@xpert-ai/server-ai'
import { InstanceRegistryService, ManagedConnectionModule } from '@xpert-ai/server-core'
import { AgentInvocationModule } from '../agent-invocation/agent-invocation.module'
import { ChatConversationModule } from './conversation.module'
import { ThreadRunControlModule } from './thread-run-control.module'
import { ThreadRunControlService } from './thread-run-control.service'

it('shares one Thread controller across conversation and background entry points', async () => {
    // Resolve the actual Nest module graph without connecting to external services.
    const required = new Set<unknown>([ThreadRunControlService, InstanceRegistryService])
    const app = await Test.createTestingModule({ imports: [ManagedConnectionModule, ServerAIModule] })
        .useMocker((token) => (required.has(token) ? undefined : {}))
        .compile({ preview: true })
    const modules = [...app.get(ModulesContainer).values()]
    const owners = modules.filter((item) => item.providers.has(ThreadRunControlService))
    expect(owners).toHaveLength(1)
    const [owner] = owners
    expect(owner.metatype).toBe(ThreadRunControlModule)
    expect(owner.exports.has(ThreadRunControlService)).toBe(true)
    for (const entry of [ChatConversationModule, AgentInvocationModule]) {
        const consumer = modules.find((item) => item.metatype === entry)
        expect(consumer?.imports.has(owner)).toBe(true)
    }
    const conversation = modules.find((item) => item.metatype === ChatConversationModule)
    expect(conversation?.exports.has(ThreadRunControlModule)).toBe(true)
})
