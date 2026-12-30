import { randomUUID } from 'node:crypto'
import { type INestApplication } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { CqrsModule } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { SecretTokenBindingType, UserType, XpertTypeEnum } from '@xpert-ai/contracts'
import { RequestContextMiddleware } from '@xpert-ai/plugin-sdk'
import { AuthorizationModule, type PolicyScope, UserService } from '@xpert-ai/server-core'
import passport from 'passport'
import { DataSource } from 'typeorm'
import { ApiKeyService } from '../../../../server/src/api-key/api-key.service'
import { RequestContextMiddleware as LegacyContext } from '../../../../server/src/core/context/request-context.middleware'
import { SecretTokenService } from '../../../../server/src/secret-token/secret-token.service'
import { SecretTokenStrategy } from '../../../../server/src/secret-token/secret-token.strategy'
import { EndpointPermissionInterceptor } from '../../../../server/src/shared/guards/endpoint-permission.interceptor'
import { AssistantPolicy } from '../../authorization/assistant.policy'
import { AssistantOperations } from '../../authorization/assistant-operations'
import { ProjectAssistantRuntimeAuthorizationService } from '../../authorization/project-assistant-runtime.service'
import { PublishedXpertAccessService } from '../../xpert/published-access/index'
import { XpertProjectFeatureGuard } from '../../xpert-project/guards/project-feature.guard'
import {
    publicAssistantConversations,
    publicAssistantTranscript
} from '../../xpert-project/services/public-assistant-conversations'
import { ResolveClientSecretPrincipalHandler } from '../queries/handlers/resolve-client-secret-principal.handler'
import { PublicProjectHistoryController } from './public-project-history.controller'
import { PublicProjectHistoryService } from './public-project-history.service'

jest.mock('../../xpert-project/services/public-assistant-conversations', () => ({
    publicAssistantConversations: jest.fn(),
    publicAssistantTranscript: jest.fn()
}))

