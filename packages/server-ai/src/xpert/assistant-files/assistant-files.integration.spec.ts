jest.mock('../published-access/published-xpert-query', () => ({
    executePublishedXpertQuery: jest.fn((_repository, query, read) => read(query))
}))

import { AssertAppPlatformUploadHandler } from '../../plugin-resource/app-platform/app-platform-upload.handler'
import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { CommandBus, CqrsModule, QueryBus } from '@nestjs/cqrs'
import { ConfigService } from '@nestjs/config'
import { ViewExtensionService } from '@xpert-ai/server-core'
import { WorkspaceFileAccessService } from '../../workspace-file-access/workspace-file-access.service'
import { ImagePreviewService } from '../../workspace-file-access/image-preview/image-preview.service'
import sharp from 'sharp'
import { Test, TestingModule } from '@nestjs/testing'
import {
    AIPermissionsEnum,
    IApiPrincipal,
    IUser,
    RolesEnum,
    UserType,
    SecretTokenBindingType,
    templateManifestSchema,
    type TemplateAgentSource
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DataSource, FindOneOptions, Repository } from 'typeorm'
import { VOLUME_CLIENT, VolumeHandle, XpertDataVolumeScope } from '../../shared/volume'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { PublishedXpertAccessService } from '../published-access/index'
import { Xpert } from '../xpert.entity'
import { XpertService } from '../xpert.service'
import { XpertWorkspaceFilesService } from './xpert-workspace-files.service'
import { CommandHandlers } from './commands/handlers/index'
import {
    InitializeAssistantTemplateFilesCommand,
    ResolveAssistantFileAccessBatchCommand,
    ResolveAssistantFileAccessCommand
} from './commands/index'
import { AssistantFilesService } from './assistant-files.service'
import { WorkspaceFilesRuntimeCapabilityService } from '../../shared/runtime/workspace-files-runtime-capability.service'
import {
    AuthorizeTemplateExecutionCommand,
    AuthorizeTemplateExecutionHandler
} from '../../agent-plugin/templates/resolve-template-execution.command'
import type { RuntimeResourceService } from '../../agent-plugin/runtime/runtime-resource.service'

// Bind legacy consumers to the same test actor without introducing another deprecated context import.
jest.mock('@xpert-ai/server-core', () => ({
    ...jest.requireActual('@xpert-ai/server-core'),
    RequestContext: jest.requireActual('@xpert-ai/plugin-sdk').RequestContext
}))

// Persistence is a fixture; published ACL, workspace ACL, Studio access, command dispatch,
// file operations and filesystem containment use their production implementations.
// Skill indexing is unrelated to file authority and is not bootstrapped by this fixture.
jest.mock('../../skill-package/skill-package.service', () => ({ SkillPackageService: class {} }))

