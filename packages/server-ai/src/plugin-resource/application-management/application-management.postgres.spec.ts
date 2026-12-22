import { ConflictException, ForbiddenException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DataSource, EntitySchema, ObjectLiteral } from 'typeorm'
import { AssistantAppointment } from '../../assistant-appointment/assistant-appointment.entity'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { Connector } from '../../connector/connector.entity'
import { KnowledgeDocument } from '../../knowledge-document/document.entity'
import { Knowledgebase } from '../../knowledgebase/persistence/knowledgebase.entity'
import { ActionNotificationDelivery } from '../../user-notification/channels/notification-delivery.entity'
import { AssistantSharingService } from '../../xpert/sharing/sharing.service'
import { Xpert } from '../../xpert/xpert.entity'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { XpertToolset } from '../../xpert-toolset/xpert-toolset.entity'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { XpertWorkspaceService } from '../../xpert-workspace/workspace.service'
import { AppPlatformDelivery } from '../app-platform/app-platform-delivery.entity'
import { ApplicationAccessService } from '../application/application-access.service'
import { PluginApplicationService } from '../application/plugin-application.service'
import {
    PluginApplicationSetupService,
    type ResolvedApplication
} from '../application-setup/plugin-application-setup.service'
import { PluginApplicationToolsetsService } from '../application-toolsets/plugin-application-toolsets.service'
import { PluginApplicationInstallation as Installation } from '../plugin-application-installation.entity'
import { ApplicationManagementService } from './application-management.service'

const postgres = process.env.XPERT_SHARING_TEST_DATABASE_URL ? describe : describe.skip
const schema = 'management_' + randomUUID().replace(/-/g, '')
const id = { type: 'uuid', primary: true, generated: 'uuid' } as const
const uuid = { type: 'uuid', nullable: true } as const
const text = { type: 'varchar', nullable: true } as const
const json = { type: 'jsonb', nullable: true } as const
const columns = { id, tenantId: uuid, organizationId: uuid }
const deletedAt = { type: 'timestamptz', nullable: true, deleteDate: true } as const
const table = (
    target: new () => ObjectLiteral,
    tableName: string,
    extra: EntitySchema<ObjectLiteral>['options']['columns']
) => new EntitySchema<ObjectLiteral>({ name: target.name, target, tableName, columns: { ...columns, ...extra } })