describe('ChatKit project history HTTP authorization', () => {
    let app: INestApplication, origin: string
    const projectId = randomUUID()
    const conversationId = randomUUID()
    const base = '/projects/' + projectId + '/public-conversations'
    const detail = base + '/' + conversationId + '/messages'
    const scope = { tenantId: 'tenant', organizationId: 'org' }
    const project = {
        ...scope,
        id: projectId,
        name: 'Example',
        ownerId: 'owner',
        isPublic: true,
        status: 'active',
        settings: { publicWorkbenchOnly: true, publicConversationHistory: true }
    }
    const publication = {
        select: jest.fn().mockReturnThis(),
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: jest.fn()
    }
    const tokens = { findBySecret: jest.fn() }
    const linked = jest.fn()
    const enabled = jest.fn()
    const read = (url: string, method = 'GET') =>
        fetch(origin + url, { method, headers: { authorization: 'Bearer cs-x-display' } })
    class Rules {
        async load(input: PolicyScope) {
            return { ...input, rules: [{ action: AssistantOperations.ReadProjectHistory, effect: 'allow' }] }
        }
    }

    beforeAll(async () => {
        const module = await Test.createTestingModule({
            imports: [AuthorizationModule.forRoot([AssistantPolicy], { source: Rules }), CqrsModule.forRoot()],
            controllers: [PublicProjectHistoryController],
            providers: [
                PublicProjectHistoryService,
                SecretTokenStrategy,
                ResolveClientSecretPrincipalHandler,
                { provide: XpertProjectFeatureGuard, useValue: { isEnabled: enabled } },
                { provide: ProjectAssistantRuntimeAuthorizationService, useValue: { assertAllowed: linked } },
                {
                    provide: PublishedXpertAccessService,
                    useValue: {
                        getAccessiblePublishedXpert: async () => ({
                            ...scope,
                            id: 'agent',
                            name: 'Demo',
                            type: XpertTypeEnum.Agent
                        })
                    }
                },
                { provide: SecretTokenService, useValue: tokens },
                { provide: ApiKeyService, useValue: {} },
                {
                    provide: UserService,
                    useValue: {
                        findOneByIdWithinTenant: async () => ({
                            id: 'visitor',
                            tenantId: scope.tenantId,
                            type: UserType.COMMUNICATION
                        })
                    }
                },
                { provide: DataSource, useValue: { createQueryBuilder: () => publication, manager: {} } }
            ]
        })
            .useMocker(() => ({}))
            .compile()
        app = module.createNestApplication({ logger: false })
        const sdk = new RequestContextMiddleware()
        const legacy = new LegacyContext()
        app.use(sdk.use.bind(sdk))
        app.use(legacy.use.bind(legacy))
        app.useGlobalInterceptors(new EndpointPermissionInterceptor(module.get(Reflector)))
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    afterAll(async () => {
        await app?.close()
        passport.unuse('client-secret')
    })
    beforeEach(() => {
        jest.clearAllMocks()
        tokens.findBySecret.mockResolvedValue({
            ...scope,
            id: 'display',
            type: SecretTokenBindingType.PUBLIC_WORKBENCH,
            createdById: 'visitor',
            entityId: 'agent',
            validUntil: new Date(Date.now() + 60000),
            grantSource: { kind: 'project', projectId }
        })
        publication.getRawOne.mockResolvedValue({ id: 'agent' })
        linked.mockResolvedValue({ project })
        enabled.mockResolvedValue(true)
        jest.mocked(publicAssistantConversations).mockResolvedValue([])
        jest.mocked(publicAssistantTranscript).mockResolvedValue({ messages: [{ role: 'ai', text: 'Result' }] })
    })

    it('uses the project in the grant and the published assistant for every uncached read', async () => {
        const directory = await read(base)
        expect(directory.status).toBe(200)
        expect(directory.headers.get('cache-control')).toContain('no-store')
        expect(await directory.json()).toEqual({
            projectName: project.name,
            assistantName: 'Demo',
            historyAvailable: true,
            items: []
        })
        const response = await read(detail)
        expect(response.status).toBe(200)
        expect(response.headers.get('cache-control')).toContain('no-store')
        expect(await response.json()).toEqual({ messages: [{ role: 'ai', text: 'Result' }] })
        expect(publicAssistantTranscript).toHaveBeenCalledWith(
            {},
            {
                ...scope,
                projectId,
                assistantId: 'agent'
            },
            conversationId
        )
    })

    it('does not grant old projects history, even by a direct message URL', async () => {
        linked.mockResolvedValue({ project: { ...project, settings: { publicWorkbenchOnly: true } } })
        expect(await (await read(base)).json()).toMatchObject({ historyAvailable: false, items: [] })
        expect((await read(detail)).status).toBe(403)
        expect(publicAssistantConversations).not.toHaveBeenCalled()
        expect(publicAssistantTranscript).not.toHaveBeenCalled()
    })

    it('fails closed for invalid IDs, unexpected parameters, a different project and revoked access', async () => {
        expect((await read(detail.replace(conversationId, 'invalid'))).status).toBe(406)
        expect((await read(detail + '?assistantId=other')).status).toBe(403)
        expect((await read(detail.replace(projectId, randomUUID()))).status).toBe(403)
        expect((await read(detail, 'POST')).status).toBe(404)
        enabled.mockResolvedValueOnce(false)
        expect((await read(detail)).status).toBe(403)
        publication.getRawOne.mockResolvedValueOnce(null)
        expect((await read(detail)).status).toBe(401)
        expect(publicAssistantTranscript).not.toHaveBeenCalled()
    })

    it('discards an in-flight response if the owner revokes consent', async () => {
        linked.mockResolvedValueOnce({ project }).mockResolvedValueOnce({ project: { ...project, settings: {} } })
        const response = await read(detail)
        expect(publicAssistantTranscript).toHaveBeenCalled()
        expect(response.status).toBe(403)
        expect(await response.text()).not.toContain('Result')
    })
})
