import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ForbiddenException } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { QueryBus, CommandBus } from '@nestjs/cqrs'
import { DataSource, EntitySchema } from 'typeorm'
import { init } from 'i18next'
import en from '../../i18n/en.json'
import { convertToOpenAITool } from '@langchain/core/utils/function_calling'
import { RequestContextMiddleware, RequestContext } from '@xpert-ai/plugin-sdk'
import {
    AGENT_WORKBENCH_SLOT,
    AIPermissionsEnum,
    PermissionsEnum,
    SecretTokenBindingType,
    UserType,
    WorkflowNodeTypeEnum,
    type XpertResolvedViewHostContext
} from '@xpert-ai/contracts'
import { AgentEventBinding } from '../../agent-event/agent-event.entity'
import { AgentEventSources } from '../../agent-event/agent-event.runtime'
import { EventBindingAccessService } from '../../agent-event/event-binding-access.service'
import { PublishedXpertAccessService } from '../../xpert/published-access/index'
import { RuntimeMessageAccessService } from '../../handoff/runtime-messaging/runtime-message-access.service'
import { ActionNotificationSources } from '../actions/action-notification.sources'
import { NotificationChannels } from '../channels/notification-channels.service'
import { OutputStore } from '../output/output-store'
import { OutputPreferences } from '../output/output-preferences'
import { OutputDispatch } from '../output/output-dispatch'
import {
    AgentOutputMessage,
    AgentOutputDelivery,
    NotificationOutbox,
    USER_NOTIFICATION_ENTITIES
} from '../notification.entities'
import { AgentOutboxService } from './agent-outbox.service'
import { AgentOutboxMiddleware } from './agent-outbox.middleware'
import { OutboxManagement } from './outbox-management'
import { OutboxHistory, expireOutbox } from './outbox-history'
import { OutboxCatalog } from './outbox-catalog'
import { OutboxSend, OutboxType } from './outbox.entities'
import { RoutedOutbox } from './routed-outbox'
import { AgentOutboxViewProvider } from '../views/agent-outbox.provider'
import { outboxKind, OUTBOX_FEATURE, type OutboxRule } from './rules.schema'
import { ListAssistantProjectsQuery } from '../../xpert-project/queries/index'

