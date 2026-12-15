import { Test, type TestingModule } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { QueryBus } from '@nestjs/cqrs'
import {
    XpertTypeEnum,
    WorkflowNodeTypeEnum,
    type IWFNMiddleware,
    type TXpertGraph,
    type TXpertTeamNode
} from '@xpert-ai/contracts'
import { AgentMiddlewareRuntimeService } from '../shared/agent/middleware-runtime/middleware-runtime.service'
import { RuntimeCapabilityModule } from '../shared/runtime/runtime-capability.module'
import { getConnectorMiddlewareScope } from '../shared/agent/connector-runtime'
import {
    ConnectorInvocationRuntimeCapability,
    RequestContext,
    ActorTokenRuntimeFactoryCapability,
    KnowledgeDocumentVisualAssetsRuntimeFactoryCapability,
    XPERT_RUNTIME_CAPABILITIES_TOKEN,
    type AgentMiddlewareRuntimeScope,
    type ConnectorBackgroundAssistantContext,
    type RuntimeCapabilityRegistry,
    type ConnectorOperationExecutionContext,
    type ConnectorOperationProvider,
    type ConnectorStrategyRuntime
} from '@xpert-ai/plugin-sdk'
import { XpertWorkspaceAccessService } from '../xpert-workspace/workspace-access.service'
import { XpertWorkspace } from '../xpert-workspace/workspace.entity'
import { XpertProject } from '../xpert-project/entities/project.entity'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { XpertProjectXpertBindingService } from '../xpert-project/services/project-xpert-binding.service'
import { Xpert } from '../xpert/xpert.entity'
import { PluginApplicationInstallation } from '../plugin-resource/plugin-application-installation.entity'
import { Connector } from './connector.entity'
import { ConnectorProviderService } from './connector-provider.service'
import { ConnectorService } from './connector.service'
import { ConnectorInvocationRootApi, ConnectorInvocationRuntimeService } from './connector-invocation.service'

export const TENANT_ID = 'tenant-1'
export const ORG_ID = 'org-1'
export const USER_ID = '10000000-0000-4000-8000-000000000001'
export const PROJECT_ID = 'project-1'
export const OTHER_PROJECT_ID = 'project-2'
export const WORKSPACE_ID = 'workspace-1'
export const APP_WORKSPACE_ID = 'app-workspace-1'
export const XPERT_ID = '20000000-0000-4000-8000-000000000001'
const INSTALLATION_ID = 'installation-1'

const modules: TestingModule[] = []
export const read = { provider: 'mail', operation: 'listFolders' }
export const send = { provider: 'mail', operation: 'sendEmail', input: { to: 'candidate@example.com' } }
export const principal: ConnectorBackgroundAssistantContext = {
    tenantId: TENANT_ID,
    organizationId: ORG_ID,
    projectId: PROJECT_ID,
    xpertId: XPERT_ID,
    jobSource: 'mail-intake-poller'
}

export function mailNode(options: IWFNMiddleware['options'] = {}): TXpertTeamNode {
    const entity: IWFNMiddleware = {
        id: 'mail',
        key: 'mail',
        type: WorkflowNodeTypeEnum.MIDDLEWARE,
        provider: 'ConnectorMiddleware',
        options: { provider: 'mail', ...options }
    }
    return { key: entity.key, type: 'workflow', entity, position: { x: 0, y: 0 } }
}

export function graph(nodes: TXpertTeamNode[]): TXpertGraph {
    return {
        nodes,
        connections: nodes.map(({ key }) => ({ key: `main/${key}`, type: 'workflow', from: 'main', to: key }))
    }
}

export function interactive(nodes = [mailNode()]): AgentMiddlewareRuntimeScope {
    return {
        tenantId: TENANT_ID,
        organizationId: ORG_ID,
        userId: USER_ID,
        xpertId: XPERT_ID,
        projectId: PROJECT_ID,
        ...getConnectorMiddlewareScope(nodes, [])
    }
}

export function projectBinding() {
    return makeBinding({ id: 'project-mail', scopeType: 'project', projectId: PROJECT_ID, workspaceId: null })
}

export function makeBinding(overrides: Partial<Connector>): Connector {
    return Object.assign(new Connector(), {
        id: 'binding-1',
        tenantId: TENANT_ID,
        organizationId: ORG_ID,
        scopeType: 'workspace',
        workspaceId: APP_WORKSPACE_ID,
        projectId: null,
        provider: 'mail',
        authorizationMode: 'shared',
        authMethodId: 'imap_smtp',
        status: 'active',
        credentialCiphertext: 'encrypted-secret',
        ...overrides
    })
}