postgres('application management on PostgreSQL', () => {
    const actor = randomUUID()
    const scope = { tenantId: randomUUID(), organizationId: randomUUID() }
    const target = { pluginName: 'test-plugin', appName: 'orders', installationScope: 'organization' } as const
    const { appName, pluginName } = target
    const sharing = { previewSetupRevocations: jest.fn(), revokeSetupSharing: jest.fn() }
    const access = { assertCanInitialize: jest.fn(), assertMembership: jest.fn() }
    const capabilities = { canManage: true, canRead: true }
    let db: DataSource, service: ApplicationManagementService, setup: PluginApplicationSetupService
    const resolved: ResolvedApplication = {
        pluginVersion: '1',
        templateId: 'orders',
        templateVersion: '1',
        application: {
            pluginName,
            appName,
            id: pluginName + ':' + appName,
            scope: 'organization',
            displayName: 'Orders',
            assistantTemplateKey: 'orders',
            config: {
                scope: 'organization',
                assistantTemplateKey: 'orders',
                workspace: { mode: 'dedicated', sharing: 'private', name: 'Orders' }
            }
        }
    }
    let workspaceId: string, installationId: string
    const manage = jest.fn((id: string) => db.manager.findOneByOrFail(XpertWorkspace, { id }))
    const definitions = {
        getDefinition: async (pluginName: string, appName: string, scope: string) => ({ pluginName, appName, scope }),
        managementCards: async () => [{ application: { appName, pluginName, id: pluginName + ':' + appName } }]
    }
    beforeAll(async () => {
        db = await new DataSource({
            type: 'postgres',
            url: process.env.XPERT_SHARING_TEST_DATABASE_URL,
            schema,
            extra: { options: '-c search_path=' + schema + ',public' },
            entities: [
                table(Installation, 'plugin_application_installation', {
                    archivedAt: { ...deletedAt, select: false },
                    pluginVersion: text,
                    templateId: text,
                    templateVersion: text,
                    createdById: uuid,
                    updatedById: uuid,
                    pluginName: text,
                    appName: text,
                    declaredScope: text,
                    scopeKey: text,
                    ownerUserId: uuid,
                    status: text,
                    workspaceId: uuid,
                    xpertId: uuid,
                    knowledgebaseIds: json,
                    resourceRefs: json,
                    updateRelease: json,
                    notifications: json,
                    roleSharing: { ...json, select: false },
                    organizationSettings: { ...json, select: false },
                    operationId: text,
                    errorCode: text,
                    errorMessage: text,
                    updatedAt: { type: 'timestamptz', updateDate: true }
                }),
                new EntitySchema<ObjectLiteral>({
                    name: 'XpertWorkspace',
                    target: XpertWorkspace,
                    tableName: 'space',
                    columns: { ...columns, ownerId: uuid, name: text, settings: json, status: text, deletedAt },
                    relations: { members: { type: 'many-to-many', target: 'TestMember', joinTable: true } }
                }),
                new EntitySchema({ name: 'TestMember', columns: { id } }),
                new EntitySchema<ObjectLiteral>({
                    name: 'TestResource',
                    tableName: 'owned',
                    columns: { ...columns, workspaceId: uuid },
                    relations: {
                        workspace: {
                            type: 'many-to-one',
                            target: 'XpertWorkspace',
                            onDelete: 'CASCADE',
                            joinColumn: { name: 'workspaceId' }
                        }
                    }
                }),
                table(XpertProject, 'project', { workspaceId: uuid, applicationInstallationId: uuid, deletedAt }),
                table(AssistantAppointment, 'appointment', {
                    installationId: uuid,
                    endsAt: { type: 'timestamptz', nullable: true },
                    updatedById: uuid
                }),
                table(ActionNotificationDelivery, 'notification', { installationId: uuid }),
                table(AppPlatformDelivery, 'delivery', { apps: json }),
                table(Xpert, 'assistant', { workspaceId: uuid, deletedAt }),
                table(Knowledgebase, 'kb', { workspaceId: uuid }),
                table(XpertToolset, 'toolset', { workspaceId: uuid }),
                table(Connector, 'connector', { workspaceId: uuid }),
                table(ChatConversation, 'conversation', { xpertId: uuid }),
                table(KnowledgeDocument, 'document', { knowledgebaseId: uuid })
            ]
        }).initialize()
        await db.query('CREATE SCHEMA "' + schema + '"')
        await db.synchronize()
        // Reproduce the former full unique index and run the shipped migration, including a repeat apply.
        await db.query('ALTER TABLE plugin_application_installation DROP COLUMN "archivedAt"')
        await db.query(
            'CREATE UNIQUE INDEX "IDX_d2b7d40456e4c0c1cc30ae4421" ON plugin_application_installation ("tenantId","pluginName","appName","scopeKey")'
        )
        const file = '20261222000000-archive-application-installations.sql'
        const migration = readFileSync(join(__dirname, '../migrations', file), 'utf8')
        const check = readFileSync(join(__dirname, '../migrations/checks', file), 'utf8')
        expect(await db.query(check)).toHaveLength(1)
        await db.query(migration)
        await db.query(migration)
        expect(await db.query(check)).toEqual([])
        for (const [child, key, parent] of [
            ['assistant', 'workspaceId', 'space'],
            ['kb', 'workspaceId', 'space'],
            ['toolset', 'workspaceId', 'space'],
            ['connector', 'workspaceId', 'space'],
            ['conversation', 'xpertId', 'assistant'],
            ['document', 'knowledgebaseId', 'kb']
        ])
            await db.query(
                `ALTER TABLE "${child}" ADD FOREIGN KEY ("${key}") REFERENCES "${parent}" (id) ON DELETE CASCADE`
            )
        const module = await Test.createTestingModule({
            providers: [
                ApplicationManagementService,
                PluginApplicationSetupService,
                { provide: PluginApplicationToolsetsService, useValue: {} },
                { provide: getRepositoryToken(Installation), useValue: db.getRepository(Installation) },
                { provide: PluginApplicationService, useValue: definitions },
                { provide: ApplicationAccessService, useValue: access },
                { provide: XpertWorkspaceService, useValue: { assertCanResetApplicationWorkspace: manage } },
                {
                    provide: XpertWorkspaceAccessService,
                    useValue: {
                        assertCanAuthor: async () => undefined,
                        getCapabilities: async () => capabilities,
                        assertCanManage: async (id: string) => ({ workspace: await manage(id) })
                    }
                },
                { provide: AssistantSharingService, useValue: sharing }
            ]
        }).compile()
        service = module.get(ApplicationManagementService)
        setup = module.get(PluginApplicationSetupService)
    })
    afterAll(async () => {
        if (db?.isInitialized) {
            await db.query('DROP SCHEMA "' + schema + '" CASCADE')
            await db.destroy()
        }
    })
    beforeEach(async () => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(scope.tenantId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(scope.organizationId)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        await db.query(
            'TRUNCATE plugin_application_installation,space,appointment,notification,delivery,project CASCADE'
        )
        workspaceId = randomUUID()
        installationId = randomUUID()
        await db.manager.insert(XpertWorkspace, {
            ...scope,
            id: workspaceId,
            ownerId: actor,
            name: 'Orders',
            status: 'active',
            settings: { system: { kind: 'plugin-app', pluginName, appName, applicationInstallationId: installationId } }
        })
        await db.manager.insert(Installation, {
            ...scope,
            id: installationId,
            appName,
            pluginName,
            scopeKey: scope.organizationId,
            declaredScope: 'organization',
            workspaceId,
            status: 'ready',
            xpertId: randomUUID()
        })
    })
    afterEach(() => jest.restoreAllMocks())

    const installation = () => db.manager.findOneBy(Installation, { id: installationId })
    const reset = (version: string) => service.reset({ ...target, version })
    it('previews the real cascade, leaves unrelated resources alone, and removes unused installations only once', async () => {
        const xpertId = randomUUID(),
            knowledgebaseId = randomUUID(),
            other = randomUUID()
        await db.manager.insert(XpertWorkspace, { ...scope, id: other })
        await db.manager.insert('TestResource', [
            { ...scope, workspaceId: other },
            { ...scope, workspaceId }
        ])
        await db.manager.insert(Xpert, { ...scope, id: xpertId, workspaceId, deletedAt: new Date() })
        await db.manager.insert(Knowledgebase, [
            { ...scope, id: knowledgebaseId, workspaceId },
            { ...scope, workspaceId: other }
        ])
        await db.manager.insert(ChatConversation, { ...scope, xpertId })
        await db.manager.insert(KnowledgeDocument, { ...scope, knowledgebaseId })
        expect(await service.detail(target)).toMatchObject({
            state: 'bound',
            canReset: true,
            workspace: { id: workspaceId }
        })
        const preview = await service.preview(target)
        expect(preview).toMatchObject({
            resources: { assistants: 1, knowledgebases: 1, conversations: 1, documents: 1, other: 1 },
            business: { retained: false }
        })
        expect(await db.manager.count(ChatConversation)).toBe(1)
        expect(await db.manager.count(KnowledgeDocument)).toBe(1)
        expect(JSON.stringify(preview)).not.toContain(xpertId)
        expect(await reset(preview.version)).toEqual({ outcome: 'deleted' })
        expect(await installation()).toBeNull()
        expect(await db.manager.count(ChatConversation)).toBe(0)
        expect(await db.manager.count(KnowledgeDocument)).toBe(0)
        expect(await db.manager.countBy(Knowledgebase, { workspaceId: other })).toBe(1)
        await expect(reset(preview.version)).rejects.toBeInstanceOf(ConflictException)
    })
    it('withholds out-of-scope conversation counts but still detects changes to the cascade', async () => {
        const xpertId = randomUUID()
        await db.manager.insert(Xpert, { ...scope, id: xpertId, workspaceId })
        const outside = { ...scope, organizationId: randomUUID(), xpertId }
        await db.manager.insert(ChatConversation, { ...outside })
        const impact = await service.preview(target)
        expect(impact.resources.conversations).toBeNull()
        await db.manager.insert(ChatConversation, { ...outside })
        await expect(reset(impact.version)).rejects.toBeInstanceOf(ConflictException)
        expect(await installation()).toMatchObject({ workspaceId })
    })

    it.each(['project', 'settings', 'appointment', 'notification', 'delivery'])(
        'archives the original ID and prepares a fresh installation for a %s reference alone',
        async (kind) => {
            if (kind === 'project') {
                await db.manager.insert(XpertProject, { ...scope, applicationInstallationId: installationId })
                await db.manager.softDelete(XpertProject, { applicationInstallationId: installationId })
            }
            if (kind === 'settings')
                await db.query('UPDATE plugin_application_installation SET "organizationSettings" = \'{}\'::jsonb')
            if (kind === 'appointment') await db.manager.insert(AssistantAppointment, { ...scope, installationId })
            if (kind === 'notification')
                await db.manager.insert(ActionNotificationDelivery, { ...scope, installationId })
            if (kind === 'delivery')
                await db.query('INSERT INTO delivery ("tenantId","organizationId",apps) VALUES ($1,$2,$3)', [
                    scope.tenantId,
                    scope.organizationId,
                    JSON.stringify([{ installationId }])
                ])
            const impact = await service.preview(target)
            expect(impact.business.retained).toBe(true)
            await expect(reset(impact.version)).rejects.toBeInstanceOf(ConflictException)
            expect(await installation()).toMatchObject({ workspaceId })
            expect(await service.reset({ ...target, version: impact.version, acknowledgeArchive: true })).toEqual({
                outcome: 'archived'
            })
            expect(await installation()).toBeNull()
            const archive = await db.manager.findOneOrFail(Installation, {
                where: { id: installationId },
                withDeleted: true,
                select: { id: true, archivedAt: true, workspaceId: true, xpertId: true }
            })
            expect(archive).toMatchObject({
                id: installationId,
                archivedAt: expect.any(Date),
                workspaceId: null,
                xpertId: null
            })
            expect(await service.detail(target)).toMatchObject({ state: 'new', canReset: false })
            const fresh = await setup.prepare(resolved)
            expect(fresh.id).not.toBe(installationId)
            expect(fresh.workspaceId).not.toBe(workspaceId)
            expect(fresh.resourceRefs).toEqual({ workspace: fresh.workspaceId })
            expect((await setup.prepare(resolved)).id).toBe(fresh.id)
            expect(await db.manager.count(Installation)).toBe(1)
            expect(await db.manager.count(Installation, { withDeleted: true })).toBe(2)
            await expect(
                db.manager.insert(Installation, { ...scope, appName, pluginName, scopeKey: scope.organizationId })
            ).rejects.toMatchObject({ code: '23505' })
            if (kind === 'project') {
                const projects = await db.manager.find(XpertProject, { withDeleted: true })
                expect(projects.map((project) => project.applicationInstallationId)).toEqual([installationId])
            }
            if (kind === 'appointment')
                expect((await db.manager.findOneByOrFail(AssistantAppointment, { installationId })).endsAt).toBeTruthy()
        }
    )
    it.each(['retained', 'missing'])(
        'retires a legacy %s installation only when preparing the replacement',
        async (state) => {
            await db.manager.insert(XpertProject, { ...scope, applicationInstallationId: installationId })
            await db.manager.delete(XpertWorkspace, workspaceId)
            if (state === 'retained')
                await db.manager.update(Installation, installationId, {
                    workspaceId: null,
                    xpertId: null,
                    status: 'configuring'
                })
            expect(await service.detail(target)).toMatchObject({ state, canReset: false })
            expect(await installation()).toBeTruthy()
            const replacement = await setup.prepare(resolved)
            expect(replacement.id).not.toBe(installationId)
            expect(await installation()).toBeNull()
            expect(await db.manager.count(Installation, { withDeleted: true })).toBe(2)
            expect(await db.manager.countBy(XpertProject, { applicationInstallationId: replacement.id })).toBe(0)
        }
    )

    it('rejects same-count replacements, new business references and occupied workspaces including trashed projects', async () => {
        await db.manager.insert(XpertToolset, { ...scope, workspaceId })
        let impact = await service.preview(target)
        await db.manager.delete(XpertToolset, { workspaceId })
        await db.manager.insert(XpertToolset, { ...scope, workspaceId })
        await expect(reset(impact.version)).rejects.toBeInstanceOf(ConflictException)
        impact = await service.preview(target)
        await db.manager.insert(XpertProject, { ...scope, applicationInstallationId: installationId })
        await expect(reset(impact.version)).rejects.toBeInstanceOf(ConflictException)
        impact = await service.preview(target)
        await db.manager.insert(XpertProject, { ...scope, workspaceId })
        await db.manager.softDelete(XpertProject, { workspaceId })
        expect(await service.preview(target)).toMatchObject({ occupyingProjects: 1, version: null })
        await expect(reset(impact.version)).rejects.toBeInstanceOf(ConflictException)
        expect(await installation()).toMatchObject({ workspaceId })
    })
    it('binds review to actor and time, and checks privileges again after acquiring locks', async () => {
        const { version } = await service.preview(target)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(randomUUID())
        await expect(reset(version)).rejects.toBeInstanceOf(ConflictException)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor)
        manage
            .mockResolvedValueOnce(await db.manager.findOneByOrFail(XpertWorkspace, { id: workspaceId }))
            .mockRejectedValueOnce(new ForbiddenException())
        await expect(reset(version)).rejects.toBeInstanceOf(ForbiddenException)
        const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 310000)
        await expect(reset(version)).rejects.toBeInstanceOf(ConflictException)
        now.mockRestore()
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
        await expect(service.detail(target)).rejects.toBeInstanceOf(ForbiddenException)
        expect(await installation()).toMatchObject({ workspaceId })
    })
    it('rechecks external sharing permissions and rolls back a failed revocation', async () => {
        const assistant = randomUUID()
        await db.query('UPDATE plugin_application_installation SET "roleSharing"=$1', [
            JSON.stringify({ [assistant]: { addedUserIds: [actor] } })
        ])
        sharing.previewSetupRevocations.mockResolvedValue([assistant])
        const review = await service.preview(target)
        expect(review.externalAssistants).toBe(1)
        expect(sharing.revokeSetupSharing).not.toHaveBeenCalled()
        expect(JSON.stringify(review)).not.toContain(assistant)
        sharing.revokeSetupSharing.mockRejectedValueOnce(new ForbiddenException())
        await expect(reset(review.version)).rejects.toBeInstanceOf(ForbiddenException)
        expect(await installation()).toMatchObject({ workspaceId, status: 'ready' })
        expect(await db.manager.existsBy(XpertWorkspace, { id: workspaceId })).toBe(true)
    })
    it('invalidates previews across installations and when an update or delivery starts', async () => {
        const review = await service.preview(target)
        const personalSpace = randomUUID()
        await db.manager.insert(XpertWorkspace, {
            ...scope,
            id: personalSpace,
            ownerId: actor,
            settings: { system: { kind: 'plugin-app', pluginName, appName } }
        })
        await db.manager.insert(Installation, {
            ...scope,
            pluginName,
            appName,
            declaredScope: 'personal',
            scopeKey: 'personal:' + scope.organizationId + ':' + actor,
            workspaceId: personalSpace,
            ownerUserId: actor,
            status: 'ready'
        })
        await expect(
            service.reset({ ...target, installationScope: 'personal', version: review.version })
        ).rejects.toBeInstanceOf(ConflictException)
        await db.query('INSERT INTO delivery ("tenantId","organizationId",apps) VALUES ($1,$2,$3)', [
            scope.tenantId,
            scope.organizationId,
            JSON.stringify([{ installationId }])
        ])
        await expect(reset(review.version)).rejects.toBeInstanceOf(ConflictException)
        const next = await service.preview(target)
        await db.query('UPDATE plugin_application_installation SET "updateRelease"=$1 WHERE id=$2', [
            JSON.stringify({ status: 'running' }),
            installationId
        ])
        await expect(reset(next.version)).rejects.toBeInstanceOf(ConflictException)
        expect(await db.manager.count(XpertWorkspace)).toBe(2)
    })
    it('separates personal installations, includes orphan definitions and validates reverse ownership', async () => {
        const personalId = randomUUID()
        await db.manager.insert(XpertWorkspace, {
            ...scope,
            id: personalId,
            ownerId: actor,
            settings: { system: { kind: 'plugin-app', pluginName, appName } }
        })
        for (const ownerUserId of [actor, randomUUID()]) {
            await db.manager.insert(Installation, {
                ...scope,
                pluginName,
                appName,
                declaredScope: 'personal',
                scopeKey: 'personal:' + scope.organizationId + ':' + ownerUserId,
                workspaceId: ownerUserId === actor ? personalId : randomUUID(),
                ownerUserId,
                status: ownerUserId === actor ? 'degraded' : 'failed'
            })
        }
        await db.manager.insert(Installation, {
            ...scope,
            pluginName,
            appName: 'old',
            declaredScope: 'organization',
            scopeKey: scope.organizationId,
            status: 'failed'
        })
        expect(await service.list('personal')).toMatchObject({
            cards: [{ status: { status: 'degraded' } }],
            unavailable: []
        })
        expect(await service.list('organization')).toMatchObject({
            cards: [{ status: { status: 'ready' } }],
            unavailable: [{ appName: 'old' }]
        })
        expect(await service.owner(personalId)).toEqual({ ...target, installationScope: 'personal' })
        expect(await service.owner(workspaceId)).toEqual(target)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(randomUUID())
        await expect(service.owner(personalId)).rejects.toBeInstanceOf(ConflictException)
    })
    it('separates draft, busy, conflicting, archived, recoverable and hard-deleted states without repairing on read', async () => {
        await db.manager.update(Installation, installationId, { status: 'configuring', xpertId: null })
        expect(await service.detail(target)).toMatchObject({ state: 'draft', canReset: false, canDiscard: true })
        await db.manager.update(Installation, installationId, { status: 'initializing' })
        expect(await service.detail(target)).toMatchObject({ state: 'busy', canReset: false })
        await expect(service.preview(target)).rejects.toBeInstanceOf(ConflictException)
        await db.manager.update(Installation, installationId, { status: 'ready' })
        await db.manager.update(XpertWorkspace, workspaceId, { status: 'archived' })
        expect(await service.detail(target)).toMatchObject({ state: 'archived', canReset: false })
        await db.manager.update(XpertWorkspace, workspaceId, { status: 'active', settings: {} })
        expect(await service.detail(target)).toMatchObject({ state: 'conflict', canReset: false })
        await db.manager.softDelete(XpertWorkspace, workspaceId)
        expect(await service.detail(target)).toMatchObject({ state: 'removed', canReset: false })
        await db.manager.delete(XpertWorkspace, workspaceId)
        expect(await service.detail(target)).toMatchObject({ state: 'missing', canReset: false })
        expect(await installation()).toMatchObject({ workspaceId })
    })
})
