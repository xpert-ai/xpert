import type { Type } from '@nestjs/common'
import { MODULE_METADATA } from '@nestjs/common/constants'
import { CopilotModelModule } from '../../../copilot-model/copilot-model.module'
import { XpertAgentModule } from '../../../xpert-agent/xpert-agent.module'
import { XpertAgentExecutionModule } from '../../../xpert-agent-execution/agent-execution.module'
import { AgentInvocationModule } from '../../../agent-invocation/agent-invocation.module'
import { AgentInvocationFactoryService } from '../../../agent-invocation/invocation-factory.service'
import { ModelRuntimeModule } from '../../runtime/model-runtime.module'
import { ModelRuntimeService } from '../../runtime/model-runtime.service'
import { RuntimeModule } from '../../runtime/runtime.module'
import { RuntimeService } from '../../runtime/runtime.service'
import { WorkspaceFilesRuntimeModule } from '../../runtime/workspace-files-runtime.module'
import { WorkspaceFilesRuntimeCapabilityService } from '../../runtime/workspace-files-runtime-capability.service'
import { FileRuntimeModule } from '../../../file-understanding/runtime/file-runtime.module'
import { FileRuntimeService } from '../../../file-understanding/runtime/file-runtime.service'
import { FileUnderstandingModule } from '../../../file-understanding/file-understanding.module'
import { SandboxModule } from '../../../sandbox/sandbox.module'
import { XpertModule } from '../../../xpert/xpert.module'
import { ActorTokenRuntimeModule, ActorTokenRuntimeService } from '@xpert-ai/server-core'
import { ConnectorModule } from '../../../connector/connector.module'
import { ConnectorService } from '../../../connector/connector.service'
import { KnowledgeDocumentModule } from '../../../knowledge-document/document.module'
import { KnowledgeDocumentVisualAssetsRuntimeService } from '../../../knowledge-document/visual-assets-runtime.service'

function importsOf(moduleType: Type<unknown>) {
    return getModuleMetadata(moduleType, MODULE_METADATA.IMPORTS).map((entry) =>
        entry && typeof entry === 'object' && 'forwardRef' in entry && typeof entry.forwardRef === 'function'
            ? entry.forwardRef()
            : entry
    )
}

describe('Runtime provider boundary', () => {
    it('keeps model-only consumers independent of scoped runtime composition', () => {
        for (const consumer of [CopilotModelModule, XpertAgentExecutionModule, KnowledgeDocumentModule]) {
            expect(importsOf(consumer)).toContain(ModelRuntimeModule)
            expect(importsOf(consumer)).not.toContain(RuntimeModule)
            expect(getModuleMetadata(consumer, MODULE_METADATA.PROVIDERS)).not.toContain(ModelRuntimeService)
        }
        expect(importsOf(XpertAgentModule)).toContain(RuntimeModule)
        expect(getModuleMetadata(XpertAgentModule, MODULE_METADATA.PROVIDERS)).not.toContain(RuntimeService)
    })

    it('gives file capabilities one independent provider owner and imports it at each consumer', () => {
        expect(getModuleMetadata(WorkspaceFilesRuntimeModule, MODULE_METADATA.PROVIDERS)).toContain(
            WorkspaceFilesRuntimeCapabilityService
        )
        expect(getModuleMetadata(FileRuntimeModule, MODULE_METADATA.PROVIDERS)).toContain(FileRuntimeService)
        for (const consumer of [RuntimeModule, SandboxModule, XpertModule]) {
            expect(getModuleMetadata(consumer, MODULE_METADATA.IMPORTS)).toContain(WorkspaceFilesRuntimeModule)
            expect(getModuleMetadata(consumer, MODULE_METADATA.PROVIDERS)).not.toContain(
                WorkspaceFilesRuntimeCapabilityService
            )
        }
        for (const consumer of [RuntimeModule, FileUnderstandingModule]) {
            expect(getModuleMetadata(consumer, MODULE_METADATA.IMPORTS)).toContain(FileRuntimeModule)
            expect(getModuleMetadata(consumer, MODULE_METADATA.PROVIDERS)).not.toContain(FileRuntimeService)
        }
        expect(getModuleMetadata(SandboxModule, MODULE_METADATA.IMPORTS)).not.toContain(RuntimeModule)
    })

    it('owns scoped factories in domain modules instead of recreating them in the Agent module', () => {
        const domains = [
            [ModelRuntimeModule, ModelRuntimeService],
            [AgentInvocationModule, AgentInvocationFactoryService],
            [ActorTokenRuntimeModule, ActorTokenRuntimeService],
            [ConnectorModule, ConnectorService],
            [KnowledgeDocumentModule, KnowledgeDocumentVisualAssetsRuntimeService]
        ] as const
        for (const [moduleType, provider] of domains) {
            expect(importsOf(RuntimeModule)).toContain(moduleType)
            expect(getModuleMetadata(moduleType, MODULE_METADATA.EXPORTS)).toContain(provider)
            expect(getModuleMetadata(moduleType, MODULE_METADATA.PROVIDERS)).toContain(provider)
            expect(getModuleMetadata(RuntimeModule, MODULE_METADATA.PROVIDERS)).not.toContain(provider)
        }
    })
})

function getModuleMetadata(moduleType: Type<unknown>, key: string): unknown[] {
    const metadata: unknown = Reflect.getMetadata(key, moduleType)
    return Array.isArray(metadata) ? metadata : []
}