export function createMailStrategy() {
    const receivedContexts: ConnectorOperationExecutionContext[] = []
    const operations: ConnectorOperationProvider = {
        list: () => [
            { name: 'fetchIncrementalMessages', effect: 'read', description: 'Fetch new messages' },
            { name: 'downloadAttachmentBuffer', effect: 'read', description: 'Download email attachment' },
            { name: 'listFolders', effect: 'read' },
            { name: 'markRead', effect: 'write' },
            { name: 'sendEmail', effect: 'external_send', description: 'Send outgoing email' }
        ],
        invoke: jest.fn(async (operation, input, context) => {
            receivedContexts.push(context)
            if (operation === 'fetchIncrementalMessages') {
                return {
                    messages: [{ uid: 101, subject: 'Candidate Resume', from: 'alice@example.com' }],
                    nextCursor: '101'
                }
            }
            if (operation === 'downloadAttachmentBuffer') {
                return {
                    filename: 'resume.pdf',
                    mimeType: 'application/pdf',
                    contentBase64: Buffer.from('pdf-bytes').toString('base64'),
                    uid: input.uid
                }
            }
            if (operation === 'listFolders') return ['INBOX']
            if (operation === 'markRead') return { applied: true }
            if (operation === 'sendEmail') {
                return { messageId: '<msg-1@acme.com>', to: input.to }
            }
            throw new Error(`Unexpected operation ${operation}`)
        })
    }
    const strategy: ConnectorStrategyRuntime = {
        definition: {
            provider: 'mail',
            label: { en_US: 'Mail', zh_Hans: '邮箱' },
            authMethods: [{ id: 'imap_smtp', type: 'api_key', label: 'IMAP/SMTP', credentials: { fields: [] } }]
        },
        operations
    }
    return { strategy, operations, receivedContexts }
}

