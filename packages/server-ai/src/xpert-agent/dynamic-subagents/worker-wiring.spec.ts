jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { Test } from '@nestjs/testing'
import { MODULE_METADATA } from '@nestjs/common/constants'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import { TaskControlModule, TaskControlStore } from '@xpert-ai/server-core'
import { XpertAgentModule } from '../xpert-agent.module'
import { AgentInvocationModule } from '../../agent-invocation/agent-invocation.module'
import { RuntimeMessageAccessService } from '../../handoff/runtime-messaging/runtime-message-access.service'
import { AgentInvocationRuntime } from '../../agent-invocation/invocation-runtime'
import { NativeAgentInvocationReader } from '../../agent-invocation/native-invocation-reader'
import { AgentInvocationStore } from '../../agent-invocation/invocation-store'
import { InvocationActivityService } from '../../agent-invocation/activity/activity.service'
import { ExecutionControlStore } from '../../execution-control/execution-control.store'
import { ExecutionCancelService } from '../../execution-control/execution-cancel.service'
import { EnvironmentService } from '../../environment/environment.service'
import { XpertWorkAreaResolver } from '../../shared/volume/work-area'
import { WorkerRunner } from './worker-runner'
import { WorkerAdmission } from './worker-admission'
import { DynamicSubagentsMiddleware } from './dynamic-subagents.middleware'
import { BackgroundWorkerStrategy } from './background-strategy'
import { CommandHandlers } from './commands/handlers/index'
import { QueryHandlers } from './queries/handlers/index'

it('registers the worker handlers once and resolves their dependencies through the owning modules', async () => {
    const workerProviders = [
        WorkerRunner,
        WorkerAdmission,
        DynamicSubagentsMiddleware,
        BackgroundWorkerStrategy,
        ...CommandHandlers,
        ...QueryHandlers
    ]
    const registered = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, XpertAgentModule)
    for (const type of workerProviders) expect(registered.filter((token) => token === type)).toHaveLength(1)
    const exported = [
        AgentInvocationStore,
        AgentInvocationRuntime,
        InvocationActivityService,
        RuntimeMessageAccessService,
        NativeAgentInvocationReader
    ]
    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, AgentInvocationModule)).toEqual(
        expect.arrayContaining(exported)
    )
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, XpertAgentModule)).toEqual(
        expect.arrayContaining([AgentInvocationModule, TaskControlModule])
    )
    const dependencies = [
        ...exported,
        TaskControlStore,
        CommandBus,
        QueryBus,
        DataSource,
        EnvironmentService,
        ExecutionControlStore,
        ExecutionCancelService,
        XpertWorkAreaResolver
    ]
    const module = await Test.createTestingModule({
        providers: [...workerProviders, ...dependencies.map((provide) => ({ provide, useValue: {} }))]
    }).compile()
    for (const type of workerProviders) expect(module.get(type)).toBeInstanceOf(type)
    await module.close()
})