const pg = process.env.NOTIFICATIONS_PG_URL ? describe : describe.skip
pg('typed outbox via workbench, LangChain, PostgreSQL and dispatch', () => {
    const schema = 'outbox_' + randomUUID().replaceAll('-', '')
    const tenantId = randomUUID(),
        organizationId = randomUUID(),
        assistantId = randomUUID(),
        workspaceId = randomUUID()
    const manager = randomUUID(),
        sender = randomUUID(),
        recipient = randomUUID(),
        late = randomUUID(),
        other = randomUUID(),
        team = randomUUID()
    const permissions = [AIPermissionsEnum.XPERT_EDIT, PermissionsEnum.ORG_USERS_VIEW]
    const actor = { tenantId, organizationId, userId: sender }
    const chat = {
        ...actor,
        xpertId: assistantId,
        conversationId: randomUUID(),
        threadId: 'original-branch',
        executionId: randomUUID()
    }
    function host(userId = manager): XpertResolvedViewHostContext {
        return {
            tenantId,
            organizationId,
            workspaceId,
            userId,
            hostType: 'agent',
            hostId: assistantId,
            slots: [],
            assistant: { instanceId: assistantId, currentId: assistantId, versionIds: [assistantId], organizationId },
            permissions: userId === manager ? permissions : [],
            capabilities: { features: [OUTBOX_FEATURE] }
        }
    }
    function run<T>(userId: string, work: () => Promise<T>, credential: object = {}) {
        const req = Object.assign(new IncomingMessage(new Socket()), {
            user: {
                id: userId,
                tenantId,
                type: UserType.USER,
                ...credential,
                role: {
                    rolePermissions: (userId === manager ? permissions : []).map((permission) => ({
                        permission,
                        enabled: true
                    }))
                }
            }
        })
        req.headers['organization-id'] = organizationId
        return new Promise<T>((resolve, reject) =>
            new RequestContextMiddleware().use(req, new ServerResponse(req), () => work().then(resolve, reject))
        )
    }
    const rule: OutboxRule = {
        name: 'Late order',
        description: 'Send only after a missed delivery.',
        notice: 'Please check the order dashboard.',
        triggers: [{ kind: 'user', id: sender }],
        recipients: [
            { target: { kind: 'group', id: team }, channels: null },
            { target: { kind: 'user', id: sender }, channels: null }
        ],
        scope: 'organization',
        content: 'authorized',
        maxRecipients: 10,
        perHour: 8
    }
    const published = {
        id: assistantId,
        tenantId,
        organizationId,
        workspaceId,
        title: 'Orders',
        graph: {
            nodes: [
                { type: 'agent', key: 'agent', entity: { key: 'agent' } },
                {
                    type: 'workflow',
                    key: 'mid',
                    entity: { type: WorkflowNodeTypeEnum.MIDDLEWARE, provider: 'agent-outbox' }
                }
            ],
            connections: [{ type: 'workflow', from: 'agent', to: 'mid' }]
        }
    }
    const send = jest.fn(async () => ({ status: 'accepted', messageId: 'receipt' }))
    let db: DataSource,
        mod: TestingModule,
        view: AgentOutboxViewProvider,
        api: OutboxManagement,
        prefs: OutputPreferences,
        dispatch: OutputDispatch
    const accessibleProjects = new Set<string>()
    beforeAll(async () => {
        await init({ lng: 'en', resources: { en: { 'server-ai': en } } })
        db = await new DataSource({
            type: 'postgres',
            url: process.env.NOTIFICATIONS_PG_URL,
            schema,
            extra: { options: '-c search_path=' + schema + ',public' },
            entities: [
                ...USER_NOTIFICATION_ENTITIES,
                new EntitySchema({
                    target: AgentEventBinding,
                    name: 'AgentEventBinding',
                    tableName: 'agent_event_binding',
                    columns: {
                        id: { type: 'uuid', primary: true },
                        tenantId: { type: 'uuid' },
                        organizationId: { type: 'uuid' },
                        userId: { type: 'uuid' },
                        state: { type: 'varchar' }
                    }
                })
            ]
        }).initialize()
        await db.query('CREATE SCHEMA "' + schema + '"')
        await db.query(`CREATE TABLE tenant(id uuid PRIMARY KEY);
          CREATE TABLE "user"(id uuid PRIMARY KEY,"tenantId" uuid,type varchar,"isActive" boolean DEFAULT true,"deletedAt" timestamptz,"firstName" varchar,"lastName" varchar,username varchar,"roleId" uuid);
          CREATE TABLE organization(id uuid,"tenantId" uuid,"isActive" boolean DEFAULT true);
          CREATE TABLE user_organization("userId" uuid,"tenantId" uuid,"organizationId" uuid,"isActive" boolean DEFAULT true);
          CREATE TABLE user_group(id uuid,name varchar,"tenantId" uuid,"organizationId" uuid,"managedBy" varchar);
          CREATE TABLE user_group_to_user("userGroupId" uuid,"userId" uuid);
          CREATE TABLE role(id uuid PRIMARY KEY,"tenantId" uuid,name varchar);
          CREATE TABLE role_permission(id uuid,"createdAt" timestamptz,"updatedAt" timestamptz,"tenantId" uuid,"roleId" uuid,permission varchar,enabled boolean);
          CREATE TABLE xpert_project(id uuid PRIMARY KEY,"tenantId" uuid,"organizationId" uuid,"ownerId" uuid,status varchar DEFAULT 'active');
          CREATE TABLE xpert_project_membership("tenantId" uuid,"organizationId" uuid,"projectId" uuid,"userId" uuid,role varchar,"removedAt" timestamptz,"deletedAt" timestamptz);
          CREATE TABLE agent_event_binding(id uuid,"tenantId" uuid,"organizationId" uuid,"userId" uuid,state varchar);
          CREATE TABLE plugin_application_installation(id uuid,"tenantId" uuid)`)
        const dir = join(__dirname, '../migrations')
        const files = readdirSync(dir)
            .filter((name) => name.endsWith('.sql'))
            .sort()
        for (const file of files) await db.query(readFileSync(join(dir, file), 'utf8'))
        await db.query(readFileSync(join(dir, '20261216020000-agent-outbox-rules.sql'), 'utf8'))
        for (const file of files) expect(await db.query(readFileSync(join(dir, 'checks', file), 'utf8'))).toEqual([])
        await db.query('INSERT INTO tenant VALUES($1)', [tenantId])
        await db.query('INSERT INTO organization VALUES($1,$2)', [organizationId, tenantId])
        for (const id of [sender, recipient, manager, late, other]) {
            await db.query('INSERT INTO "user"(id,"tenantId",type) VALUES($1,$2,$3)', [id, tenantId, UserType.USER])
            await db.query('INSERT INTO user_organization VALUES($1,$2,$3)', [
                id,
                tenantId,
                id === other ? randomUUID() : organizationId
            ])
        }
        await db.query('INSERT INTO user_group VALUES($1,$2,$3,$4)', [team, 'Procurement', tenantId, organizationId])
        mod = await Test.createTestingModule({
            providers: [
                OutboxCatalog,
                OutputStore,
                OutputPreferences,
                OutboxManagement,
                AgentOutboxViewProvider,
                AgentOutboxService,
                OutboxHistory,
                RoutedOutbox,
                AgentOutboxMiddleware,
                OutputDispatch,
                { provide: DataSource, useValue: db },
                { provide: CommandBus, useValue: {} },
                {
                    provide: QueryBus,
                    useValue: {
                        execute: async (query: unknown) => {
                            if (query instanceof ListAssistantProjectsQuery)
                                return query.projectId && accessibleProjects.has(query.projectId)
                                    ? [{ id: query.projectId, name: 'Sample project', role: 'owner' }]
                                    : []
                            if (RequestContext.currentUserId() !== sender) throw new ForbiddenException()
                            return { xpertId: assistantId }
                        }
                    }
                },
                { provide: AgentEventSources, useValue: {} },
                { provide: EventBindingAccessService, useValue: {} },
                { provide: ActionNotificationSources, useValue: { supportsDelivery: () => false } },
                {
                    provide: PublishedXpertAccessService,
                    useValue: {
                        getPublishedXpertInTenant: async () => published,
                        getAccessiblePublishedXpert: async () => published,
                        isPublishedXpertInFamily: async () => true
                    }
                },
                {
                    provide: RuntimeMessageAccessService,
                    useValue: { withControlActor: ({ userId }, work) => run(userId, work) }
                },
                {
                    provide: NotificationChannels,
                    useValue: {
                        forms: async () =>
                            ['email', 'lark'].map((channel) => ({
                                channel,
                                available: true,
                                label: { en_US: channel }
                            })),
                        normalize: async (_s, _c, d) => d,
                        resolve: async () => ({ fingerprint: 'verified', send })
                    }
                }
            ]
        }).compile()
        view = mod.get(AgentOutboxViewProvider)
        api = mod.get(OutboxManagement)
        prefs = mod.get(OutputPreferences)
        dispatch = mod.get(OutputDispatch)
    }, 30000)
    afterAll(async () => {
        await mod?.close()
        if (db?.isInitialized) {
            await db.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE')
            await db.destroy()
        }
    })
    beforeEach(async () => {
        send.mockClear()
        await db.query('TRUNCATE user_group_to_user')
        await db.query('INSERT INTO user_group_to_user VALUES($1,$2),($1,$3),($1,$4)', [team, sender, recipient, other])
    })
    const tool = async (userId = sender) =>
        run(
            userId,
            async () => (await mod.get(AgentOutboxMiddleware).createMiddleware({}, { ...chat, userId })).tools[0]
        )
    const save = (key: string, version = 0, config = rule) =>
        run(manager, () => api.action(host(), 'save', { key, version, rule: config }))
    const start = async (key: string, config = rule) => {
        await save(key, 0, config)
        await run(manager, () => api.action(host(), 'publish', { key, version: 1, rule: config }))
        const type = await db.manager.findOneByOrFail(OutboxType, { key })
        return { kind: outboxKind(type.id), type, notify: await tool() }
    }
    async function deliver(d: AgentOutputDelivery) {
        const q = await db.manager.findOneByOrFail(NotificationOutbox, { eventKey: 'output:' + d.id })
        q.leaseId = randomUUID()
        await dispatch.dispatch(await db.manager.save(q), d.id)
    }
    const invoke = async (
        t: Awaited<ReturnType<typeof tool>>,
        type: string,
        id = randomUUID() as string,
        title = 'Secret'
    ) =>
        JSON.parse(
            await run(sender, () => t.invoke({ type, title, message: 'Sensitive' }, { metadata: { tool_call_id: id } }))
        )
    it('restricts directory, management and discovery. Preview writes nothing and a test reaches only its initiator', async () => {
        await run(manager, async () => {
            expect(view.getViewManifests(host(), AGENT_WORKBENCH_SLOT)).toHaveLength(1)
            expect(
                view.getViewManifests({ ...host(), organizationId: randomUUID() }, AGENT_WORKBENCH_SLOT)
            ).toHaveLength(0)
            const choices = await view.getViewData(host(), 'outbox', { parameters: { section: 'directory' } })
            expect(JSON.stringify(choices)).not.toContain(other)
            const preview = await view.executeViewAction(host(), 'outbox', 'preview', {
                input: { key: 'orders', version: 0, rule }
            })
            expect(preview.data).toMatchObject({ recipients: 2 })
            expect(await db.manager.countBy(OutboxType, { key: 'orders' })).toBe(0)
        })
        await expect(
            run(sender, () => api.action(host(sender), 'save', { key: 'orders', version: 0, rule }))
        ).rejects.toMatchObject({ status: 403 })
        await expect(run(sender, () => api.query(host(sender), { section: 'directory' }))).rejects.toMatchObject({
            status: 403
        })
        await expect(save('orders', 0, { ...rule, triggers: [{ kind: 'user', id: other }] })).rejects.toMatchObject({
            status: 400
        })
        const { notify, kind } = await start('orders')
        const visible = JSON.stringify(convertToOpenAITool(notify))
        expect(visible).toContain('orders')
        for (const account of [recipient, team, sender]) expect(visible).not.toContain(account)
        expect(JSON.stringify(convertToOpenAITool(await tool(recipient)))).not.toContain('orders')
        await expect(save('orders', 1)).rejects.toMatchObject({ status: 409 })
        await expect(
            run(manager, () =>
                view.executeViewAction(host(), 'outbox', 'save', { input: { key: 'orders', version: 1, rule } })
            )
        ).resolves.toEqual({ success: false, failure: { kind: 'business', code: 'outbox_version_conflict' } })
        await run(manager, () => api.action(host(), 'test', { key: 'orders', version: 2 }))
        const targets = await db.manager.findBy(AgentOutputDelivery, { kind })
        expect(targets.map((d) => d.userId)).toEqual([manager])
        await deliver(targets[0])
        expect(await dispatch.view(targets[0].id, { tenantId, organizationId, userId: manager })).toMatchObject([
            { action: null }
        ])
    })
    it('freezes deduplicated targets, rechecks content rights, filters outsiders, and cancels departed members', async () => {
        const { notify, kind } = await start('late')
        const call = randomUUID()
        const results = await Promise.all([invoke(notify, 'late', call), invoke(notify, 'late', call)])
        expect(results.map((r) => r.status).sort()).toEqual(['duplicate', 'queued'])
        expect((await invoke(notify, 'late', call, 'Changed')).status).toBe('conflict')
        expect(await db.manager.countBy(AgentOutputMessage, { kind })).toBe(2)
        const first = await db.manager.findOneByOrFail(AgentOutputDelivery, { kind, userId: recipient })
        await deliver(first)
        expect(await dispatch.view(first.id, { tenantId, organizationId, userId: recipient })).toMatchObject([
            { title: rule.notice, action: null }
        ])
        const own = await db.manager.findOneByOrFail(AgentOutputDelivery, { kind, userId: sender })
        await deliver(own)
        expect(await dispatch.view(own.id, { tenantId, organizationId, userId: sender })).toMatchObject([
            { title: 'Orders · Secret · Sensitive', action: { threadId: chat.threadId } }
        ])
        await invoke(notify, 'late')
        await db.query('DELETE FROM user_group_to_user WHERE "userId"=$1', [recipient])
        await db.query('INSERT INTO user_group_to_user VALUES($1,$2)', [team, late])
        const pending = await db.manager.findOneByOrFail(AgentOutputDelivery, {
            kind,
            userId: recipient,
            state: 'pending'
        })
        await deliver(pending)
        expect(await db.manager.countBy(AgentOutputDelivery, { kind, state: 'cancelled' })).toBe(1)
        expect(await dispatch.view(first.id, { tenantId, organizationId, userId: recipient })).toEqual([])
        expect(await db.manager.countBy(AgentOutputDelivery, { kind, userId: late })).toBe(0)
        const list = await run(sender, () => api.query(host(sender), { section: 'records' }))
        expect(JSON.stringify(list)).toContain('success')
        await expect(
            run(late, () => api.query(host(late), { section: 'receipt', id: results[0].notificationId }))
        ).rejects.toMatchObject({ status: 404 })
    })
    it('does not activate a draft, and fences old tool schemas and queued deliveries on publication', async () => {
        const { notify, kind } = await start('renew')
        const updated = { ...rule, notice: 'New prompt' }
        await save('renew', 2, updated)
        expect((await invoke(notify, 'renew')).status).toBe('queued')
        await run(manager, () => api.action(host(), 'publish', { key: 'renew', version: 3, rule: updated }))
        expect((await invoke(notify, 'renew')).status).toBe('rejected')
        expect(await db.manager.countBy(AgentOutputDelivery, { kind, state: 'cancelled' })).toBe(2)
        expect((await invoke(await tool(), 'renew')).status).toBe('queued')
        await run(manager, () => api.action(host(), 'disable', { key: 'renew', version: 4 }))
        expect(await db.manager.countBy(AgentOutputDelivery, { kind, state: 'pending' })).toBe(0)
        expect(JSON.stringify(convertToOpenAITool(await tool()))).not.toContain('renew')
    })

    it('honors personal opt-in per type and retries only an explicitly failed external target', async () => {
        const { kind, notify } = await start('review')
        await run(recipient, async () => {
            expect((await prefs.list()).kinds.map((k) => k.key)).toContain(kind)
            await prefs.save({
                kind,
                channel: 'email',
                enabled: true,
                quiet: null,
                delivery: { enabled: true, configVersion: 1, config: {} }
            })
        })
        const { notificationId } = await invoke(notify, 'review')
        send.mockResolvedValueOnce({ status: 'failed', messageId: '' })
        const d = await db.manager.findOneByOrFail(AgentOutputDelivery, { kind, channel: 'email' })
        await deliver(d)
        expect(send).toHaveBeenCalledWith({ title: rule.notice }, expect.any(String))
        const failed = await db.manager.findOneByOrFail(AgentOutputDelivery, { id: d.id, state: 'failed' })
        const detail = await run(manager, () => api.query(host(), { section: 'receipt', id: notificationId }))
        expect(JSON.stringify(detail)).toContain('"retry":true')
        const retry = () =>
            run(manager, () =>
                api.action(host(), 'retry', { sendId: notificationId, deliveryId: d.id, attemptId: failed.attemptId })
            )
        await retry()
        await expect(retry()).rejects.toMatchObject({ status: 409 })
        const next = await db.manager.findOneByOrFail(AgentOutputDelivery, { kind, channel: 'email', state: 'pending' })
        send.mockRejectedValueOnce(new Error('timeout'))
        await deliver(next)
        const uncertain = await db.manager.findOneByOrFail(AgentOutputDelivery, { id: next.id, state: 'unknown' })
        await expect(
            run(manager, () =>
                api.action(host(), 'retry', {
                    sendId: notificationId,
                    deliveryId: next.id,
                    attemptId: uncertain.attemptId
                })
            )
        ).rejects.toMatchObject({ status: 403 })
        expect(send).toHaveBeenCalledTimes(2)
    })

    it('limits fan-out and rate, and purges terminal content without opening a replay window', async () => {
        await expect(save('small', 0, { ...rule, maxRecipients: 1 })).rejects.toMatchObject({ status: 400 })
        const { notify, kind } = await start('limits', { ...rule, perHour: 1 })
        const call = randomUUID()
        const { notificationId } = await invoke(notify, 'limits', call)
        expect((await invoke(notify, 'limits')).code).toBe(429)
        await db.query('UPDATE agent_outbox_send SET "createdAt"=now()-interval \'92 days\' WHERE id=$1', [
            notificationId
        ])
        await expireOutbox(db.manager)
        expect(await db.manager.countBy(AgentOutputMessage, { kind })).toBe(2)
        for (const d of await db.manager.findBy(AgentOutputDelivery, { kind })) await deliver(d)
        await expireOutbox(db.manager)
        expect((await db.manager.findOneByOrFail(OutboxSend, { id: notificationId })).source).toBeNull()
        expect(await db.manager.countBy(AgentOutputMessage, { kind })).toBe(0)
        expect((await invoke(notify, 'limits', call)).status).toBe('duplicate')
    })

    it('queues three people and four channel deliveries, then drops an opted-in private message on group exit', async () => {
        await db.query('INSERT INTO user_group_to_user VALUES($1,$2)', [team, late])
        const { notify, kind } = await start('overdue', {
            ...rule,
            content: 'notice',
            triggers: [{ kind: 'group', id: team }]
        })
        const delivery = { enabled: true, configVersion: 1, config: {} }
        const time = (offset: number) => new Date(Date.now() + offset * 60000).toISOString().slice(11, 16)
        await run(recipient, () => prefs.save({ kind, channel: 'email', enabled: true, quiet: null, delivery }))
        await run(late, async () => {
            await prefs.save({ kind, channel: 'in_app', enabled: false, quiet: null, delivery: null })
            await prefs.save({
                kind,
                channel: 'lark',
                enabled: true,
                quiet: { zone: 'UTC', start: time(-10), end: time(10) },
                delivery
            })
        })
        const { notificationId } = await invoke(notify, 'overdue')
        const targets = await db.manager.findBy(AgentOutputDelivery, { kind })
        expect(targets).toHaveLength(4)
        const deferred = targets.find((d) => d.channel === 'lark')
        expect(deferred.userId).toBe(late)
        const queued = await db.manager.findOneByOrFail(NotificationOutbox, { eventKey: 'output:' + deferred.id })
        expect(queued.availableAt.getTime()).toBeGreaterThan(Date.now())
        for (const d of targets.filter((d) => d.channel !== 'lark')) await deliver(d)
        await db.query('DELETE FROM user_group_to_user WHERE "userId"=$1', [late])
        await deliver(deferred)
        expect(send).toHaveBeenCalledTimes(1)
        expect(await db.manager.countBy(AgentOutputDelivery, { kind, state: 'cancelled' })).toBe(1)
        const history = await run(sender, () =>
            api.query(host(sender), { section: 'records', search: 'Late order', status: 'partial' })
        )
        expect(history).toMatchObject({
            items: expect.arrayContaining([
                expect.objectContaining({ id: notificationId, recipients: 3, total: 4, success: 3 })
            ])
        })
        const receipt = await run(sender, () => api.query(host(sender), { section: 'receipt', id: notificationId }))
        for (const value of [recipient, late, 'email', 'lark', 'attemptId', 'userId'])
            expect(JSON.stringify(receipt)).not.toContain(value)
        expect(
            await run(sender, () => mod.get(AgentOutboxService).choices({ ...chat, projectId: randomUUID() }))
        ).toEqual([])
    })

    it('rolls back the whole batch on interrupted writes, rejects cross-Assistant hosts and bounds pagination', async () => {
        const { notify, kind, type } = await start('atomic', { ...rule, perHour: 30 })
        const store = mod.get(OutputStore)
        const queue = store.queueTarget.bind(store)
        const mock = jest
            .spyOn(store, 'queueTarget')
            .mockImplementationOnce(queue)
            .mockRejectedValueOnce(new Error('interrupted'))
        try {
            expect((await invoke(notify, 'atomic')).status).toBe('unknown')
        } finally {
            mock.mockRestore()
        }
        expect(await db.manager.countBy(AgentOutputDelivery, { kind })).toBe(0)
        expect(await db.manager.countBy(OutboxSend, { typeId: type.id })).toBe(0)
        await expect(
            run(manager, () => api.query({ ...host(), hostId: randomUUID() }, { section: 'types' }))
        ).rejects.toMatchObject({ status: 403 })
        for (let i = 0; i < 21; i++) expect((await invoke(notify, 'atomic')).status).toBe('queued')
        const history = mod.get(OutboxHistory)
        const scope = { ...actor, assistantId }
        const page1 = await history.list(scope, false, { section: 'records', typeId: type.id })
        expect(page1.items).toHaveLength(20)
        const page2 = await history.list(scope, false, {
            section: 'records',
            typeId: type.id,
            cursor: page1.nextCursor
        })
        expect(page2.items).toHaveLength(1)
        expect(new Set([...page1.items, ...page2.items].map((s) => s.id)).size).toBe(21)
        expect(
            (await history.list({ ...scope, userId: late }, false, { section: 'records', cursor: page1.nextCursor }))
                .items
        ).toHaveLength(0)
    }, 30000)

    it('preserves the personal receipt after the retention period without storing or re-sending its body', async () => {
        const notify = await tool()
        const call = randomUUID()
        const { messageId } = await invoke(notify, 'self', call)
        const target = await db.manager.findOneByOrFail(AgentOutputDelivery, {
            kind: 'assistant.notification',
            userId: sender
        })
        await deliver(target)
        await db.query(`UPDATE agent_outbox_send SET "createdAt"=now()-interval '92 days' WHERE id=$1`, [messageId])
        await expireOutbox(db.manager)
        expect(await db.manager.countBy(AgentOutputMessage, { id: messageId })).toBe(0)
        expect(await invoke(notify, 'self', call)).toEqual({ status: 'duplicate', messageId })
        expect((await invoke(notify, 'self', call, 'Changed')).status).toBe('conflict')
    })

    it('supports the exact ChatKit USER_XPERT account on Desktop and rejects unrelated credentials', async () => {
        const { type } = await start('desktop')
        const session = (userId: string) => ({
            principalType: 'client_secret',
            clientSecretId: randomUUID(),
            grantSource: { kind: 'assistant' },
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            requestedUserId: userId,
            requestedOrganizationId: organizationId,
            resourceScope: { kind: 'assistant', xpertId: assistantId }
        })
        await run(
            manager,
            async () => {
                expect(view.getViewManifests(host(), AGENT_WORKBENCH_SLOT)).toHaveLength(1)
                const home = await api.query(host(), { section: 'home' })
                expect(home).toMatchObject({
                    item: {
                        admin: true,
                        channels: expect.arrayContaining([expect.objectContaining({ channel: 'email' })])
                    }
                })
                expect(JSON.stringify(home)).not.toContain('config')
                const entry = await api.query(host(), { section: 'types', id: type.id })
                expect(entry).toMatchObject({ item: { key: 'desktop', pending: 0, state: 'active', published: 2 } })
                expect(await api.action(host(), 'preview', { key: 'desktop', version: 2, rule })).toMatchObject({
                    recipients: 2,
                    overlap: 1
                })
            },
            session(manager)
        )
        const choices = () => mod.get(AgentOutboxService).choices(chat)
        await run(
            sender,
            async () => {
                expect(await choices()).toContainEqual(expect.objectContaining({ key: 'desktop' }))
                expect(await api.query(host(sender), { section: 'home' })).toMatchObject({ item: { admin: false } })
                await expect(api.query(host(sender), { section: 'directory' })).rejects.toMatchObject({ status: 403 })
                const middleware = await mod.get(AgentOutboxMiddleware).createMiddleware({}, chat)
                const result = await middleware.tools[0].invoke(
                    { type: 'desktop', title: 'Late', message: 'Check orders' },
                    { metadata: { tool_call_id: randomUUID() } }
                )
                expect(JSON.parse(result)).toMatchObject({ status: 'queued' })
            },
            session(sender)
        )
        for (const invalid of [
            { requestedUserId: other },
            { requestedOrganizationId: randomUUID() },
            { resourceScope: { kind: 'assistant', xpertId: randomUUID() } },
            { principalType: 'api_key' },
            { grantSource: { kind: 'project', projectId: randomUUID() } },
            { grantSource: { kind: 'conversation', conversationId: randomUUID() } },
            { clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT }
        ]) {
            await run(
                sender,
                async () => {
                    expect(view.getViewManifests(host(sender), AGENT_WORKBENCH_SLOT)).toHaveLength(0)
                    expect(await choices()).toEqual([])
                    await expect(api.query(host(sender), { section: 'records' })).rejects.toMatchObject({ status: 403 })
                },
                { ...session(sender), ...invalid }
            )
        }
    })

    it('isolates same-key rules and preferences across organizations and Assistant copies', async () => {
        const { type, kind } = await start('isolated')
        const catalog = mod.get(OutboxCatalog)
        const foreign = { ...actor, organizationId: randomUUID() }
        const clone = randomUUID()
        expect(await catalog.active(foreign, assistantId)).toEqual([])
        expect(await catalog.active(actor, clone)).toEqual([])
        for (const [organizationId, id] of [
            [foreign.organizationId, assistantId],
            [actor.organizationId, clone]
        ]) {
            const copy = await db.manager.save(OutboxType, {
                ...type,
                id: randomUUID(),
                organizationId,
                assistantId: id
            })
            expect(copy.key).toBe(type.key)
            expect(outboxKind(copy.id)).not.toBe(kind)
            expect((await catalog.active({ ...actor, organizationId }, id)).map((t) => t.id)).toEqual([copy.id])
            await expect(
                run(manager, () => api.query(host(), { section: 'types', id: copy.id }))
            ).rejects.toMatchObject({ status: 404 })
        }
        expect((await catalog.active(actor, assistantId)).filter((t) => t.key === type.key).map((t) => t.id)).toEqual([
            type.id
        ])
    })

    it('resolves platform roles and project audiences within the selected organization and project', async () => {
        const platformRole = randomUUID()
        const project = randomUUID()
        const foreignProject = randomUUID()
        accessibleProjects.add(project)
        const projectManager = randomUUID()
        const projectEditor = randomUUID()
        const foreignMember = randomUUID()
        for (const [id, organization] of [
            [projectManager, organizationId],
            [projectEditor, organizationId],
            [foreignMember, randomUUID()]
        ] as const) {
            await db.query('INSERT INTO "user"(id,"tenantId",type,"roleId") VALUES($1,$2,$3,$4)', [
                id,
                tenantId,
                UserType.USER,
                platformRole
            ])
            await db.query('INSERT INTO user_organization("userId","tenantId","organizationId") VALUES($1,$2,$3)', [
                id,
                tenantId,
                organization
            ])
        }
        await db.query('INSERT INTO role(id,"tenantId",name) VALUES($1,$2,$3)', [platformRole, tenantId, 'Operations'])
        await db.query('INSERT INTO xpert_project(id,"tenantId","organizationId","ownerId") VALUES($1,$2,$3,$4)', [
            project,
            tenantId,
            organizationId,
            sender
        ])
        await db.query('INSERT INTO xpert_project(id,"tenantId","organizationId","ownerId") VALUES($1,$2,$3,$4)', [
            foreignProject,
            tenantId,
            randomUUID(),
            sender
        ])
        await db.query(
            'INSERT INTO xpert_project_membership("tenantId","organizationId","projectId","userId",role) VALUES($1,$2,$3,$4,$5),($1,$2,$3,$6,$7)',
            [tenantId, organizationId, project, sender, 'editor', projectManager, 'manager']
        )
        const config: OutboxRule = {
            ...rule,
            scope: 'project',
            triggers: [{ kind: 'project_role', role: 'owner' }],
            recipients: [
                { target: { kind: 'role', id: platformRole }, channels: null },
                { target: { kind: 'project_members' }, channels: null },
                { target: { kind: 'project_role', role: 'manager' }, channels: null }
            ]
        }
        const catalog = mod.get(OutboxCatalog)
        const adminContext = host()
        const preview = await run(manager, () =>
            api.action(adminContext, 'preview', {
                key: 'project_roles',
                version: 0,
                rule: config,
                previewProjectId: project
            })
        )
        expect(preview).toMatchObject({ recipients: 3, projectRecipients: 2, fixedRecipients: 2 })
        await expect(
            run(manager, () => api.action(adminContext, 'preview', { key: 'project_roles', version: 0, rule: config }))
        ).rejects.toMatchObject({ status: 400 })
        await expect(
            run(manager, () =>
                api.action(adminContext, 'preview', {
                    key: 'project_roles',
                    version: 0,
                    rule: config,
                    previewProjectId: foreignProject
                })
            )
        ).rejects.toMatchObject({ status: 403 })
        await expect(save('project_roles', 0, config)).resolves.toMatchObject({ version: 1 })
        await run(manager, () =>
            api.action(adminContext, 'publish', {
                key: 'project_roles',
                version: 1,
                rule: config,
                previewProjectId: project
            })
        )
        const routed = mod.get(RoutedOutbox)
        expect(await catalog.active(actor, assistantId)).toEqual(
            expect.arrayContaining([expect.objectContaining({ key: 'project_roles', published: 2 })])
        )
        expect(await catalog.member({ ...actor, userId: sender }, db.manager, project)).toMatchObject({
            projectRole: 'owner'
        })
        await expect(
            run(sender, () =>
                routed.selections({
                    ...actor,
                    assistantId,
                    projectId: project,
                    conversationId: chat.conversationId
                })
            )
        ).resolves.toEqual([expect.objectContaining({ key: 'project_roles' })])
        await expect(
            run(recipient, () =>
                routed.selections({
                    ...actor,
                    userId: recipient,
                    assistantId,
                    projectId: project,
                    conversationId: chat.conversationId
                })
            )
        ).resolves.toEqual([])
        const outsideProject = await run(sender, () =>
            routed.selections({ ...actor, assistantId, conversationId: chat.conversationId })
        )
        expect(outsideProject.some((choice) => choice.key === 'project_roles')).toBe(false)

        const projectMember = await catalog.member({ ...actor, userId: projectManager }, db.manager, project)
        expect(projectMember).toMatchObject({ id: projectManager, roleId: platformRole, projectRole: 'manager' })
        expect(await catalog.member({ ...actor, userId: foreignMember }, db.manager, project)).toBeUndefined()
        const targets = await catalog.resolve(db.manager, { ...actor, projectId: project }, config)
        expect(targets.map((target) => target.userId)).toEqual([projectEditor, projectManager, sender].sort())
        expect(new Set(targets.map((target) => target.userId)).size).toBe(3)
    })

    it('permits project-scoped drafts without persisting a sample project', async () => {
        const projectConfig: OutboxRule = {
            ...rule,
            scope: 'project',
            triggers: [{ kind: 'project_members' }],
            recipients: [{ target: { kind: 'project_members' }, channels: null }]
        }
        const result = await save('project_draft', 0, projectConfig)
        expect(result).toMatchObject({ version: 1 })
        const saved = await db.manager.findOneByOrFail(OutboxType, { key: 'project_draft' })
        expect(saved.draft).toMatchObject({ scope: 'project' })
        expect(JSON.stringify(saved.draft)).not.toContain('previewProjectId')
    })
})