export async function createHarness(options?: {
    bindings?: Connector[]
    projects?: XpertProject[]
    workspaces?: XpertWorkspace[]
    xperts?: Xpert[]
    installations?: PluginApplicationInstallation[]
    strategy?: ConnectorStrategyRuntime
}) {
    const bindings = options?.bindings ?? []
    const projects = options?.projects ?? [
        Object.assign(new XpertProject(), {
            id: PROJECT_ID,
            tenantId: TENANT_ID,
            organizationId: ORG_ID,
            status: 'active',
            applicationInstallationId: INSTALLATION_ID,
            xperts: [Object.assign(new Xpert(), { id: XPERT_ID, workspaceId: APP_WORKSPACE_ID })]
        })
    ]
    const workspaces = options?.workspaces ?? [
        Object.assign(new XpertWorkspace(), {
            id: APP_WORKSPACE_ID,
            tenantId: TENANT_ID,
            organizationId: ORG_ID,
            status: 'active'
        }),
        Object.assign(new XpertWorkspace(), {
            id: WORKSPACE_ID,
            tenantId: TENANT_ID,
            organizationId: ORG_ID,
            status: 'active'
        })
    ]
    const xperts = options?.xperts ?? [
        Object.assign(new Xpert(), {
            id: XPERT_ID,
            tenantId: TENANT_ID,
            organizationId: ORG_ID,
            workspaceId: WORKSPACE_ID,
            type: XpertTypeEnum.Agent,
            latest: true,
            agent: { key: 'main' },
            graph: graph([mailNode()])
        })
    ]
    const installations = options?.installations ?? [
        Object.assign(new PluginApplicationInstallation(), {
            id: INSTALLATION_ID,
            tenantId: TENANT_ID,
            organizationId: ORG_ID,
            workspaceId: APP_WORKSPACE_ID,
            xpertId: XPERT_ID,
            status: 'ready',
            resourceRefs: Object.fromEntries(
                bindings
                    .filter((binding) => binding.workspaceId === APP_WORKSPACE_ID)
                    .map((binding) => [`connector:${binding.provider}`, binding.id])
            )
        })
    ]
    const mail = createMailStrategy()
    const strategy = options?.strategy ?? mail.strategy
    const audits: Array<Record<string, unknown>> = []

    const matches = (candidate: Connector, where: Partial<Connector>) =>
        Object.entries(where).every(([key, value]) => candidate[key as keyof Connector] === value)
    const connectorRepository = {
        update: jest.fn(async (criteria: Partial<Connector>, patch: Partial<Connector>) => {
            const binding = bindings.find((row) => matches(row, criteria))
            if (!binding) return { affected: 0 }
            Object.assign(binding, patch)
            return { affected: 1 }
        }),
        findOne: jest.fn(
            async ({ where }: { where: Partial<Connector> }) =>
                bindings.find((candidate) => matches(candidate, where)) ?? null
        ),
        find: jest.fn(async ({ where }: { where: Partial<Connector>[] }) =>
            bindings.filter((candidate) => where.some((scope) => matches(candidate, scope)))
        )
    }
    const projectRepository = {
        findOne: jest.fn(async ({ where }: { where: { id?: string; tenantId?: string } }) => {
            return projects.find((item) => item.id === where.id && item.tenantId === where.tenantId) ?? null
        })
    }
    const workspaceRepository = {
        findOne: jest.fn(async ({ where }: { where: { id?: string; tenantId?: string } }) => {
            return workspaces.find((item) => item.id === where.id && item.tenantId === where.tenantId) ?? null
        })
    }
    const installationRepository = {
        findOne: jest.fn(async ({ where }: { where: { id?: string; tenantId?: string } }) => {
            return installations.find((item) => item.id === where.id && item.tenantId === where.tenantId) ?? null
        })
    }

    const connectors = {
        resolveSharedConnectorCredential: jest.fn(async (binding: Connector) => ({
            connectorId: binding.id,
            bindingId: binding.id,
            scope:
                binding.scopeType === 'project'
                    ? { type: 'project' as const, projectId: binding.projectId }
                    : { type: 'workspace' as const, workspaceId: binding.workspaceId },
            authorizationMode: 'shared' as const,
            provider: binding.provider,
            authMethodId: binding.authMethodId ?? 'imap_smtp',
            credentials: {
                imapHost: 'imap.acme.com',
                imapPass: 'SUPER_SECRET_PASSWORD_123',
                smtpPass: 'SUPER_SECRET_SMTP_456'
            }
        })),
        recordSharedInvocationAudit: jest.fn(async (entry: Record<string, unknown>) => {
            audits.push(entry)
        })
    }

    const connectorProviders = {
        getRuntime: jest.fn(async () => strategy)
    }

    const workspaceAccessService = {
        assertCanRead: jest.fn(async () => ({ workspace: workspaces[0] })),
        assertCanRun: jest.fn(async () => ({ workspace: workspaces[0] })),
        assertCanWrite: jest.fn(async () => ({ workspace: workspaces[0] }))
    }

    const projectAccessService = {
        assertCanRead: jest.fn(async (projectId: string) => ({
            project: projects.find((item) => item.id === projectId) ?? projects[0],
            role: 'member'
        })),
        assertCanEdit: jest.fn(async (projectId: string) => ({
            project: projects.find((item) => item.id === projectId) ?? projects[0],
            role: 'member'
        })),
        assertCanUseXpert: jest.fn(async (projectId: string) => ({
            project: projects.find((item) => item.id === projectId) ?? projects[0],
            role: 'member'
        }))
    }

    const projectXpertBindingService = {
        resolveCurrentById: jest.fn(async (id: string) => xperts.find((item) => item.id === id) ?? null),
        contains: jest.fn((project: XpertProject, xpert: Xpert) =>
            Boolean(project.xperts?.some((linked) => linked.id === xpert.id))
        )
    }

    const queries = {
        execute: jest.fn(async () => xperts[0])
    }

    const module = await Test.createTestingModule({
        imports: [RuntimeCapabilityModule],
        providers: [
            ConnectorInvocationRuntimeService,
            ConnectorInvocationRootApi,
            AgentMiddlewareRuntimeService,
            { provide: getRepositoryToken(Connector), useValue: connectorRepository },
            { provide: getRepositoryToken(XpertProject), useValue: projectRepository },
            { provide: getRepositoryToken(XpertWorkspace), useValue: workspaceRepository },
            { provide: getRepositoryToken(PluginApplicationInstallation), useValue: installationRepository },
            ConnectorService,
            { provide: ConnectorProviderService, useValue: connectorProviders },
            { provide: XpertWorkspaceAccessService, useValue: workspaceAccessService },
            { provide: XpertProjectAccessService, useValue: projectAccessService },
            { provide: XpertProjectXpertBindingService, useValue: projectXpertBindingService },
            { provide: QueryBus, useValue: queries }
        ]
    })
        .useMocker(() => ({ createScopedApi: jest.fn(), forView: jest.fn() }))
        .compile()
    modules.push(module)
    await module.init()
    const registry = module.get<RuntimeCapabilityRegistry>(XPERT_RUNTIME_CAPABILITIES_TOKEN)
    const factory = { createScopedApi: jest.fn(), resolveSelectedRuntimeBindings: jest.fn() }
    registry.register(ActorTokenRuntimeFactoryCapability, factory)
    const legacyFactory = module.get(ConnectorService)
    jest.spyOn(legacyFactory, 'createScopedApi')
    jest.spyOn(legacyFactory, 'resolveSharedConnectorCredential').mockImplementation(
        connectors.resolveSharedConnectorCredential
    )
    jest.spyOn(legacyFactory, 'recordSharedInvocationAudit').mockImplementation(connectors.recordSharedInvocationAudit)
    registry.register(KnowledgeDocumentVisualAssetsRuntimeFactoryCapability, factory)
    const runtime = module.get(AgentMiddlewareRuntimeService)
    const scoped = (scope = interactive()) =>
        runtime.createScopedApi(scope).capabilities.require(ConnectorInvocationRuntimeCapability)

    return {
        root: registry.require(ConnectorInvocationRuntimeCapability),
        scoped,
        runtime,
        xpert: xperts[0],
        project: projects[0],
        workspaces,
        installation: installations[0],
        legacyFactory,
        connectorRepository,
        connectorProviders,
        mail,
        audits,
        connectors,
        workspaceAccessService,
        projectAccessService,
        projectXpertBindingService,
        queries
    }
}

export function useInvocationHarness() {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(TENANT_ID)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(ORG_ID)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(USER_ID)
    })

    afterEach(async () => {
        jest.restoreAllMocks()
        await Promise.all(modules.splice(0).map((module) => module.close()))
    })
}
