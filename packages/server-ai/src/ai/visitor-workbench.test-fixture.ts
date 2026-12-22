import { AgentViewHostDefinition } from '../view-extension/hosts/agent-view-host.definition'
import { ProjectAssistantRuntimeAuthorizationService } from '../authorization/project-assistant-runtime.service'
import { XpertProjectFeatureGuard } from '../xpert-project/guards/project-feature.guard'
import { PublishedXpertAccessService } from '../xpert/published-access/index'
import { AIPermissionsEnum, XpertTypeEnum } from '@xpert-ai/contracts'
import { AuthorizationService, PublicPluginViews } from '@xpert-ai/server-core'
import type { XpertExtensionViewManifest } from '@xpert-ai/contracts'
import { Test } from '@nestjs/testing'
import { reports } from '../authorization/project-plugin-reads.test-fixture'

export async function createAgentHost(
    authorization: AuthorizationService,
    catalog: PublicPluginViews,
    linked: jest.Mock,
    grant: { tenantId: string; organizationId: string }
) {
    const agentModule = await Test.createTestingModule({
        providers: [
            AgentViewHostDefinition,
            { provide: AuthorizationService, useValue: authorization },
            { provide: PublicPluginViews, useValue: catalog },
            { provide: ProjectAssistantRuntimeAuthorizationService, useValue: { assertAllowed: linked } },
            { provide: XpertProjectFeatureGuard, useValue: { isEnabled: () => true } },
            {
                provide: PublishedXpertAccessService,
                useValue: {
                    getAccessiblePublishedXpert: async () => ({
                        ...grant,
                        id: 'alpha',
                        type: XpertTypeEnum.Agent,
                        features: { reports: { enabled: true } }
                    })
                }
            }
        ]
    })
        .useMocker(() => ({}))
        .compile()
    return agentModule.get(AgentViewHostDefinition)
}
export function publicReportView(manifest: XpertExtensionViewManifest) {
    return {
        ...manifest,
        key: 'reports.summary',
        hostType: 'agent',
        slot: 'agent.workbench',
        permissions: [AIPermissionsEnum.CHAT_VIEW],
        activation: { requiredFeatures: ['reports'] },
        source: { provider: 'reports.views' },
        access: { publicVisitor: 'allow' },
        actions: ['summary', 'report.preview', 'undeclared', 'upload', 'edit'].map((key) => ({
            key,
            label: { en_US: key },
            actionType: 'invoke',
            requiredHostAccess: key === 'edit' ? 'write' : 'read',
            transport: key === 'upload' ? 'file' : 'json',
            access: key !== 'undeclared' ? { publicVisitor: 'allow', resource: reports.actions.get(key) } : undefined
        }))
    }
}
