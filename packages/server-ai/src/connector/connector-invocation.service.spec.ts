import { BadRequestException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common'
import {
    ConnectorInvocationRuntimeCapability,
    RequestContext,
    ConnectorRuntimeCapability,
    ConnectorRuntimeFactoryCapability,
    type ConnectorBackgroundAssistantContext
} from '@xpert-ai/plugin-sdk'
import { getConnectorMiddlewareScope } from '../shared/agent/connector-runtime'
import {
    TENANT_ID,
    ORG_ID,
    USER_ID,
    PROJECT_ID,
    OTHER_PROJECT_ID,
    WORKSPACE_ID,
    APP_WORKSPACE_ID,
    XPERT_ID,
    read,
    send,
    principal,
    mailNode,
    graph,
    interactive,
    projectBinding,
    makeBinding,
    createHarness,
    useInvocationHarness
} from './connector-invocation.test-fixture'

describe('ConnectorInvocationRuntimeService', () => {
    useInvocationHarness()

    it('exposes platform.connector.invocation capability ID and runs mail operations end-to-end without leaking credentials', async () => {
        const appBinding = makeBinding({
            id: 'app-mail-binding',
            scopeType: 'workspace',
            workspaceId: APP_WORKSPACE_ID
        })
        const harness = await createHarness({ bindings: [appBinding] })

        const api = harness.scoped({ ...interactive(), viewHost: { type: 'agent', id: XPERT_ID } })
        const listed = await api.listOperations({ provider: 'mail' })
        expect(ConnectorInvocationRuntimeCapability.id).toBe('platform.connector.invocation')
        expect(listed.bindingId).toBe('app-mail-binding')
        expect(listed.operations.map((item) => item.name)).toEqual([
            'fetchIncrementalMessages',
            'downloadAttachmentBuffer',
            'listFolders',
            'markRead',
            'sendEmail'
        ])

        const fetched = await api.invoke<{ messages: Array<{ uid: number }>; nextCursor: string }>({
            provider: 'mail',
            operation: 'fetchIncrementalMessages',
            input: { folder: 'INBOX' }
        })
        expect(fetched).toEqual({
            connectorId: listed.bindingId,
            connectorVersion: listed.connectorVersion,
            bindingId: 'app-mail-binding',
            provider: 'mail',
            operation: 'fetchIncrementalMessages',
            effect: 'read',
            output: {
                messages: [{ uid: 101, subject: 'Candidate Resume', from: 'alice@example.com' }],
                nextCursor: '101'
            }
        })
        expect(JSON.stringify(fetched)).not.toContain('SUPER_SECRET_PASSWORD_123')
        expect(JSON.stringify(fetched)).not.toContain('credentials')

        const attachment = await api.invoke({
            provider: 'mail',
            operation: 'downloadAttachmentBuffer',
            input: { uid: 101 }
        })
        expect(attachment.output).toMatchObject({ filename: 'resume.pdf', uid: 101 })

        const sent = await api.invoke({
            provider: 'mail',
            operation: 'sendEmail',
            input: { to: 'candidate@example.com', subject: 'Interview Invite' }
        })
        expect(sent).toMatchObject({
            bindingId: 'app-mail-binding',
            operation: 'sendEmail',
            effect: 'external_send',
            output: { messageId: '<msg-1@acme.com>', to: 'candidate@example.com' }
        })

        expect(harness.mail.receivedContexts[0].credentials).toMatchObject({
            imapPass: 'SUPER_SECRET_PASSWORD_123'
        })
        expect(harness.audits).toHaveLength(3)
        expect(harness.audits.every((entry) => entry.outcome === 'resolved' && entry.actorUserId === USER_ID)).toBe(
            true
        )
    })

    it('denies both unscoped operations and never exposes the host scope factory on the root', async () => {
        const { root, scoped } = await createHarness()
        expect(root).not.toHaveProperty('createScopedApi')
        await expect(root.invoke(read)).rejects.toMatchObject({
            status: 403,
            response: { code: 'unscoped_invocation_forbidden' }
        })
        await expect(root.listOperations(read)).rejects.toThrow('unscoped_invocation_forbidden')
        expect(() => scoped().forBackgroundAssistant(principal)).toThrow(ForbiddenException)
    })

    it('does not accept grants from a plugin-assembled scope', async () => {
        const f = await createHarness({ bindings: [projectBinding()] })
        const runtime = f.runtime.createScopedApi(interactive(), undefined, undefined, 'plugin')
        await expect(runtime.capabilities.require(ConnectorInvocationRuntimeCapability).invoke(send)).rejects.toThrow(
            ForbiddenException
        )
        expect(f.queries.execute).not.toHaveBeenCalled()
        expect(f.connectors.resolveSharedConnectorCredential).not.toHaveBeenCalled()
        expect(f.legacyFactory.createScopedApi).toHaveBeenCalledWith({})
        const legacy = runtime.capabilities.require(ConnectorRuntimeCapability)
        await expect(legacy.getConnectorCredential({ provider: 'mail' })).rejects.toThrow(ForbiddenException)
        await expect(legacy.getConnector({ bindingId: 'project-mail' })).rejects.toThrow(ForbiddenException)
        expect(f.connectorRepository.findOne).not.toHaveBeenCalled()
        expect(f.connectorRepository.find).not.toHaveBeenCalled()
        expect(runtime.capabilities.get(ConnectorRuntimeFactoryCapability)).toBeUndefined()
        expect(runtime.capabilities.has('platform.connector.factory')).toBe(false)
        expect(() => runtime.capabilities.require('platform.connector.factory')).toThrow()
        jest.spyOn(f.legacyFactory, 'getRuntimeConnectorCredentialForScope').mockResolvedValueOnce({
            connectorId: 'project-mail',
            bindingId: 'project-mail',
            scope: { type: 'project', projectId: PROJECT_ID },
            authorizationMode: 'shared',
            provider: 'mail',
            authMethodId: 'imap_smtp',
            credentials: { token: 'scoped' }
        })
        const host = f.runtime.createScopedApi(interactive())
        expect(f.legacyFactory.createScopedApi).toHaveBeenLastCalledWith(
            expect.objectContaining({ tenantId: TENANT_ID })
        )
        expect(host.capabilities.get(ConnectorRuntimeFactoryCapability)).toBeUndefined()
        await expect(
            host.capabilities.require(ConnectorRuntimeCapability).getConnectorCredential({ provider: 'mail' })
        ).resolves.toMatchObject({ credentials: { token: 'scoped' } })
    })

    it.each([true, false])('allows only-run users to invoke all graph effects (project=%s)', async (inProject) => {
        const f = await createHarness({ bindings: [projectBinding(), makeBinding({ workspaceId: WORKSPACE_ID })] })
        f.workspaceAccessService.assertCanRead.mockRejectedValue(new ForbiddenException())
        f.workspaceAccessService.assertCanWrite.mockRejectedValue(new ForbiddenException())
        f.projectAccessService.assertCanEdit.mockRejectedValue(new ForbiddenException())
        const api = f.scoped({ ...interactive(), projectId: inProject ? PROJECT_ID : null })
        await expect(api.invoke(read)).resolves.toMatchObject({ effect: 'read', output: ['INBOX'] })
        await expect(api.invoke({ ...read, operation: 'markRead' })).resolves.toMatchObject({ effect: 'write' })
        await expect(api.invoke(send)).resolves.toMatchObject({ effect: 'external_send' })
        expect(f.queries.execute).toHaveBeenCalledTimes(3)
        expect(f.queries.execute).toHaveBeenCalledWith(
            expect.objectContaining({ xpertId: XPERT_ID, relations: ['workspace', 'agent'] })
        )
        if (inProject) {
            expect(f.projectAccessService.assertCanUseXpert).toHaveBeenCalledWith(PROJECT_ID, XPERT_ID)
            expect(f.projectAccessService.assertCanRead).toHaveBeenCalledTimes(3)
        } else {
            expect(f.workspaceAccessService.assertCanRun).toHaveBeenCalledWith(WORKSPACE_ID)
        }
        expect(f.workspaceAccessService.assertCanWrite).not.toHaveBeenCalled()
        expect(f.projectAccessService.assertCanEdit).not.toHaveBeenCalled()
    })

    it('resolves project, Assistant workspace and installation defaults in order on both paths', async () => {
        const installation = makeBinding({ id: 'app' })
        const workspace = makeBinding({ id: 'assistant', workspaceId: WORKSPACE_ID })
        const project = projectBinding()
        const bindings = [installation, workspace, project]
        const f = await createHarness({ bindings })
        const apis = [f.scoped(), f.root.forBackgroundAssistant(principal)]
        for (const candidate of [project, workspace, installation]) {
            for (const api of apis) {
                expect((await api.listOperations(read)).bindingId).toBe(candidate.id)
                expect((await api.invoke(read)).bindingId).toBe(candidate.id)
            }
            bindings.pop()
        }
    })

    it('denies a supervision Assistant even when the project has an active shared binding', async () => {
        const binding = projectBinding()
        const f = await createHarness({ bindings: [binding] })
        const api = f.scoped(interactive([]))
        await expect(api.listOperations(read)).rejects.toThrow(ForbiddenException)
        await expect(api.invoke(send)).rejects.toThrow(ForbiddenException)
        await expect(api.invoke({ ...send, bindingId: binding.id })).rejects.toThrow(ForbiddenException)
        expect(f.audits).toHaveLength(3)
        for (const entry of f.audits)
            expect(entry).toMatchObject({
                binding,
                actorUserId: USER_ID,
                xpertId: XPERT_ID,
                outcome: 'denied',
                errorCode: 'assistant_connector_not_granted'
            })
        expect(f.connectors.resolveSharedConnectorCredential).not.toHaveBeenCalled()
        expect(f.mail.operations.invoke).not.toHaveBeenCalled()
    })

    it('isolates the graph snapshot and filters programmatic effects without sharing grants across calls', async () => {
        const f = await createHarness({ bindings: [projectBinding()] })
        const scope = interactive([mailNode({ exposeTools: false, allowedEffects: ['read'] })])
        const api = f.scoped(scope)
        scope.connectorEffectGrants['provider:mail'].push('external_send')
        scope.connectorProviders.length = 0
        const listed = await api.listOperations(read)
        expect(listed.operations.map((op) => op.name)).toEqual([
            'fetchIncrementalMessages',
            'downloadAttachmentBuffer',
            'listFolders'
        ])
        await expect(api.invoke(read)).resolves.toMatchObject({ output: ['INBOX'] })
        await expect(api.invoke({ ...send, allowedEffects: ['external_send'] })).rejects.toThrow(ForbiddenException)
        expect(f.audits.at(-1)).toMatchObject({ outcome: 'denied', errorCode: 'assistant_effect_not_granted' })
        expect(f.connectors.resolveSharedConnectorCredential).toHaveBeenCalledTimes(1)
        await expect(f.scoped().invoke(send)).resolves.toMatchObject({ effect: 'external_send' })
    })

    it('keeps pins exact, honors zero effects and denies ambiguous implicit pins', async () => {
        const binding = makeBinding({ id: 'pinned' })
        const project = projectBinding()
        const f = await createHarness({ bindings: [binding, project] })
        f.xpert.graph = graph([mailNode({ connectorId: binding.id })])
        const api = f.scoped(interactive([mailNode({ connectorId: binding.id, allowedEffects: [] })]))
        await expect(api.listOperations(read)).resolves.toMatchObject({ bindingId: 'pinned', operations: [] })
        await expect(api.invoke(read)).rejects.toThrow(ForbiddenException)
        expect(f.audits.at(-1)).toMatchObject({ errorCode: 'assistant_effect_not_granted' })
        await expect(api.invoke({ ...read, bindingId: project.id })).rejects.toThrow(ForbiddenException)
        expect(f.audits.at(-1)).toMatchObject({ errorCode: 'assistant_connector_not_granted' })
        const ambiguous = f.scoped({ ...interactive([]), connectorBindingIds: [binding.id, project.id] })
        await expect(ambiguous.invoke(read)).rejects.toThrow(ForbiddenException)
        expect(f.connectors.resolveSharedConnectorCredential).not.toHaveBeenCalled()
        const pinned = f.scoped(interactive([mailNode({ connectorId: binding.id })]))
        await expect(pinned.invoke(read)).resolves.toMatchObject({ bindingId: 'pinned' })
        f.xpert.graph = graph([mailNode()])
        await expect(f.scoped().invoke({ ...read, bindingId: binding.id })).resolves.toMatchObject({
            bindingId: 'pinned'
        })
    })

    it('narrows caller effects on both listing and execution', async () => {
        const f = await createHarness({ bindings: [projectBinding()] })
        const api = f.scoped()
        const result = await api.listOperations(read, { allowedEffects: ['write'] })
        expect(result.operations.map(({ name }) => name)).toEqual(['markRead'])
        await expect(api.invoke({ ...send, allowedEffects: [] })).rejects.toThrow(ForbiddenException)
        expect(f.audits.at(-1)).toMatchObject({ errorCode: 'effect_not_allowed' })
        expect(f.connectors.resolveSharedConnectorCredential).not.toHaveBeenCalled()
    })

    it.each([{ tenantId: 'other' }, { organizationId: null }, { userId: 'other' }, { xpertId: ' ' }])(
        'rejects stale or missing identity %j before lookup',
        async (identity) => {
            const f = await createHarness({ bindings: [projectBinding()] })
            await expect(f.scoped({ ...interactive(), ...identity }).invoke(read)).rejects.toThrow(ForbiddenException)
            expect(f.queries.execute).not.toHaveBeenCalled()
        }
    )

    it('rechecks human access and organization before operations on a retained scope', async () => {
        const f = await createHarness({ bindings: [projectBinding()] })
        const api = f.scoped()
        await api.listOperations(read)
        f.projectAccessService.assertCanUseXpert.mockRejectedValueOnce(new ForbiddenException())
        await expect(api.invoke(read)).rejects.toThrow(ForbiddenException)
        f.project.organizationId = 'other'
        await expect(api.invoke(read)).rejects.toThrow(ForbiddenException)
        f.project.organizationId = ORG_ID
        f.xpert.tenantId = 'other'
        await expect(api.invoke(read)).rejects.toThrow(ForbiddenException)
        f.queries.execute.mockRejectedValueOnce(new ForbiddenException())
        await expect(api.invoke(read)).rejects.toThrow(ForbiddenException)
        expect(f.connectors.resolveSharedConnectorCredential).not.toHaveBeenCalled()
    })

    it('denies foreign or mismatched explicit bindings even with a provider grant', async () => {
        const bindings = [
            makeBinding({ id: 'tenant', tenantId: 'other' }),
            makeBinding({ id: 'org', organizationId: 'other' }),
            makeBinding({ ...projectBinding(), id: 'project', projectId: OTHER_PROJECT_ID }),
            makeBinding({ id: 'workspace', workspaceId: 'other' }),
            makeBinding({ id: 'provider', provider: 'other' })
        ]
        const f = await createHarness({ bindings })
        for (const api of [f.scoped(), f.root.forBackgroundAssistant(principal)]) {
            for (const { id } of bindings) {
                await expect(api.invoke({ ...read, bindingId: id })).rejects.toThrow(ForbiddenException)
            }
        }
        expect(f.audits.at(-1)).toMatchObject({ errorCode: 'binding_scope_mismatch' })
        expect(f.connectors.resolveSharedConnectorCredential).not.toHaveBeenCalled()
    })

    it.each(['interactive', 'background'])('locks the effective binding across reads and sends (%s)', async (mode) => {
        const app = makeBinding({ id: 'app-7' })
        const project = projectBinding()
        const bindings = [app]
        const f = await createHarness({ bindings })
        const api = mode === 'interactive' ? f.scoped() : f.root.forBackgroundAssistant(principal)
        const first = await api.listOperations(read)
        expect(first.connectorId).toBe(app.id)
        expect(first.connectorVersion).toMatch(/^[0-9a-f]{64}$/)
        expect(JSON.stringify(first)).not.toContain(app.credentialCiphertext)
        const expected = { expectedConnectorId: first.connectorId, expectedConnectorVersion: first.connectorVersion }
        const changed = {
            status: 409,
            code: 'connector_binding_changed',
            response: { code: 'connector_binding_changed' }
        }
        await expect(api.invoke({ ...read, ...expected })).resolves.toMatchObject({ connectorId: app.id })
        bindings.push(project)
        await expect(api.invoke({ ...read, ...expected })).rejects.toMatchObject(changed)
        await expect(api.listOperations({ ...read, ...expected })).rejects.toMatchObject(changed)
        const sent = await api.invoke({ ...send, expectedConnectorId: project.id })
        bindings.pop()
        await expect(api.invoke({ ...send, expectedConnectorId: sent.connectorId })).rejects.toMatchObject(changed)
        app.credentialCiphertext = 'new-encrypted-account'
        await expect(api.invoke({ ...send, ...expected })).rejects.toMatchObject(changed)
        expect(f.mail.operations.invoke).toHaveBeenCalledTimes(2)
        expect(f.connectors.resolveSharedConnectorCredential).toHaveBeenCalledTimes(2)
        await expect(api.invoke(send)).resolves.toMatchObject({ connectorId: app.id })
        bindings.pop()
        await expect(api.invoke({ ...send, ...expected })).rejects.toMatchObject(changed)
        await expect(api.invoke({ ...send, ...expected, bindingId: app.id })).rejects.toMatchObject(changed)
        await expect(api.listOperations(read)).rejects.toMatchObject({ status: 404, code: 'not_configured' })
        expect(f.mail.operations.invoke).toHaveBeenCalledTimes(3)
    })

    it('stops an expected action if its project override disappears during credential projection', async () => {
        const project = projectBinding()
        const bindings = [makeBinding({}), project]
        const f = await createHarness({ bindings })
        const api = f.scoped()
        const projectCredentials = f.connectors.resolveSharedConnectorCredential.getMockImplementation()
        if (!projectCredentials) throw new Error('Missing test credential projection')
        f.connectors.resolveSharedConnectorCredential.mockImplementationOnce(async (selected) => {
            bindings.pop()
            return projectCredentials(selected)
        })
        await expect(api.invoke({ ...send, expectedConnectorId: project.id })).rejects.toMatchObject({
            status: 409,
            code: 'connector_binding_changed'
        })
        expect(f.mail.operations.invoke).not.toHaveBeenCalled()
    })

    it('never lets an identity expectation bypass effect or project authorization', async () => {
        const bindings = [projectBinding()]
        const f = await createHarness({ bindings })
        const api = f.scoped(interactive([mailNode({ allowedEffects: ['read'] })]))
        const locked = { ...send, expectedConnectorId: 'another' }
        await expect(api.invoke(locked)).rejects.toThrow(ForbiddenException)
        bindings.pop()
        await expect(api.invoke(locked)).rejects.toThrow(ForbiddenException)
        f.projectAccessService.assertCanRead.mockRejectedValueOnce(new ForbiddenException())
        await expect(api.invoke({ ...read, expectedConnectorId: 'another' })).rejects.toThrow(ForbiddenException)
        expect(f.connectors.resolveSharedConnectorCredential).not.toHaveBeenCalled()
    })

    it('separates authentication failure from removal and never falls back to an app', async () => {
        const project = projectBinding()
        const f = await createHarness({ bindings: [project, makeBinding({})] })
        const api = f.scoped()
        const { connectorId, connectorVersion } = await api.listOperations(read)
        project.status = 'error'
        project.credentialCiphertext = null
        const request = { ...read, expectedConnectorId: connectorId, expectedConnectorVersion: connectorVersion }
        await expect(api.listOperations(read)).rejects.toMatchObject({ status: 400, code: 'binding_unhealthy' })
        await expect(api.invoke(request)).rejects.toMatchObject({ response: { code: 'binding_unhealthy' } })
        expect(f.connectors.resolveSharedConnectorCredential).not.toHaveBeenCalled()
    })

    it.each(['MAIL_AUTH_FAILED', 'MAIL_CONNECTION_TIMEOUT', 'MAIL_SEND_FAILED', 'MAIL_SEND_REJECTED'])(
        'forwards %s without endpoint, stack, or cause',
        async (code) => {
            const f = await createHarness({ bindings: [projectBinding()] })
            const original = Object.assign(new Error('smtp.internal:587 127.0.0.1:1612 password'), { code })
            jest.mocked(f.mail.operations.invoke).mockRejectedValueOnce(original)
            const error = await f
                .scoped()
                .invoke(send)
                .catch((failure: unknown) => failure)
            expect(error).toMatchObject({ code })
            expect(String(error)).not.toMatch(/smtp.internal|127.0.0.1|password/)
            expect(JSON.stringify(error)).not.toContain('smtp.internal')
            expect(f.audits.at(-1)).toMatchObject({ errorCode: code })
            expect(f.mail.operations.invoke).toHaveBeenCalledTimes(1)
        }
    )

    it('rejects undeclared operations before credential resolution', async () => {
        const f = await createHarness({ bindings: [projectBinding()] })
        await expect(f.scoped().invoke({ ...read, operation: 'deleteAllMailboxes' })).rejects.toThrow(
            BadRequestException
        )
        expect(f.audits.at(-1)).toMatchObject({ outcome: 'denied', errorCode: 'operation_not_declared' })
        expect(f.connectors.resolveSharedConnectorCredential).not.toHaveBeenCalled()
    })

    it('revalidates the current project Assistant and graph without an interactive actor', async () => {
        const f = await createHarness({ bindings: [projectBinding()] })
        jest.spyOn(RequestContext, 'currentTenantId').mockImplementation(() => {
            throw new Error('Unexpected tenant')
        })
        jest.spyOn(RequestContext, 'currentUserId').mockImplementation(() => {
            throw new Error('Unexpected user')
        })
        jest.spyOn(RequestContext, 'getOrganizationId').mockImplementation(() => {
            throw new Error('Unexpected organization')
        })
        const api = f.root.forBackgroundAssistant({
            ...principal,
            xpertId: 'older-version',
            initiatedByUserId: USER_ID
        })
        f.projectXpertBindingService.resolveCurrentById.mockResolvedValue(f.xpert)
        await expect(api.invoke(send)).resolves.toMatchObject({ effect: 'external_send' })
        expect(f.audits.at(-1)).toMatchObject({ outcome: 'resolved', actorUserId: USER_ID, xpertId: XPERT_ID })
        f.xpert.graph.connections = []
        await expect(api.invoke(read)).rejects.toThrow(ForbiddenException)
        expect(f.audits.at(-1)).toMatchObject({
            outcome: 'denied',
            errorCode: 'assistant_connector_not_granted',
            xpertId: XPERT_ID
        })
        f.xpert.graph = graph([mailNode()])
        f.projectXpertBindingService.contains.mockReturnValue(false)
        await expect(api.invoke(read)).rejects.toThrow(ForbiddenException)
        f.projectXpertBindingService.contains.mockReturnValue(true)
        f.project.status = 'archived'
        await expect(api.invoke(read)).rejects.toThrow(ForbiddenException)
        expect(f.queries.execute).not.toHaveBeenCalled()
        expect(f.connectors.resolveSharedConnectorCredential).toHaveBeenCalledTimes(1)
    })

    it('intersects background job, graph and individual call limits and snapshots the job', async () => {
        const f = await createHarness({ bindings: [projectBinding()] })
        f.xpert.graph = graph([mailNode({ exposeTools: false, allowedEffects: ['read', 'write'] })])
        const job: ConnectorBackgroundAssistantContext = { ...principal, allowedEffects: ['read'] }
        const api = f.root.forBackgroundAssistant(job)
        job.allowedEffects = ['external_send', 'write']
        job.xpertId = 'other'
        await expect(api.invoke(read)).resolves.toMatchObject({ output: ['INBOX'] })
        expect(f.audits.at(-1)).toMatchObject({ outcome: 'resolved', actorUserId: null })
        await expect(api.listOperations(read, { allowedEffects: ['write'] })).resolves.toMatchObject({ operations: [] })
        await expect(api.invoke(send)).rejects.toThrow(ForbiddenException)
        expect(f.audits.at(-1)).toMatchObject({ errorCode: 'assistant_effect_not_granted' })
        await expect(api.invoke({ ...read, operation: 'markRead' })).rejects.toThrow(ForbiddenException)
        expect(f.audits.at(-1)).toMatchObject({ errorCode: 'effect_not_allowed' })
        await expect(api.invoke({ ...read, allowedEffects: [] })).rejects.toThrow(ForbiddenException)
        expect(f.audits.at(-1)).toMatchObject({ errorCode: 'effect_not_allowed' })
    })

    it.each(['jobSource', 'tenantId', 'xpertId'])('requires background %s', async (key) => {
        const { root } = await createHarness()
        expect(() => root.forBackgroundAssistant({ ...principal, [key]: ' ' })).toThrow(ForbiddenException)
    })

    it('loads the persisted agent and requires its active workspace outside a project', async () => {
        const binding = makeBinding({ workspaceId: WORKSPACE_ID })
        const f = await createHarness({ bindings: [binding] })
        const job = { ...principal, workspaceId: WORKSPACE_ID, projectId: null }
        const api = f.root.forBackgroundAssistant(job)
        await expect(api.invoke(read)).resolves.toMatchObject({ bindingId: binding.id })
        expect(f.projectXpertBindingService.resolveCurrentById).toHaveBeenCalledWith(XPERT_ID, {
            tenantId: TENANT_ID,
            organizationId: ORG_ID
        })
        f.projectXpertBindingService.resolveCurrentById.mockResolvedValueOnce(null)
        await expect(api.invoke(read)).rejects.toThrow(ForbiddenException)
        f.xpert.graph.connections = []
        await expect(api.invoke(read)).rejects.toThrow(ForbiddenException)
        f.xpert.graph = graph([mailNode()])
        await expect(
            f.root.forBackgroundAssistant({ ...job, workspaceId: APP_WORKSPACE_ID }).invoke(send)
        ).rejects.toThrow(ForbiddenException)
        f.workspaces.find((workspace) => workspace.id === WORKSPACE_ID).status = 'archived'
        await expect(api.invoke(read)).rejects.toThrow(ForbiddenException)
        expect(f.connectors.resolveSharedConnectorCredential).toHaveBeenCalledTimes(1)
    })

    it.each([
        {
            binding: makeBinding({ authorizationMode: 'personal' }),
            error: ForbiddenException,
            code: 'personal_connector_forbidden'
        },
        { binding: makeBinding({ status: 'expired' }), error: BadRequestException, code: 'binding_unhealthy' },
        {
            binding: makeBinding({ credentialCiphertext: null }),
            error: BadRequestException,
            code: 'binding_unhealthy'
        }
    ])('rejects $code before resolving credentials', async ({ binding, error, code }) => {
        const f = await createHarness({ bindings: [binding] })
        for (const api of [f.scoped(), f.root.forBackgroundAssistant(principal)]) {
            await expect(api.invoke(read)).rejects.toThrow(error)
            await expect(api.invoke({ ...read, bindingId: binding.id })).rejects.toThrow(error)
        }
        expect(f.audits).toHaveLength(4)
        for (const audit of f.audits) expect(audit).toMatchObject({ outcome: 'denied', errorCode: code })
        expect(f.connectors.resolveSharedConnectorCredential).not.toHaveBeenCalled()
    })

    it('never turns selected chat bindings into programmatic grants', async () => {
        const binding = projectBinding()
        const f = await createHarness({ bindings: [binding] })
        for (const nodes of [[], [mailNode({ allowedEffects: ['read'] })], [mailNode({ allowedEffects: [] })]]) {
            const selection = getConnectorMiddlewareScope(nodes, [{ provider: 'mail', bindingId: binding.id }])
            const api = f.scoped({ ...interactive(), ...selection, connectorBindingIds: [binding.id] })
            await expect(api.invoke(send)).rejects.toThrow(ForbiddenException)
            await expect(api.invoke({ ...send, bindingId: binding.id, operation: 'markRead' })).rejects.toThrow(
                ForbiddenException
            )
            if (!nodes.length) await expect(api.listOperations(read)).rejects.toThrow(ForbiddenException)
            else expect((await api.listOperations(read)).operations.every(({ effect }) => effect === 'read')).toBe(true)
        }
        await expect(f.scoped({ ...interactive(), connectorEffectGrants: {} }).invoke(send)).rejects.toThrow(
            ForbiddenException
        )
        expect(f.connectors.resolveSharedConnectorCredential).not.toHaveBeenCalled()
    })

    it('checks the declared provider of a graph pin on both paths before projection', async () => {
        const binding = projectBinding()
        const f = await createHarness({ bindings: [binding] })
        const nodes = [mailNode({ provider: 'different', connectorId: binding.id })]
        f.xpert.graph = graph(nodes)
        for (const api of [f.scoped(interactive(nodes)), f.root.forBackgroundAssistant(principal)]) {
            await expect(api.listOperations(read)).rejects.toThrow(ForbiddenException)
            await expect(api.invoke({ ...send, bindingId: binding.id })).rejects.toThrow(ForbiddenException)
        }
        expect(f.connectors.resolveSharedConnectorCredential).not.toHaveBeenCalled()
    })

    it('intersects retained scopes with current published effects and rejects removed nodes', async () => {
        const f = await createHarness({ bindings: [projectBinding()] })
        const api = f.scoped()
        f.xpert.graph = graph([mailNode({ allowedEffects: ['read'] })])
        await expect(api.invoke(send)).rejects.toThrow(ForbiddenException)
        await expect(api.invoke(read)).resolves.toMatchObject({ effect: 'read' })
        f.xpert.graph.connections = []
        await expect(api.listOperations(read)).rejects.toThrow(ForbiddenException)
        await expect(f.scoped({ ...interactive(), workspaceId: 'foreign' }).invoke(read)).rejects.toThrow(
            ForbiddenException
        )
        f.xpert.latest = false
        await expect(api.invoke(read)).rejects.toThrow(ForbiddenException)
    })

    it('allows only the authorized draft workspace, with no project or installation fallback', async () => {
        const ws = makeBinding({ workspaceId: WORKSPACE_ID })
        const f = await createHarness({ bindings: [projectBinding(), ws, makeBinding({ id: 'app' })] })
        const api = f.runtime
            .createScopedApi(
                {
                    ...interactive(),
                    workspaceId: WORKSPACE_ID,
                    viewHost: { type: 'agent', id: XPERT_ID }
                },
                {
                    feature: 'preview',
                    projectAccess: null,
                    draftConnectors: getConnectorMiddlewareScope([mailNode({ allowedEffects: ['read'] })], [])
                }
            )
            .capabilities.require(ConnectorInvocationRuntimeCapability)
        await expect(api.invoke(read)).resolves.toMatchObject({ bindingId: ws.id })
        await expect(api.invoke(send)).rejects.toThrow(ForbiddenException)
        await expect(api.invoke({ ...read, bindingId: 'app' })).rejects.toThrow(ForbiddenException)
        expect(f.queries.execute).not.toHaveBeenCalled()
    })

    it.each(['pending', 'expired', 'disconnected', 'error', 'personal', 'no_ciphertext'] as const)(
        'blocks fallback for a %s project binding until deleted',
        async (state) => {
            const project = projectBinding()
            const bindings = [makeBinding({ id: 'app' }), project]
            const f = await createHarness({ bindings })
            const apis = [f.scoped(), f.root.forBackgroundAssistant(principal)]
            for (const api of apis) await expect(api.invoke(send)).resolves.toMatchObject({ bindingId: project.id })
            if (state === 'personal') project.authorizationMode = 'personal'
            else if (state === 'no_ciphertext') project.credentialCiphertext = null
            else project.status = state
            for (const api of apis) {
                const code = state === 'personal' ? 'personal_connector_forbidden' : 'binding_unhealthy'
                const denial = { status: state === 'personal' ? 403 : 400, response: { code } }
                await expect(api.invoke(send)).rejects.toMatchObject(denial)
                await expect(api.listOperations(read)).rejects.toMatchObject(denial)
                expect(f.audits.at(-1)).toMatchObject({ binding: project, outcome: 'denied', errorCode: code })
            }
            expect(f.mail.operations.invoke).toHaveBeenCalledTimes(2)
            bindings.pop()
            for (const api of apis) await expect(api.invoke(send)).resolves.toMatchObject({ bindingId: 'app' })
        }
    )

    it('allows only ready, managed installation bindings for a linked Assistant or suite role', async () => {
        const app = makeBinding({ id: 'app' })
        const f = await createHarness({ bindings: [app] })
        const apis = [f.scoped(), f.root.forBackgroundAssistant(principal)]
        const denied = async () => {
            for (const api of apis) {
                await expect(api.invoke(read)).rejects.toThrow(NotFoundException)
                await expect(api.invoke({ ...read, bindingId: app.id })).rejects.toThrow(ForbiddenException)
            }
        }
        f.installation.status = 'configuring'
        await denied()
        f.installation.status = 'ready'
        f.installation.xpertId = 'other'
        await denied()
        f.installation.resourceRefs['role:mail'] = XPERT_ID
        for (const api of apis) await expect(api.invoke(read)).resolves.toMatchObject({ bindingId: app.id })
        f.installation.resourceRefs['connector:mail'] = 'other'
        await denied()
    })

    it('rejects malformed background actors and reuses the validated strategy for projection', async () => {
        const binding = projectBinding()
        const f = await createHarness({ bindings: [binding] })
        expect(() => f.root.forBackgroundAssistant({ ...principal, initiatedByUserId: 'invalid' })).toThrow(
            BadRequestException
        )
        expect(f.mail.operations.invoke).not.toHaveBeenCalled()
        await f.root.forBackgroundAssistant(principal).invoke(send)
        expect(f.connectorProviders.getRuntime).toHaveBeenCalledTimes(1)
        expect(f.connectors.resolveSharedConnectorCredential).toHaveBeenCalledWith(binding, f.mail.strategy)
    })

    it('isolates audit errors from completed sends and sanitized provider failures', async () => {
        const f = await createHarness({ bindings: [projectBinding()] })
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        f.connectors.recordSharedInvocationAudit.mockRejectedValue(new Error('private-database-details'))
        await expect(f.scoped().invoke(send)).resolves.toMatchObject({ output: { messageId: '<msg-1@acme.com>' } })
        const error = new Error('original')
        jest.mocked(f.mail.operations.invoke).mockRejectedValueOnce(error)
        await expect(f.scoped().invoke(send)).rejects.toMatchObject({ code: 'operation_failed' })
        expect(f.mail.operations.invoke).toHaveBeenCalledTimes(2)
        expect(warn).toHaveBeenCalledWith(
            expect.objectContaining({ event: 'connector_invocation_audit_failed', outcome: 'resolved' })
        )
        expect(JSON.stringify(warn.mock.calls)).not.toContain('private-database-details')
    })
})
