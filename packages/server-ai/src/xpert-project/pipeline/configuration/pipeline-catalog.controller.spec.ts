import { XpertProjectTypeService } from '../../services/project-type.service'
jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import * as serverConfig from '@xpert-ai/server-config'
import type { Request, Response, NextFunction } from 'express'
import { ForbiddenException, type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { z } from 'zod/v3'
import i18next from 'i18next'
import { RequestContext, ProjectPipelineContributionRegistry } from '@xpert-ai/plugin-sdk'
import {
    projectPipelineConfigurationSchema,
    projectPipelineConfigurationDeclarationSchema,
    type IUser,
    type IApiPrincipal
} from '@xpert-ai/contracts'
import { ProjectPipelineCatalogController } from './pipeline-catalog.controller'
import { ProjectPipelineCatalogService } from './pipeline-catalog.service'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { ProjectPipelineManagedStartService } from '../runtime/pipeline-managed-start.service'
import { ProjectPipelineAssistantBridgeService } from '../runtime/pipeline-assistant-bridge.service'
import { ProjectPipelineBindingsService } from './pipeline-bindings.service'
import { ProjectPipelineRuntimeBridgeService } from '../runtime/pipeline-runtime-bridge.service'
import { ProjectPluginRead } from '../../../agent-plugin/catalog/project-plugin-read'
import { ListAgentProjectAppsQuery, type InstalledProjectApp } from '../../../agent-plugin/projects/queries/index'
import { RetainAgentProjectAppCommand } from '../../../agent-plugin/projects/commands/index'
import {
    ListAgentPipelineTemplatesQuery,
    type InstalledPipelineTemplate
} from '../../../agent-plugin/pipeline-templates/queries/index'
import { writePipelineTemplateFixture } from '../../../agent-plugin/pipeline-templates/template-fixture'
import { parseAgentPlugin } from '../../../agent-plugin/packages/agent-plugin-parser'
import { parseProjectApp } from '../../../agent-plugin/projects/project-app-parser'
import { writeProjectAppFixture } from '../../../agent-plugin/projects/project-app-fixture'

describe('Pipeline catalog HTTP and scoped configuration boundary', () => {
    let app: INestApplication, base: string
    let installed: InstalledProjectApp
    let template: InstalledPipelineTemplate
    const listApps = jest.fn(),
        listTemplates = jest.fn()
    const queries = { execute: jest.fn() },
        commands = { execute: jest.fn() }
    const guards = { assertCanRead: jest.fn(), assertCanManage: jest.fn() }
    const access = { assertManage: jest.fn(), listReadable: jest.fn() },
        contributions = { listForActor: jest.fn() }
    const assistants = { eligible: jest.fn(), resolve: jest.fn(), candidate: jest.fn() },
        launch = { configure: jest.fn() }
    const runtimes = { resolve: jest.fn(), candidates: jest.fn() }
    const saved = { list: jest.fn() }
    const types = { installationFor: jest.fn() }
    const actor = { userId: 'user', tenantId: 'tenant', organizationId: 'organization' }
    const assistantId = randomUUID(),
        appointmentId = randomUUID(),
        otherAppointmentId = randomUUID()
    const runtimeSelection = { bindingId: randomUUID(), workspaceId: randomUUID() }
    const proposal = z
        .object({ template: z.unknown(), binding: z.unknown() })
        .parse(
            JSON.parse(
                readFileSync(
                    resolve(
                        __dirname,
                        '../../../../../../docs/plans/project-pipeline/code-review-pipeline.proposed.json'
                    ),
                    'utf8'
                )
            )
        )
    const configuration = projectPipelineConfigurationSchema.parse({ schemaVersion: 1, ...proposal })
    const contribution = {
        key: 'neutral',
        configurations: [configuration],
        descriptors: [],
        forms: [
            {
                templateRef: configuration.binding.templateRef,
                description: { en_US: 'Configurable example' },
                assistantSlots: ['correctness', 'security'].map((slot) => ({ slot, label: { en_US: slot } })),
                runtimeSlots: [{ slot: 'verifier', label: { en_US: 'Verifier' } }],
                parameters: [{ key: 'automaticRepair', type: 'boolean', label: { en_US: 'Automatic repair' } }]
            }
        ]
    }
    const input = () => ({
        requestId: randomUUID(),
        contributionKey: 'neutral',
        templateRef: configuration.binding.templateRef,
        appointmentIds: { correctness: appointmentId, security: appointmentId },
        runtimes: { verifier: runtimeSelection },
        parameters: { automaticRepair: false }
    })
    const post = (body: unknown) =>
        fetch(`${base}/configure`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        })
    beforeAll(async () => {
        await i18next.init({
            lng: 'en',
            resources: {
                en: { 'server-ai': JSON.parse(readFileSync(resolve(__dirname, '../../../i18n/en.json'), 'utf8')) }
            }
        })
        const root = await mkdtemp(resolve(tmpdir(), 'pipeline-catalog-'))
        try {
            await writeProjectAppFixture(root)
            installed = {
                packageName: 'example',
                reference: { bindingId: randomUUID(), version: '1', digest: 'a'.repeat(64), key: 'production' },
                app: await parseProjectApp(root, 'app/project.json')
            }
            await writePipelineTemplateFixture(root)
            const pkg = await parseAgentPlugin(root)
            template = {
                packageName: pkg.name,
                template: pkg.pipelineTemplates[0],
                reference: {
                    kind: 'pipeline_template',
                    bindingId: randomUUID(),
                    version: 'one',
                    digest: 'b'.repeat(64),
                    key: 'delivery',
                    contentDigest: pkg.pipelineTemplates[0].contentDigest
                }
            }
        } finally {
            await rm(root, { recursive: true, force: true })
        }
        const module = await Test.createTestingModule({
            controllers: [ProjectPipelineCatalogController],
            providers: [
                ProjectPipelineCatalogService,
                { provide: QueryBus, useValue: queries },
                { provide: CommandBus, useValue: commands },
                { provide: XpertProjectAccessService, useValue: guards },
                { provide: ProjectAccessRuntimeService, useValue: access },
                { provide: ProjectPipelineContributionRegistry, useValue: contributions },
                { provide: ProjectPipelineManagedStartService, useValue: launch },
                { provide: ProjectPipelineAssistantBridgeService, useValue: assistants },
                { provide: ProjectPipelineRuntimeBridgeService, useValue: runtimes },
                { provide: ProjectPipelineBindingsService, useValue: saved },
                { provide: XpertProjectTypeService, useValue: types }
            ]
        }).compile()
        app = module.createNestApplication({ logger: false })
        app.use((request: Request, _response: Response, next: NextFunction) => {
            request.user = { id: 'user', tenantId: 'tenant' }
            next()
        })
        await app.listen(0, '127.0.0.1')
        base = `${await app.getUrl()}/project/pipelines/catalog`
    })
    beforeEach(() => {
        jest.resetAllMocks()
        queries.execute.mockImplementation((query: object) =>
            query instanceof ListAgentPipelineTemplatesQuery ? listTemplates(query) : listApps(query)
        )
        listTemplates.mockResolvedValue([])
        listApps.mockResolvedValue([])
        saved.list.mockResolvedValue({ items: [], next: null })
        types.installationFor.mockResolvedValue({
            id: 'installation',
            pluginName: 'agent-plugin/example',
            templateId: 'agent-plugin/example/assistant'
        })
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: 'user', tenantId: 'tenant' } as IUser)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.userId)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(actor.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
        contributions.listForActor.mockReturnValue([contribution])
        const project = { ...configuration.template.projectTypes[0], canManage: true, assistantIds: [assistantId] }
        access.listReadable.mockResolvedValue([project])
        access.assertManage.mockResolvedValue(project)
        assistants.eligible.mockImplementation(async (_context, config: typeof configuration) =>
            config.binding.executorBindings?.assistant
                ? [{ xpertId: assistantId, roleKey: 'assistant', appointmentId: otherAppointmentId }]
                : [{ xpertId: assistantId, roleKey: 'reviewer', appointmentId }]
        )
        assistants.candidate.mockResolvedValue({ id: assistantId, name: 'Bound Assistant', publishedVersion: '1' })
        runtimes.candidates.mockResolvedValue([])
        launch.configure.mockResolvedValue({ bindingId: randomUUID(), revision: 1, definitionDigest: 'digest' })
    })
    const originalOptions = { ...serverConfig.getConfig().projectExecutionOptions }
    afterEach(() => {
        serverConfig.setConfig({ projectExecutionOptions: originalOptions })
        jest.restoreAllMocks()
    })
    afterAll(() => app.close())

    const newProject = () => ({
        id: 'project',
        applicationInstallationId: 'installation',
        ...installed.app.configuration.template.projectTypes[0]
    })
    const initialize = () =>
        app.get(ProjectPipelineCatalogService).configureApplicationDefaults(newProject(), [{ id: assistantId }])
    const selectApp = () => {
        listApps.mockResolvedValue([installed])
        access.assertManage.mockResolvedValue({
            ...installed.app.configuration.template.projectTypes[0],
            canManage: true
        })
    }
    it('does not infer missing provenance or choose among initial Assistants', async () => {
        const catalog = app.get(ProjectPipelineCatalogService)
        await expect(
            catalog.configureApplicationDefaults({ ...newProject(), applicationInstallationId: null }, [
                { id: assistantId }
            ])
        ).resolves.toEqual({ status: 'unchanged' })
        await expect(
            catalog.configureApplicationDefaults(newProject(), [{ id: assistantId }, { id: 'other' }])
        ).resolves.toEqual({ status: 'unchanged' })
        expect(types.installationFor).not.toHaveBeenCalled()
        expect(launch.configure).not.toHaveBeenCalled()
    })
    it('requires the captured installation to match the current Assistant and owner scope', async () => {
        types.installationFor.mockResolvedValueOnce({ id: 'another-installation' })
        await expect(initialize()).resolves.toEqual({ status: 'unchanged' })
        expect(types.installationFor).toHaveBeenCalledWith(
            installed.app.configuration.template.projectTypes[0],
            assistantId
        )
        expect(launch.configure).not.toHaveBeenCalled()
    })
    it('requires an explicit choice even for a single candidate', async () => {
        selectApp()
        await expect(initialize()).resolves.toEqual({ status: 'configuration_required' })
        expect(launch.configure).not.toHaveBeenCalled()
    })
    it('keeps any existing configuration without looking up newer package defaults', async () => {
        saved.list.mockResolvedValue({ items: [{ id: 'manual-binding' }], next: null })
        await expect(initialize()).resolves.toEqual({ status: 'configured' })
        expect(queries.execute).not.toHaveBeenCalled()
        expect(launch.configure).not.toHaveBeenCalled()
    })
    it('leaves ambiguous pipelines, unmatched templates and missing parameters for explicit configuration', async () => {
        selectApp()
        listApps.mockResolvedValue([installed, installed])
        await expect(initialize()).resolves.toEqual({ status: 'configuration_required' })
        listApps.mockResolvedValue([
            {
                ...installed,
                app: {
                    ...installed.app,
                    declaration: { ...installed.app.declaration, assistantTemplateKey: 'different' }
                }
            }
        ])
        await expect(initialize()).resolves.toEqual({ status: 'configuration_required' })
        listApps.mockResolvedValue([
            {
                ...installed,
                app: {
                    ...installed.app,
                    form: {
                        ...installed.app.form,
                        parameters: [{ key: 'required-choice', type: 'boolean', label: { en_US: 'Choice' } }]
                    }
                }
            }
        ])
        await expect(initialize()).resolves.toEqual({ status: 'configuration_required' })
        expect(launch.configure).not.toHaveBeenCalled()
    })
    it('rejects old, cross-role and caller-selected Assistant identities', async () => {
        const request = input()
        expect(
            (await post({ ...request, appointmentIds: { correctness: randomUUID(), security: appointmentId } })).status
        ).toBe(400)
        assistants.eligible.mockResolvedValueOnce([{ xpertId: assistantId, roleKey: 'writer', appointmentId }])
        expect((await post(request)).status).toBe(400)
        expect((await post({ ...request, assistants: { correctness: assistantId } })).status).toBe(400)
        expect(launch.configure).not.toHaveBeenCalled()
    })
    it('filters by persisted project type and rejects a mismatched save before resolving executors', async () => {
        const project = { applicationKey: 'sample:bom', projectTypeKey: 'case', canManage: true, assistantIds: [] }
        access.listReadable.mockResolvedValue([project])
        access.assertManage.mockResolvedValue(project)
        expect(await (await fetch(base)).json()).toMatchObject({ items: [] })
        expect((await post(input())).status).toBe(400)
        expect(launch.configure).not.toHaveBeenCalled()
        expect(assistants.resolve).not.toHaveBeenCalled()
        expect((await post({ ...input(), projectTypes: configuration.template.projectTypes })).status).toBe(400)
    })
    it('does not treat the same type key in a different application as a match', async () => {
        access.listReadable.mockResolvedValue([
            {
                ...configuration.template.projectTypes[0],
                applicationKey: 'another:app',
                canManage: true,
                assistantIds: []
            }
        ])
        expect(await (await fetch(base)).json()).toMatchObject({ items: [] })
    })
    it('returns only the actor-scoped catalog and currently runnable Project-bound Assistant choices', async () => {
        const response = await fetch(base)
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({
            canManage: true,
            items: [{ contributionKey: 'neutral', assistants: [{ id: assistantId, appointmentId }] }]
        })
        expect(guards.assertCanRead).toHaveBeenCalledWith('project')
        expect(contributions.listForActor).toHaveBeenCalledWith(actor)
        expect(assistants.candidate).toHaveBeenCalledWith({ projectId: 'project', actor }, assistantId)
    })

    it('discovers multiple file SOPs on an existing project and selects an exact historical source', async () => {
        const second = structuredClone(template)
        second.reference = { ...second.reference, bindingId: randomUUID(), key: 'audit' }
        second.template.configuration.template.key = 'agent-plugin:example:audit'
        second.template.configuration.binding.templateRef = 'agent-plugin:example:audit@1.0.0'
        second.template.form.templateRef = second.template.configuration.binding.templateRef
        const project = {
            ...template.template.configuration.template.projectTypes[0],
            canManage: true,
            assistantIds: [assistantId]
        }
        access.listReadable.mockResolvedValue([project])
        access.assertManage.mockResolvedValue(project)
        listTemplates.mockResolvedValue([template, second])
        const response = await (await fetch(`${base}?protocol=3`)).json()
        expect(response.items.map((item: { contributionKey: string }) => item.contributionKey)).toEqual([
            `agent-pipeline:${template.reference.bindingId}:delivery`,
            `agent-pipeline:${second.reference.bindingId}:audit`
        ])
        const service = app.get(ProjectPipelineCatalogService)
        await service.configure(
            { projectId: 'project', actor },
            {
                requestId: randomUUID(),
                contributionKey: response.items[0].contributionKey,
                templateRef: template.template.form.templateRef,
                appointmentIds: { assistant: otherAppointmentId },
                parameters: {}
            },
            false,
            template.reference
        )
        await expect(
            service.configure(
                { projectId: 'project', actor },
                {
                    requestId: randomUUID(),
                    contributionKey: contribution.key,
                    templateRef: configuration.binding.templateRef,
                    appointmentIds: {},
                    parameters: {}
                },
                false,
                template.reference
            )
        ).rejects.toThrow()
        expect(launch.configure).toHaveBeenCalledTimes(1)
        expect(queries.execute).toHaveBeenCalledWith(new ListAgentPipelineTemplatesQuery(template.reference))
        expect(launch.configure).toHaveBeenCalledWith(
            { projectId: 'project', actor },
            expect.objectContaining({
                configuration: expect.objectContaining({
                    binding: expect.objectContaining({ parameters: { pipelineTemplate: template.reference } })
                })
            })
        )
    })
    it('reports declared template refs and form fields before writing, allowing a corrected retry', async () => {
        const body = input()
        const invalidRef = await post({ ...body, templateRef: 'example@content-hash' })
        expect(invalidRef.status).toBe(400)
        expect(await invalidRef.json()).toMatchObject({
            code: 'PIPELINE_TEMPLATE_REF_MISMATCH',
            outcome: 'not_applied',
            issues: [{ path: ['templateRef'], ref: configuration.binding.templateRef }]
        })
        const invalidFields = await post({ ...body, appointmentIds: {} })
        expect(invalidFields.status).toBe(400)
        expect(await invalidFields.json()).toMatchObject({
            code: 'PIPELINE_CONFIGURATION_FIELDS_MISMATCH',
            outcome: 'not_applied',
            issues: [{ path: ['appointmentIds'], message: expect.any(String) }]
        })
        expect(launch.configure).not.toHaveBeenCalled()
        expect((await post(body)).status).toBe(200)
        expect(launch.configure).toHaveBeenCalledTimes(1)
    })
    it('does not expose configuration or candidates to readers and omits revoked candidates', async () => {
        access.listReadable.mockResolvedValueOnce([{ canManage: false }])
        expect(await (await fetch(base)).json()).toEqual({ canManage: false, items: [] })
        expect(contributions.listForActor).not.toHaveBeenCalled()
        expect(queries.execute).not.toHaveBeenCalled()
        assistants.candidate.mockRejectedValueOnce(new ForbiddenException())
        expect(await (await fetch(base)).json()).toMatchObject({ items: [{ assistants: [] }] })
    })
    const selectInstalledApp = () => {
        listApps.mockResolvedValue([installed])
        const project = {
            ...installed.app.configuration.template.projectTypes[0],
            canManage: true,
            assistantIds: [assistantId]
        }
        access.listReadable.mockResolvedValue([project])
        access.assertManage.mockResolvedValue(project)
        return {
            requestId: randomUUID(),
            contributionKey: `agent-app:${installed.reference.bindingId}:${installed.reference.key}`,
            templateRef: installed.app.configuration.binding.templateRef,
            appointmentIds: { assistant: otherAppointmentId },
            parameters: {}
        }
    }
    it('lists installed file applications through the existing project type filter', async () => {
        const body = selectInstalledApp()
        expect(await (await fetch(`${base}?protocol=3`)).json()).toMatchObject({
            items: [
                {
                    contributionKey: body.contributionKey,
                    configuration: {
                        binding: { parameters: { agentProjectApp: installed.reference } }
                    }
                }
            ]
        })
        const appsQuery = queries.execute.mock.calls.find(([q]) => q instanceof ListAgentProjectAppsQuery)?.[0]
        const templatesQuery = queries.execute.mock.calls.find(
            ([q]) => q instanceof ListAgentPipelineTemplatesQuery
        )?.[0]
        expect(appsQuery).toEqual(new ListAgentProjectAppsQuery(false, expect.any(ProjectPluginRead)))
        expect(templatesQuery.read).toBe(appsQuery.read)
        expect(assistants.eligible.mock.calls[0][2].plugins).toBe(appsQuery.read)
        expect(commands.execute).not.toHaveBeenCalled()
        access.listReadable.mockResolvedValue([
            { applicationKey: 'other', projectTypeKey: 'production', canManage: true, assistantIds: [] }
        ])
        expect(await (await fetch(`${base}?protocol=3`)).json()).toMatchObject({ items: [] })
    })
    it('retains the selected package before saving without changing its imported configuration', async () => {
        const body = selectInstalledApp()
        commands.execute.mockImplementation(async () => {
            expect(launch.configure).not.toHaveBeenCalled()
        })
        expect((await post(body)).status).toBe(200)
        expect(commands.execute).toHaveBeenCalledWith(new RetainAgentProjectAppCommand(installed.reference))
        expect(launch.configure.mock.calls[0][1].configuration.binding).toMatchObject({
            parameters: { agentProjectApp: installed.reference },
            executorBindings: { assistant: { selectionKey: assistantId, appointmentId: otherAppointmentId } }
        })
        expect(installed.app.configuration.binding.parameters).not.toHaveProperty('agentProjectApp')
    })
    it('rechecks package availability on save and does not save when version retention fails', async () => {
        const body = selectInstalledApp()
        await fetch(`${base}?protocol=3`)
        commands.execute.mockRejectedValueOnce(new ForbiddenException())
        expect((await post(body)).status).toBe(403)
        expect(launch.configure).not.toHaveBeenCalled()
        listApps.mockResolvedValue([])
        commands.execute.mockClear()
        expect((await post(body)).status).toBe(400)
        expect(commands.execute).not.toHaveBeenCalled()
    })
    it('rejects client injection of the package reference', async () => {
        const body = selectInstalledApp()
        expect((await post({ ...body, parameters: { agentProjectApp: installed.reference } })).status).toBe(400)
        expect(commands.execute).not.toHaveBeenCalled()
        expect(launch.configure).not.toHaveBeenCalled()
    })
    it('does not interpret a native contribution parameter as an Agent Plugin origin', async () => {
        contributions.listForActor.mockReturnValue([
            {
                ...contribution,
                configurations: [
                    {
                        ...configuration,
                        binding: {
                            ...configuration.binding,
                            parameters: { ...configuration.binding.parameters, agentProjectApp: 'native-owned-value' }
                        }
                    }
                ]
            }
        ])
        expect((await post(input())).status).toBe(200)
        expect(commands.execute).not.toHaveBeenCalled()
    })
    it('negotiates metadata explicitly and preserves the previous strict catalog response', async () => {
        const legacy = await (await fetch(base)).json()
        expect(legacy).not.toHaveProperty('hostCapabilities')
        expect(await (await fetch(`${base}?protocol=1`)).json()).toMatchObject({
            hostCapabilities: { protocols: [1], features: { 'pipeline.managed': [1] } }
        })
        const modern = {
            ...configuration,
            template: {
                ...configuration.template,
                hostRequirements: { protocol: 1, features: { 'pipeline.future': 1 } }
            }
        }
        contributions.listForActor.mockReturnValue([{ ...contribution, configurations: [modern] }])
        expect(await (await fetch(base)).json()).toMatchObject({ items: [] })
        expect(await (await fetch(`${base}?protocol=1`)).json()).toMatchObject({ items: [{ configuration: modern }] })
        expect(await (await fetch(`${base}?protocol=2`)).json()).toMatchObject({
            items: [{ configuration: modern }],
            hostCapabilities: { protocols: [1] }
        })
        expect(await (await fetch(`${base}?protocol=3`)).json()).toMatchObject({
            canManage: true,
            commandCapability: { allowed: true }
        })
        for (const query of ['protocol=4', 'protocol=true', 'protocol=1&features=pipeline.future'])
            expect((await fetch(`${base}?${query}`)).status).toBe(400)
    })
    it('saves a canonical server-owned configuration after live authorization, without a start call', async () => {
        const body = input()
        expect((await post(body)).status).toBe(200)
        expect(access.assertManage).toHaveBeenCalledWith({ projectId: 'project', actor })
        expect(assistants.resolve).toHaveBeenCalledTimes(1)
        expect(launch.configure).toHaveBeenCalledWith(
            { projectId: 'project', actor },
            {
                requestId: body.requestId,
                configuration: {
                    ...configuration,
                    binding: {
                        ...configuration.binding,
                        executorBindings: {
                            ...configuration.binding.executorBindings,
                            correctness: {
                                ...configuration.binding.executorBindings.correctness,
                                selectionKey: assistantId,
                                appointmentId
                            },
                            verifier: {
                                ...configuration.binding.executorBindings.verifier,
                                selectionKey: runtimeSelection.bindingId,
                                workspaceId: runtimeSelection.workspaceId
                            },
                            security: {
                                ...configuration.binding.executorBindings.security,
                                selectionKey: assistantId,
                                appointmentId
                            }
                        }
                    }
                }
            }
        )
    })
    it('accepts only explicitly editable budget values within declared maxima, with strict HTTP validation', async () => {
        const maximum = { maxCalls: 10, maxTokens: 10000, reservationTokens: 1000 }
        expect((await post({ ...input(), nativeModelBudget: maximum })).status).toBe(400)
        const budgeted = projectPipelineConfigurationSchema.parse({
            ...configuration,
            template: {
                ...configuration.template,
                hostRequirements: { protocol: 1, features: { 'pipeline.native_model_budget': 1 } }
            },
            binding: {
                ...configuration.binding,
                limits: { ...configuration.binding.limits!, nativeModelBudget: maximum }
            }
        })
        contributions.listForActor.mockReturnValue([
            {
                ...contribution,
                configurations: [budgeted],
                forms: [{ ...contribution.forms[0], nativeModelBudget: maximum }]
            }
        ])
        for (const query of ['', '?protocol=1'])
            expect(await (await fetch(`${base}${query}`)).json()).toMatchObject({ items: [] })
        expect(await (await fetch(`${base}?protocol=2`)).json()).toMatchObject({
            hostCapabilities: { protocols: [1] },
            items: [{ configuration: budgeted, form: { nativeModelBudget: maximum } }]
        })
        const chosen = { ...maximum, maxCalls: 2 }
        expect((await post({ ...input(), nativeModelBudget: chosen })).status).toBe(200)
        expect(launch.configure.mock.calls[0][1].configuration.binding.limits.nativeModelBudget).toEqual(chosen)
        launch.configure.mockClear()
        for (const nativeModelBudget of [
            undefined,
            { ...maximum, maxCalls: 11 },
            { ...maximum, actualTokens: 0 },
            { ...maximum, maxTokens: '10000' },
            { ...maximum, reservationTokens: 0 }
        ])
            expect((await post({ ...input(), nativeModelBudget })).status).toBe(400)
        expect(launch.configure).not.toHaveBeenCalled()
    })
    it('resolves declaration defaults separately from form ceilings and saves explicit budgets above the default', async () => {
        const maximum = { maxCalls: 300, maxTokens: 100000000, reservationTokens: 10000 }
        const budgeted = projectPipelineConfigurationSchema.parse({
            ...configuration,
            template: {
                ...configuration.template,
                hostRequirements: { protocol: 1, features: { 'pipeline.native_model_budget': 1 } }
            },
            binding: {
                ...configuration.binding,
                limits: { ...configuration.binding.limits, nativeModelBudget: maximum }
            }
        })
        const declaration = projectPipelineConfigurationDeclarationSchema.parse({
            ...budgeted,
            nativeModelBudgetPolicy: { maxTokensDefaultSource: 'host', maximum }
        })
        const form = contribution.forms[0]
        contributions.listForActor.mockReturnValue([{ ...contribution, configurations: [declaration], forms: [form] }])
        serverConfig.setConfig({
            projectExecutionOptions: { taskMaxDurationSeconds: 43200, pipelineMaxTokens: 25000000 }
        })
        const expected = { ...maximum, maxTokens: 25000000 }
        const catalog = await (await fetch(`${base}?protocol=3`)).json()
        expect(catalog).toMatchObject({
            items: [
                {
                    configuration: { binding: { limits: { nativeModelBudget: expected } } },
                    form: { nativeModelBudget: maximum }
                }
            ]
        })
        expect(catalog.items[0].configuration).not.toHaveProperty('nativeModelBudgetPolicy')
        expect(catalog.items[0].form).not.toHaveProperty('useHostNativeModelBudgetDefaults')
        expect((await post({ ...input(), nativeModelBudget: expected })).status).toBe(200)
        expect(launch.configure.mock.calls[0][1].configuration.binding.limits.nativeModelBudget).toEqual(expected)
        const chosen = { ...maximum, maxTokens: 30000000 }
        expect((await post({ ...input(), nativeModelBudget: chosen })).status).toBe(200)
        expect(launch.configure.mock.calls[1][1].configuration.binding.limits.nativeModelBudget).toEqual(chosen)
        expect(launch.configure.mock.calls[1][1].configuration).not.toHaveProperty('nativeModelBudgetPolicy')
        expect((await post({ ...input(), nativeModelBudget: maximum })).status).toBe(200)
        expect(
            (await post({ ...input(), nativeModelBudget: { ...maximum, maxTokens: maximum.maxTokens + 1 } })).status
        ).toBe(400)
        expect(declaration.binding.limits.nativeModelBudget).toEqual(maximum)
        expect(form).not.toHaveProperty('nativeModelBudget')
        // Explicit plugin defaults remain independent from the host opt-in.
        contributions.listForActor.mockReturnValue([
            { ...contribution, configurations: [budgeted], forms: [{ ...form, nativeModelBudget: maximum }] }
        ])
        expect(await (await fetch(`${base}?protocol=3`)).json()).toMatchObject({
            items: [
                {
                    configuration: { binding: { limits: { nativeModelBudget: maximum } } },
                    form: { nativeModelBudget: maximum }
                }
            ]
        })
    })
    it.each(['actor', 'configuration', 'roleBindings'])('rejects injected %s at the HTTP pipe', async (key) => {
        expect((await post({ ...input(), [key]: {} })).status).toBe(400)
        expect(launch.configure).not.toHaveBeenCalled()
        expect(access.assertManage).not.toHaveBeenCalled()
    })
    it('rejects unknown queries, hidden parameters, missing fields, wrong types and unloaded catalogs', async () => {
        expect((await fetch(`${base}?tenantId=other`)).status).toBe(400)
        for (const parameters of [
            {},
            { automaticRepair: 'true' },
            { automaticRepair: false, repositorySelection: 'other' }
        ])
            expect((await post({ ...input(), parameters })).status).toBe(400)
        contributions.listForActor.mockReturnValue([])
        expect((await post(input())).status).toBe(400)
        expect(launch.configure).not.toHaveBeenCalled()
    })
    it('rechecks management and Assistant access on save, including after a previously valid catalog read', async () => {
        await fetch(base)
        access.assertManage.mockRejectedValueOnce(new ForbiddenException())
        expect((await post(input())).status).toBe(403)
        assistants.resolve.mockRejectedValueOnce(new ForbiddenException())
        expect((await post(input())).status).toBe(403)
        expect(launch.configure).not.toHaveBeenCalled()
    })
    it('validates Runtime forms and rechecks the selected grant before saving without starting work', async () => {
        const runtimeConfiguration = projectPipelineConfigurationSchema.parse({
            ...configuration,
            template: {
                ...configuration.template,
                roles: configuration.template.roles.map((role) =>
                    role.key === 'reviewer' ? { ...role, allowedKinds: ['runtime_binding'] } : role
                )
            },
            binding: {
                ...configuration.binding,
                executorBindings: Object.fromEntries(
                    Object.entries(configuration.binding.executorBindings!).map(([slot, executor]) => [
                        slot,
                        executor.kind === 'assistant'
                            ? { roleKey: executor.roleKey, kind: 'runtime_binding', selectionKey: slot }
                            : executor
                    ])
                )
            }
        })
        contributions.listForActor.mockReturnValue([
            {
                ...contribution,
                configurations: [runtimeConfiguration],
                forms: [
                    {
                        ...contribution.forms[0],
                        assistantSlots: [],
                        runtimeSlots: [...contribution.forms[0].assistantSlots, ...contribution.forms[0].runtimeSlots]
                    }
                ]
            }
        ])
        const selection = { bindingId: randomUUID(), workspaceId: randomUUID() }
        const body = {
            ...input(),
            appointmentIds: {},
            runtimes: { correctness: selection, security: selection, verifier: runtimeSelection }
        }
        expect((await post(body)).status).toBe(200)
        expect(runtimes.resolve).toHaveBeenCalledWith(
            { projectId: 'project', actor },
            selection.bindingId,
            selection.workspaceId
        )
        launch.configure.mockClear()
        runtimes.resolve.mockRejectedValueOnce(new ForbiddenException())
        expect((await post(body)).status).toBe(403)
        expect(
            (
                await post({
                    ...body,
                    runtimes: { correctness: { ...selection, configuration: {} }, security: selection }
                })
            ).status
        ).toBe(400)
        expect((await post({ ...body, runtimes: {} })).status).toBe(400)
        expect(launch.configure).not.toHaveBeenCalled()
    })
    it('does not enumerate Runtime grants for an Assistant client-secret audience', async () => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            principalType: 'client_secret'
        } as ReturnType<typeof RequestContext.currentApiPrincipal>)
        expect(await (await fetch(`${base}?protocol=3`)).json()).toMatchObject({ runtimeBindings: [] })
        expect(runtimes.candidates).not.toHaveBeenCalled()
    })
    it.each(['client_secret', 'api_key'] as const)(
        'allows %s configuration saves while retaining Project and executor checks',
        async (principalType) => {
            const principal: IApiPrincipal = {
                id: actor.userId,
                tenantId: actor.tenantId,
                principalType,
                resourceScope: { kind: 'assistant', xpertId: assistantId }
            }
            jest.spyOn(RequestContext, 'currentUser').mockReturnValue(principal)
            expect(await (await fetch(`${base}?protocol=3`)).json()).toMatchObject({
                canManage: true,
                commandCapability: { allowed: true }
            })
            for (const suffix of ['', '?protocol=1', '?protocol=2'])
                expect(await (await fetch(`${base}${suffix}`)).json()).toMatchObject({
                    canManage: true,
                    items: [{ contributionKey: contribution.key, assistants: [{ id: assistantId, appointmentId }] }]
                })
            const response = await post(input())
            expect(response.status).toBe(200)
            expect(await response.json()).toMatchObject({ revision: 1 })
            expect(access.assertManage).toHaveBeenCalledWith({ projectId: 'project', actor })
            expect(assistants.resolve).toHaveBeenCalled()
            expect(runtimes.resolve).toHaveBeenCalled()
            expect(launch.configure).toHaveBeenCalledTimes(1)

            launch.configure.mockClear()
            assistants.resolve.mockRejectedValueOnce(new ForbiddenException())
            expect((await post(input())).status).toBe(403)
            expect(launch.configure).not.toHaveBeenCalled()

            access.assertManage.mockRejectedValueOnce(new ForbiddenException())
            expect((await post(input())).status).toBe(403)
            expect(launch.configure).not.toHaveBeenCalled()
        }
    )
})