describe('Assistant file authority integration', () => {
    let module: TestingModule
    let root: string
    let actor: IUser
    let principal: IApiPrincipal | null
    let groupGrant: boolean
    let assistant: Xpert
    let workspace: XpertWorkspace
    let files: AssistantFilesService
    let studio: XpertWorkspaceFilesService
    let xperts: XpertService
    let workspaceAccess: XpertWorkspaceAccessService
    let published: PublishedXpertAccessService
    let resolve: jest.Mock<VolumeHandle, [XpertDataVolumeScope]>

    beforeEach(async () => {
        root = await mkdtemp(path.join(tmpdir(), 'assistant-file-acl-'))
        actor = { id: 'user-b', tenantId: 'tenant-1', role: { name: RolesEnum.VIEWER } } as IUser
        principal = null
        groupGrant = true
        jest.spyOn(RequestContext, 'currentTenantId').mockImplementation(() => actor.tenantId)
        jest.spyOn(RequestContext, 'currentUserId').mockImplementation(() => actor.id)
        jest.spyOn(RequestContext, 'currentUser').mockImplementation(() => actor)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockImplementation(() => principal)
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
            (permission) =>
                permission === AIPermissionsEnum.CHAT_VIEW ||
                (actor.id === 'user-a' && !principal && permission === AIPermissionsEnum.XPERT_EDIT)
        )
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        jest.spyOn(RequestContext, 'isTenantScope').mockReturnValue(false)
        workspace = Object.assign(new XpertWorkspace(), {
            id: 'authoring-workspace',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            ownerId: 'user-a',
            members: [],
            settings: { access: { visibility: 'private' } }
        })
        assistant = Object.assign(new Xpert(), {
            id: 'assistant-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            createdById: 'user-a',
            workspaceId: workspace.id,
            workspace,
            publishAt: new Date(),
            workspaceDataScope: 'shared'
        })
        const records = new Map([
            [assistant.id, assistant],
            ['other-assistant', Object.assign(new Xpert(), { ...assistant, id: 'other-assistant' })]
        ])
        const query = () => {
            let requestedId: string | undefined
            let requestedIds: string[] = []
            let checksGroupGrant = false
            const capture = (_condition: unknown, parameters?: { id?: string; fileIds?: string[] }) => {
                if (parameters?.fileIds) requestedIds = parameters.fileIds
                if (parameters?.id) requestedId = parameters.id
                return builder
            }
            const granted = (id: string | undefined) =>
                id === assistant.id &&
                (!checksGroupGrant || groupGrant) &&
                actor.tenantId === assistant.tenantId &&
                RequestContext.currentUserId() === actor.id
            const builder = {
                setQueryRunner: jest.fn().mockReturnThis(),
                select: jest.fn().mockReturnThis(),
                getMany: async () =>
                    [...records.values()].filter(
                        (row) =>
                            requestedIds.includes(row.id) &&
                            row.publishAt &&
                            row.organizationId === RequestContext.getOrganizationId() &&
                            granted(row.id)
                    ),
                leftJoin: jest.fn((relation: string) => {
                    if (relation === 'xpert.userGroups') checksGroupGrant = true
                    return builder
                }),
                where: jest.fn(capture),
                andWhere: jest.fn(capture),
                getCount: jest.fn(async () => (granted(requestedId) ? 1 : 0))
            }
            return builder
        }
        const repository = {
            manager: {
                transaction: async <T>(run: (manager: { query: jest.Mock; queryRunner: object }) => Promise<T>) =>
                    run({ query: jest.fn(), queryRunner: {} })
            },
            findOne: jest.fn(async (options: FindOneOptions<Xpert>) => {
                const where = options.where
                if (!where || Array.isArray(where) || typeof where.id !== 'string') return null
                const item = records.get(where.id)
                if (!item || item.tenantId !== where.tenantId || (where.publishAt && !item.publishAt)) return null
                return item
            }),
            createQueryBuilder: jest.fn(query)
        } as unknown as Repository<Xpert>
        const runQuery = {
            select: jest.fn().mockReturnThis(),
            from: jest.fn().mockReturnThis(),
            innerJoin: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            limit: jest.fn().mockReturnThis(),
            getRawOne: jest.fn(async () => null),
            getCount: jest.fn(async () => (groupGrant ? 1 : 0))
        }
        const workspaceRepository = {
            findOne: jest.fn(async () => workspace),
            manager: { createQueryBuilder: () => runQuery }
        } as unknown as Repository<XpertWorkspace>
        workspaceAccess = new XpertWorkspaceAccessService(workspaceRepository)
        const grants = { execute: jest.fn().mockResolvedValue(undefined) } as unknown as QueryBus
        published = new PublishedXpertAccessService(repository, workspaceAccess, grants)
        xperts = new XpertService(repository, workspaceAccess, null, null, null, null, null, null)
        resolve = jest.fn((scope: XpertDataVolumeScope) => {
            const relative =
                scope.catalog === 'user-xperts'
                    ? path.join('user', scope.userId, 'xpert', scope.xpertId)
                    : path.join('xpert', scope.xpertId)
            const directory = path.join(root, scope.tenantId, relative)
            return new VolumeHandle(scope, directory, directory, 'http://localhost/files', root)
        })
        module = await Test.createTestingModule({
            imports: [CqrsModule],
            providers: [
                ...CommandHandlers,
                { provide: VOLUME_CLIENT, useValue: { resolve } },
                AssertAppPlatformUploadHandler,
                {
                    provide: DataSource,
                    useValue: { manager: { getRepository: () => ({ find: async () => [] }) } }
                },
                { provide: PublishedXpertAccessService, useValue: published },
                { provide: XpertService, useValue: xperts }
            ]
        }).compile()
        await module.init()
        files = new AssistantFilesService(module.get(CommandBus), { resolve })
        studio = new XpertWorkspaceFilesService(files)
    })

    afterEach(async () => {
        await module?.close()
        jest.restoreAllMocks()
        await rm(root, { recursive: true, force: true })
    })

    it('keeps existing shared files private and separates anonymous visitor files without changing publication', async () => {
        assistant.latest = true
        assistant.app = { enabled: true, public: true }
        await files.forRuntime(assistant.id).uploadToFolder('', {
            originalname: 'private.txt',
            buffer: Buffer.from('Existing team data')
        })
        const visit = (id: string) => {
            actor = { id, tenantId: 'tenant-1', type: UserType.COMMUNICATION } as IUser
            principal = {
                ...actor,
                principalType: 'client_secret',
                clientSecretId: 'session',
                clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
                resourceScope: { kind: 'assistant', xpertId: assistant.id },
                requestedOrganizationId: 'org-1'
            }
        }
        visit('visitor-a')
        const runtime = files.forRuntime(assistant.id)
        expect(await runtime.list()).toEqual([])
        await expect(runtime.read('private.txt')).rejects.toThrow()
        await runtime.uploadToFolder('', { originalname: 'own.txt', buffer: Buffer.from('Visitor A') })
        expect(await runtime.read('own.txt')).toMatchObject({ contents: 'Visitor A' })
        expect(assistant.workspaceDataScope).toBe('shared')
        visit('visitor-b')
        expect(await runtime.list()).toEqual([])
        await expect(runtime.read('own.txt')).rejects.toThrow()
        await expect(studio.list(assistant.id)).rejects.toThrow(ForbiddenException)
        await expect(files.forRuntime('other-assistant').list()).rejects.toThrow(ForbiddenException)
        assistant.app.public = false
        await expect(runtime.list()).rejects.toThrow(ForbiddenException)
        principal = null
        actor = { id: 'user-b', tenantId: 'tenant-1', role: { name: RolesEnum.VIEWER } } as IUser
        expect(await runtime.read('private.txt')).toMatchObject({ contents: 'Existing team data' })
        await expect(runtime.read('own.txt')).rejects.toThrow()
    })

    it('initializes published shared-template defaults in the visitor volume without copying team files', async () => {
        assistant.latest = true
        assistant.app = { enabled: true, public: true }
        assistant.options = {
            templateSource: {
                templateId: 'fixture',
                templateKey: 'fixture',
                manifest: templateManifestSchema.parse({
                    schemaVersion: 1,
                    version: '1',
                    files: {
                        scope: 'shared',
                        entries: [
                            {
                                kind: 'file',
                                path: 'welcome.txt',
                                content: 'Published default',
                                contentVersion: '1',
                                policy: 'create-only'
                            }
                        ]
                    }
                })
            }
        }
        const runtime = files.forRuntime(assistant.id)
        await runtime.save('welcome.txt', 'Private team edits')
        actor = { id: 'visitor-a', tenantId: 'tenant-1', type: UserType.COMMUNICATION } as IUser
        principal = {
            ...actor,
            principalType: 'client_secret',
            clientSecretId: 'session',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
            resourceScope: { kind: 'assistant', xpertId: assistant.id },
            requestedOrganizationId: 'org-1'
        }
        expect(await runtime.read('welcome.txt')).toMatchObject({ contents: 'Published default' })
        expect(assistant.workspaceDataScope).toBe('shared')
        expect(assistant.options.templateSource.manifest.files.scope).toBe('shared')
    })

    it('resolves only granted organization files in a batch and rechecks revoked grants', async () => {
        const command = new ResolveAssistantFileAccessBatchCommand([assistant.id, 'other-assistant', assistant.id])
        const bus = module.get(CommandBus)
        const expected = await bus.execute(
            new ResolveAssistantFileAccessCommand(assistant.id, 'capabilities', 'runtime')
        )
        await expect(bus.execute(command)).resolves.toEqual(new Map([[assistant.id, expected]]))
        groupGrant = false
        await expect(bus.execute(command)).resolves.toEqual(new Map())
    })

    it('lets a group-only user collaborate on files while authoring workspace access remains denied', async () => {
        await expect(workspaceAccess.getCapabilities(workspace)).resolves.toMatchObject({
            canRun: true,
            canRead: false,
            canWrite: false,
            canManage: false
        })
        await expect(xperts.findOne(assistant.id)).rejects.toThrow('Access denied to workspace')
        const runtime = files.forRuntime(assistant.id)
        await expect(runtime.list()).resolves.toEqual([])
        await runtime.uploadToFolder('', { originalname: 'result.txt', buffer: Buffer.from('uploaded') })
        await expect(runtime.read('result.txt')).resolves.toMatchObject({ contents: 'uploaded' })
        await runtime.save('result.txt', 'edited')
        const download = await runtime.download('result.txt')
        expect(download.type).toBe('file')
        if (download.type === 'file') {
            expect(await download.fileHandle.readFile('utf8')).toBe('edited')
            await download.fileHandle.close()
        }
        await runtime.delete('result.txt')
        await expect(runtime.list()).resolves.toEqual([])
        await expect(studio.list(assistant.id)).rejects.toThrow(ForbiddenException)
        await expect(runtime.capabilities()).resolves.toEqual({
            canList: true,
            canRead: true,
            canWrite: true,
            canDelete: true
        })
    })

    it('shares the same file between authorized users and keeps user volumes separate', async () => {
        const runtime = files.forRuntime(assistant.id)
        actor = { ...actor, id: 'user-a' }
        await runtime.uploadToFolder('', { originalname: 'shared.txt', buffer: Buffer.from('from A') })
        actor = { ...actor, id: 'user-b' }
        await expect(runtime.read('shared.txt')).resolves.toMatchObject({ contents: 'from A' })
        assistant.workspaceDataScope = 'user'
        actor = { ...actor, id: 'user-a' }
        await runtime.uploadToFolder('', { originalname: 'private.txt', buffer: Buffer.from('A private') })
        actor = { ...actor, id: 'user-b' }
        await expect(runtime.list()).resolves.toEqual([])
        await runtime.uploadToFolder('', { originalname: 'private.txt', buffer: Buffer.from('B private') })
        actor = { ...actor, id: 'user-a' }
        await expect(runtime.read('private.txt')).resolves.toMatchObject({ contents: 'A private' })
    })

    it('revalidates real published ACLs and user isolation before returning cached image previews', async () => {
        const original = await sharp({ create: { width: 100, height: 80, channels: 3, background: '#224466' } })
            .png()
            .toBuffer()
        const runtime = files.forRuntime(assistant.id)
        await runtime.uploadToFolder('', { originalname: 'preview.png', buffer: original })
        const viewProvider = {
            resolveViewFileResource: async (_hostType: string, hostId: string) => ({
                context: {
                    tenantId: actor.tenantId,
                    organizationId: 'org-1',
                    userId: actor.id,
                    hostType: 'agent',
                    hostId
                },
                manifest: { key: 'view' },
                resource: {
                    reference: {
                        source: 'platform.workspace.files',
                        tenantId: actor.tenantId,
                        filePath: 'preview.png',
                        catalog: assistant.workspaceDataScope === 'user' ? 'user-xperts' : 'xperts',
                        xpertId: hostId,
                        userId: actor.id
                    },
                    fileName: 'preview.png',
                    mimeType: 'image/png'
                }
            })
        } as unknown as ViewExtensionService
        const access = new WorkspaceFileAccessService(
            null,
            new ConfigService(),
            viewProvider,
            {
                resolve,
                resolveRoot: () => {
                    throw new Error('Unexpected root resolution')
                }
            },
            module.get(CommandBus),
            null
        )
        const previews = new ImagePreviewService(access)
        const input = {
            hostType: 'agent' as const,
            hostId: assistant.id,
            viewKey: 'view',
            fileKey: 'image',
            variant: 'thumbnail' as const
        }
        const first = await previews.read(input)
        expect((await previews.read(input)).bytes).toBe(first.bytes)
        await expect(studio.list(assistant.id)).rejects.toThrow(ForbiddenException)
        await expect(previews.read({ ...input, hostId: 'other-assistant' })).rejects.toThrow(ForbiddenException)
        groupGrant = false
        await expect(previews.read(input)).rejects.toThrow(ForbiddenException)
        groupGrant = true
        assistant.workspaceDataScope = 'user'
        actor = { ...actor, id: 'user-a' }
        await runtime.uploadToFolder('', { originalname: 'preview.png', buffer: original })
        await expect(previews.read(input)).resolves.toMatchObject({ mimeType: 'image/webp' })
        actor = { ...actor, id: 'user-b' }
        await expect(previews.read(input)).rejects.toThrow(NotFoundException)
        await runtime.uploadToFolder('', { originalname: 'preview.png', buffer: original })
        expect((await previews.read(input)).bytes).not.toBe(first.bytes)
    })

    it('preserves explicit requirements in old publications without promoting automatic pins or draft requirements', async () => {
        const locks = [{ pluginName: '@test/dep', version: '1.0.0', components: [] }]
        assistant.options = {
            templateDependencyLocks: locks,
            templateDefinition: {
                schemaVersion: 2,
                dependencies: { versions: [{ pluginName: '@test/dep', version: '1.0.0' }] }
            }
        }
        const resolveAccess = () =>
            module
                .get(CommandBus)
                .execute(new ResolveAssistantFileAccessCommand(assistant.id, 'capabilities', 'runtime'))
        const result = await resolveAccess()
        expect(result.dependencyLocks).toEqual([{ ...locks[0], requiredVersion: '1.0.0' }])
        expect(locks[0]).not.toHaveProperty('requiredVersion')
        assistant.options = { templateDependencyLocks: locks }
        assistant.draft = {
            team: {
                options: {
                    templateDefinition: {
                        schemaVersion: 2,
                        dependencies: { versions: [{ pluginName: '@test/dep', version: '2.0.0' }] }
                    }
                }
            },
            nodes: [],
            connections: []
        }
        expect((await resolveAccess()).dependencyLocks).toEqual(locks)
        groupGrant = false
        await expect(resolveAccess()).rejects.toThrow(ForbiddenException)
    })

    it.each(['shared', 'user'] as const)(
        'initializes %s template files through the real group ACL and current user scope',
        async (scope) => {
            assistant.workspaceDataScope = scope
            assistant.options = {
                templateSource: {
                    templateId: 'fixture',
                    templateKey: 'fixture',
                    manifest: templateManifestSchema.parse({
                        schemaVersion: 1,
                        version: '1',
                        files: {
                            scope,
                            entries: [
                                {
                                    kind: 'file',
                                    path: 'welcome.md',
                                    content: 'seed',
                                    contentVersion: '1',
                                    policy: 'create-only'
                                }
                            ]
                        }
                    })
                }
            }
            const initialize = () =>
                module.get(CommandBus).execute(new InitializeAssistantTemplateFilesCommand(assistant.id, 'runtime'))
            await initialize()
            expect(resolve).toHaveBeenCalledTimes(1)
            const runtime = files.forRuntime(assistant.id)
            await expect(runtime.read('welcome.md')).resolves.toMatchObject({ contents: 'seed' })
            await runtime.save('welcome.md', 'user-b edit')
            await initialize()
            actor = { ...actor, id: 'user-a' }
            await expect(runtime.read('welcome.md')).resolves.toMatchObject({
                contents: scope === 'user' ? 'seed' : 'user-b edit'
            })
            actor = { ...actor, id: 'user-b' }
            await expect(runtime.read('welcome.md')).resolves.toMatchObject({ contents: 'user-b edit' })
            groupGrant = false
            resolve.mockClear()
            await expect(initialize()).rejects.toThrow(ForbiddenException)
            await expect(runtime.read('welcome.md')).rejects.toThrow(ForbiddenException)
            expect(resolve).not.toHaveBeenCalled()
        }
    )

    it('denies initial file creation before a revoked user can provision their volume', async () => {
        assistant.workspaceDataScope = 'user'
        assistant.options = {
            templateSource: {
                templateId: 'fixture',
                templateKey: 'fixture',
                manifest: templateManifestSchema.parse({
                    schemaVersion: 1,
                    version: '1',
                    files: { scope: 'user', entries: [{ kind: 'directory', path: 'initial' }] }
                })
            }
        }
        groupGrant = false
        await expect(files.forRuntime(assistant.id).list()).rejects.toThrow(ForbiddenException)
        expect(resolve).not.toHaveBeenCalled()
    })

    it('does not turn canRun for one workspace into access to every Assistant in it', async () => {
        await expect(workspaceAccess.assertCanRun(workspace.id)).resolves.toBeDefined()
        await expect(files.forRuntime('other-assistant').list()).rejects.toThrow(ForbiddenException)
        expect(resolve).not.toHaveBeenCalled()
    })

    it.each(['read', 'save', 'delete'] as const)(
        'rechecks a revoked grant before %s and before opening a volume',
        async (operation) => {
            const runtime = files.forRuntime(assistant.id)
            await runtime.uploadToFolder('', { originalname: 'result.txt', buffer: Buffer.from('existing') })
            groupGrant = false
            resolve.mockClear()
            const request =
                operation === 'save' ? runtime.save('result.txt', 'changed') : runtime[operation]('result.txt')
            await expect(request).rejects.toThrow(ForbiddenException)
            expect(resolve).not.toHaveBeenCalled()
        }
    )

    it('allows authoring drafts without silently allowing unpublished runtime access', async () => {
        assistant.publishAt = null
        actor = { ...actor, id: 'user-a' }
        await studio.uploadToFolder(assistant.id, '', { originalname: 'draft.txt', buffer: Buffer.from('draft') })
        await expect(studio.read(assistant.id, 'draft.txt')).resolves.toMatchObject({ contents: 'draft' })
        await expect(files.forRuntime(assistant.id).list()).rejects.toThrow(NotFoundException)
    })

    it.each(['tenant', 'organization'] as const)('rejects another %s before opening a volume', async (scope) => {
        if (scope === 'tenant') actor = { ...actor, tenantId: 'tenant-other' }
        else assistant.organizationId = 'org-other'
        await expect(files.forRuntime(assistant.id).list()).rejects.toThrow()
        expect(resolve).not.toHaveBeenCalled()
    })

    it('revalidates the user group behind a delegated secret without changing general Project delegation', async () => {
        principal = {
            ...actor,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            grantSource: { kind: 'project', projectId: 'project-1' },
            resourceScope: { kind: 'assistant', xpertId: assistant.id },
            requestedOrganizationId: 'org-1',
            requestedUserId: actor.id,
            clientSecretId: 'session'
        } as IApiPrincipal
        const runtime = files.forRuntime(assistant.id)
        const batch = () =>
            module
                .get(CommandBus)
                .execute(new ResolveAssistantFileAccessBatchCommand([assistant.id, 'other-assistant']))
        expect([...(await batch()).keys()]).toEqual([assistant.id])
        await expect(runtime.list()).resolves.toEqual([])
        await expect(studio.list(assistant.id)).rejects.toThrow(ForbiddenException)
        groupGrant = false
        // General Assistant calls still honor a Project-issued delegated audience.
        await expect(published.getAccessiblePublishedXpert(assistant.id)).resolves.toBe(assistant)
        await expect(runtime.list()).rejects.toThrow(ForbiddenException)
        await expect(batch()).resolves.toEqual(new Map())
        principal.resourceScope = { kind: 'assistant', xpertId: 'other-assistant' }
        groupGrant = true
        await expect(runtime.list()).rejects.toThrow(ForbiddenException)
        await expect(batch()).resolves.toEqual(new Map())
    })

    function templateAuthority() {
        const source: TemplateAgentSource = {
            kind: 'agent_plugin_template',
            bindingId: 'package-binding',
            version: 'version-one',
            digest: 'digest-one',
            packageName: 'reviewers',
            templateKey: 'reviewer'
        }
        const resources = { resolve: jest.fn(async () => ({ templates: [source] })) }
        const queries = { execute: jest.fn(async () => ({ agent: { team: assistant } })) }
        const handler = new AuthorizeTemplateExecutionHandler(
            resources as unknown as RuntimeResourceService,
            queries as unknown as QueryBus,
            module.get(CommandBus)
        )
        const authorize = (requested = source, assistantId = assistant.id) =>
            handler.execute(
                new AuthorizeTemplateExecutionCommand(
                    assistantId,
                    { revision: 1, resources: [{ bindingId: source.bindingId, version: source.version }] },
                    requested
                )
            )
        return { authorize, source, resources, queries }
    }

    it('reauthorizes template delegation and cached replay against the live delegated user grant', async () => {
        await expect(workspaceAccess.assertCanAuthor(workspace.id)).rejects.toThrow(ForbiddenException)
        principal = {
            ...actor,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            grantSource: { kind: 'project', projectId: 'project-1' },
            requestedOrganizationId: 'org-1',
            requestedUserId: actor.id,
            clientSecretId: 'session',
            resourceScope: { kind: 'assistant', xpertId: assistant.id }
        } as IApiPrincipal
        const task = templateAuthority()
        await expect(task.authorize()).resolves.toBe(assistant)
        groupGrant = false
        // The immutable session audience alone still passes ordinary metadata access.
        await expect(published.getAccessiblePublishedXpert(assistant.id)).resolves.toBe(assistant)
        task.resources.resolve.mockClear()
        task.queries.execute.mockClear()
        await expect(task.authorize()).rejects.toThrow(ForbiddenException)
        expect(task.resources.resolve).not.toHaveBeenCalled()
        expect(task.queries.execute).not.toHaveBeenCalled()
        expect(resolve).not.toHaveBeenCalled()
    })

    it.each(['tenant', 'organization', 'assistant', 'unpublished'] as const)(
        'rejects template delegation with a mismatched %s authority before resource preparation',
        async (scope) => {
            const task = templateAuthority()
            if (scope === 'tenant') actor = { ...actor, tenantId: 'tenant-other' }
            if (scope === 'organization') assistant.organizationId = 'org-other'
            if (scope === 'unpublished') assistant.publishAt = null
            await expect(
                task.authorize(task.source, scope === 'assistant' ? 'other-assistant' : assistant.id)
            ).rejects.toThrow()
            expect(task.resources.resolve).not.toHaveBeenCalled()
            expect(task.queries.execute).not.toHaveBeenCalled()
        }
    )

    it.each(['bindingId', 'version', 'digest', 'packageName', 'templateKey'] as const)(
        'rejects a forged template %s even with valid Assistant access',
        async (field) => {
            const task = templateAuthority()
            await expect(task.authorize({ ...task.source, [field]: 'forged' })).rejects.toThrow()
            expect(task.queries.execute).not.toHaveBeenCalled()
        }
    )

    it('retains traversal protection in authorized file operations', async () => {
        const runtime = files.forRuntime(assistant.id)
        await expect(runtime.save('../outside.txt', 'escape')).rejects.toThrow()
        await expect(runtime.read('../../outside.txt')).rejects.toThrow()
    })

    const application = (actor: IUser, assistantId: string) => ({
        tenantId: actor.tenantId,
        organizationId: 'org-1',
        userId: actor.id,
        xpertId: assistantId
    })

    const createFiles = () =>
        new WorkspaceFilesRuntimeCapabilityService(
            module.get(CommandBus),
            { resolve },
            {
                listReadable: jest.fn().mockResolvedValue([]),
                assertAssistant: jest.fn(),
                assertEdit: jest.fn().mockRejectedValue(new ForbiddenException())
            },
            { execute: jest.fn().mockResolvedValue('meetings') }
        )
    const privateApp = { pluginName: '@xpert-ai/plugin-meetings', requireUserIsolation: true }

    it('stores application state in the same user Assistant volume across independent API instances', async () => {
        assistant.workspaceDataScope = 'user'
        const first = createFiles()
        const second = createFiles()
        const a = first.createScopedApi(application(actor, assistant.id)).appData(privateApp)
        const b = second.createScopedApi(application(actor, assistant.id)).appData(privateApp)
        await a.write('records/meeting/meeting.json', '{"revision":1}')
        await expect(b.read('records/meeting/meeting.json')).resolves.toEqual(Buffer.from('{"revision":1}'))
        await expect(
            files.forRuntime(assistant.id).read('.apps/meetings/records/meeting/meeting.json')
        ).rejects.toThrow(ForbiddenException)
        const writes = await Promise.allSettled(
            [a, b].map((store) =>
                store.withLock('meeting', async () => {
                    const state = JSON.parse((await store.read('records/meeting/meeting.json')).toString())
                    if (state.revision !== 1) throw new Error('revision_conflict')
                    await store.write('records/meeting/meeting.json', '{"revision":2}')
                })
            )
        )
        expect(writes.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
        expect(writes.filter((result) => result.status === 'rejected')).toHaveLength(1)
        expect((await b.read('records/meeting/meeting.json')).toString()).toBe('{"revision":2}')
    })

    it('isolates application storage by actor and rejects shared workspaces and stale bindings', async () => {
        const service = createFiles()
        const alice = service.createScopedApi(application(actor, assistant.id)).appData(privateApp)
        await expect(alice.write('secret', 'private')).rejects.toMatchObject({
            response: { code: 'assistant_user_workspace_required' }
        })
        expect(resolve).not.toHaveBeenCalled()
        assistant.workspaceDataScope = 'user'
        await alice.write('secret', 'private')
        actor = { ...actor, id: 'user-a' }
        await expect(alice.read('secret')).rejects.toThrow(ForbiddenException)
        const bob = service.createScopedApi(application(actor, assistant.id)).appData(privateApp)
        await expect(bob.read('secret')).rejects.toMatchObject({ code: 'ENOENT' })
        await expect(files.forRuntime(assistant.id).read('.apps/meetings/secret')).rejects.toThrow(ForbiddenException)
        await expect(
            service.createScopedApi(application(actor, 'other-assistant')).appData(privateApp).read('secret')
        ).rejects.toThrow()
        await expect(
            service
                .createScopedApi({ ...application(actor, assistant.id), tenantId: 'other' })
                .appData(privateApp)
                .read('secret')
        ).rejects.toThrow()
        await expect(
            service
                .createScopedApi({ ...application(actor, assistant.id), organizationId: 'other' })
                .appData(privateApp)
                .read('secret')
        ).rejects.toThrow()
    })

    it('revalidates application access after revocation and after switching the Assistant to shared mode', async () => {
        assistant.workspaceDataScope = 'user'
        const service = createFiles()
        const storage = service.createScopedApi(application(actor, assistant.id)).appData(privateApp)
        await storage.write('secret', 'private')
        groupGrant = false
        resolve.mockClear()
        await expect(storage.read('secret')).rejects.toThrow(ForbiddenException)
        await expect(storage.write('secret', 'changed')).rejects.toThrow(ForbiddenException)
        await expect(storage.remove('secret')).rejects.toThrow(ForbiddenException)
        expect(resolve).not.toHaveBeenCalled()
        groupGrant = true
        assistant.workspaceDataScope = 'shared'
        await expect(storage.read('secret')).rejects.toMatchObject({
            response: { code: 'assistant_user_workspace_required' }
        })
    })
    it('supports shared app data by policy and reauthorizes ordinary runtime file access', async () => {
        const service = createFiles()
        const app = service.createScopedApi(application(actor, assistant.id)).appData({ pluginName: 'shared_app' })
        await app.write('state', 'collaborative')
        actor = { ...actor, id: 'user-c' }
        const other = service.createScopedApi(application(actor, assistant.id)).appData({ pluginName: 'shared_app' })
        await expect(other.read('state')).resolves.toEqual(Buffer.from('collaborative'))
        await files
            .forRuntime(assistant.id)
            .uploadToFolder('visible', { originalname: 'a.txt', buffer: Buffer.from('ok') })
        const runtime = service.createScopedApi(application(actor, assistant.id))
        await expect(runtime.readRuntimeBuffer('/workspace/visible/a.txt')).resolves.toMatchObject({
            buffer: Buffer.from('ok')
        })
        groupGrant = false
        await expect(runtime.readRuntimeBuffer('/workspace/visible/a.txt')).rejects.toThrow(ForbiddenException)
        await expect(runtime.deleteFile({ filePath: 'visible/a.txt' })).rejects.toThrow(ForbiddenException)
    })

    it('never redirects private file projections into a newly shared Assistant workspace', async () => {
        assistant.workspaceDataScope = 'user'
        const service = createFiles()
        const privateFiles = service.createScopedApi({
            ...application(actor, assistant.id),
            catalog: 'user-xperts',
            isolateByUser: true
        })
        assistant.workspaceDataScope = 'shared'
        resolve.mockClear()
        await expect(
            privateFiles.writeRuntimeBuffer({
                path: '/workspace/meetings/notes.md',
                buffer: Buffer.from('private notes')
            })
        ).rejects.toThrow(ForbiddenException)
        await expect(privateFiles.readRuntimeBuffer('/workspace/meetings/notes.md')).rejects.toThrow(ForbiddenException)
        await expect(privateFiles.deleteFile({ filePath: 'meetings/notes.md' })).rejects.toThrow(ForbiddenException)
        expect(resolve).not.toHaveBeenCalled()
    })

    it('uploads Studio drafts with authoring authority without falling back from runtime', async () => {
        groupGrant = false
        actor = { ...actor, id: 'user-a' }
        assistant.publishAt = null
        const studio = files.forAuthoring(assistant.id)
        const file = {
            originalname: 'draft.txt',
            buffer: Buffer.from('draft'),
            mimetype: 'text/plain'
        } as Express.Multer.File
        const reference = await studio.upload(file)
        await expect(studio.read(reference.filePath)).resolves.toMatchObject({ contents: 'draft' })
        await expect(files.forRuntime(assistant.id).upload(file)).rejects.toThrow(NotFoundException)
    })
})
