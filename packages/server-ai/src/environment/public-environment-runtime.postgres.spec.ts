import { Test, type TestingModule } from '@nestjs/testing'
import { AuthorizationService } from '@xpert-ai/server-core'
import { aiAuthorization } from '../authorization/ai-authorization'
import { randomUUID } from 'node:crypto'
import { ForbiddenException } from '@nestjs/common'
import { IApiPrincipal, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { DataSource, EntitySchema } from 'typeorm'
import { XpertWorkspaceAccessService } from '../xpert-workspace/workspace-access.service'
import { XpertWorkspace } from '../xpert-workspace/workspace.entity'
import { Environment } from './environment.entity'
import { EnvironmentService } from './environment.service'

const url = process.env.XPERT_PUBLIC_CHAT_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
const schema = `public_environment_${randomUUID().replace(/-/g, '')}`
const tenantId = randomUUID(),
    organizationId = randomUUID(),
    workspaceId = randomUUID()
const assistantId = randomUUID(),
    environmentId = randomUUID(),
    otherEnvironmentId = randomUUID()
const environmentSchema = new EntitySchema<Environment>({
    name: 'PublicEnvironmentFixture',
    tableName: 'environment',
    columns: {
        id: { type: 'uuid', primary: true },
        tenantId: { type: 'uuid' },
        organizationId: { type: 'uuid', nullable: true },
        workspaceId: { type: 'uuid', nullable: true },
        name: { type: 'text' },
        variables: { type: 'json', nullable: true },
        isArchived: { type: 'boolean', nullable: true },
        deletedAt: { type: 'timestamptz', nullable: true, deleteDate: true }
    }
})

const workspaceSchema = new EntitySchema<XpertWorkspace>({
    name: 'PublicWorkspaceFixture',
    tableName: 'xpert_workspace',
    columns: {
        id: { type: 'uuid', primary: true },
        tenantId: { type: 'uuid' },
        organizationId: { type: 'uuid', nullable: true },
        status: { type: 'text', nullable: true }
    }
})

// Real SQL verifies the exact dependency binding; no fixture grants workspace access.
integration('public Assistant bound environment on PostgreSQL', () => {
    let app: TestingModule
    let database: DataSource
    let service: EnvironmentService
    let principal: IApiPrincipal
    const workspaceAccess = {
        assertCan: jest.fn(async () => {
            throw new ForbiddenException()
        })
    }

    beforeAll(async () => {
        database = new DataSource({
            type: 'postgres',
            url,
            entities: [environmentSchema, workspaceSchema],
            extra: { options: `-c search_path=${schema},public` }
        })
        await database.initialize()
        await database.query(`CREATE SCHEMA "${schema}"`)
        await database.query(`CREATE TABLE environment (
            id uuid PRIMARY KEY, "tenantId" uuid, "organizationId" uuid, "workspaceId" uuid,
            name text, variables json, "isArchived" boolean, "deletedAt" timestamptz
        )`)
        await database.query(`CREATE TABLE xpert (
            id uuid PRIMARY KEY, "tenantId" uuid, "organizationId" uuid, "workspaceId" uuid,
            "environmentId" uuid, latest boolean, active boolean, "publishAt" timestamptz,
            "deletedAt" timestamptz, app jsonb
        )`)
        await database.query(`CREATE TABLE xpert_workspace (
            id uuid PRIMARY KEY, "tenantId" uuid, "organizationId" uuid, status text
        )`)
        app = await Test.createTestingModule({ imports: [aiAuthorization] }).compile()
        service = new EnvironmentService(
            database.getRepository(environmentSchema),
            workspaceAccess as unknown as XpertWorkspaceAccessService,
            app.get(AuthorizationService)
        )
    })

    beforeEach(async () => {
        jest.clearAllMocks()
        principal = {
            id: 'visitor',
            type: UserType.COMMUNICATION,
            tenantId,
            principalType: 'client_secret',
            clientSecretId: 'public-session',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
            resourceScope: { kind: 'assistant', xpertId: assistantId },
            requestedOrganizationId: organizationId
        }
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockImplementation(() => principal)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(principal.id)
        jest.spyOn(RequestContext, 'getOrganizationId').mockImplementation(() => principal.requestedOrganizationId)
        await database.query('TRUNCATE environment, xpert, xpert_workspace')
        await database.query('INSERT INTO xpert_workspace (id, "tenantId", "organizationId") VALUES ($1,$2,$3)', [
            workspaceId,
            tenantId,
            organizationId
        ])
        for (const id of [environmentId, otherEnvironmentId]) {
            await database.query(
                `INSERT INTO environment (id,"tenantId","organizationId","workspaceId",name,variables)
                VALUES ($1,$2,$3,$4,'Internal environment','[{"name":"REGION","value":"fixture","type":"default"}]')`,
                [id, tenantId, organizationId, workspaceId]
            )
        }
        await database.query(
            `INSERT INTO xpert (id,"tenantId","organizationId","workspaceId","environmentId",latest,active,"publishAt",app)
            VALUES ($1,$2,$3,$4,$5,true,true,now(),'{"enabled":true,"public":true}')`,
            [assistantId, tenantId, organizationId, workspaceId, environmentId]
        )
    })

    afterEach(() => jest.restoreAllMocks())
    afterAll(async () => {
        await app?.close()
        if (database?.isInitialized) {
            try {
                await database.query(`DROP SCHEMA "${schema}" CASCADE`)
            } finally {
                await database.destroy()
            }
        }
    })

    it('checks workspace and environment against the same live publication on every call', async () => {
        principal.clientSecretBindingType = SecretTokenBindingType.PUBLIC
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(principal)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        const access = new XpertWorkspaceAccessService(
            database.getRepository(workspaceSchema),
            app.get(AuthorizationService)
        )
        const workspace = Object.assign(new XpertWorkspace(), {
            id: workspaceId,
            tenantId,
            organizationId,
            ownerId: principal.id
        })
        const denied = { canRead: false, canRun: false, canWrite: false, canManage: false }
        expect(await access.getCapabilities(workspace)).toEqual({ ...denied, canRead: true, canRun: true })
        for (const update of [
            'latest=false',
            'active=false',
            '"publishAt"=NULL',
            '"deletedAt"=now()',
            '"workspaceId"=gen_random_uuid()',
            '"organizationId"=gen_random_uuid()',
            '"tenantId"=gen_random_uuid()',
            "app='{}'::jsonb"
        ]) {
            await database.query(`UPDATE xpert SET ${update}`)
            expect(await access.getCapabilities(workspace)).toEqual(denied)
            await expect(service.findOneForRuntime(environmentId)).rejects.toThrow(ForbiddenException)
            await database.query(
                `UPDATE xpert SET latest=true,active=true,"publishAt"=now(),"deletedAt"=NULL,"workspaceId"=$1,"organizationId"=$2,"tenantId"=$3,app='{"enabled":true,"public":true}'`,
                [workspaceId, organizationId, tenantId]
            )
        }
        expect(await access.getCapabilities(workspace)).toEqual({ ...denied, canRead: true, canRun: true })
    })

    it('uses the same authorization for PUBLIC and rejects revoked or mismatched scopes', async () => {
        principal.clientSecretBindingType = SecretTokenBindingType.PUBLIC
        await expect(service.findOneForRuntime(environmentId)).resolves.toMatchObject({ id: environmentId })
        await database.query("UPDATE xpert SET app = jsonb_build_object('enabled',true,'public',false)")
        await expect(service.findOneForRuntime(environmentId)).rejects.toThrow(ForbiddenException)
        principal.resourceScope = { kind: 'project', projectId: randomUUID() }
        await expect(service.findOneForRuntime(environmentId)).rejects.toThrow(ForbiddenException)
        expect(workspaceAccess.assertCan).not.toHaveBeenCalled()
    })

    it('loads only the published dependency without granting browsing or editing', async () => {
        await expect(service.findOneForRuntime(environmentId)).resolves.toMatchObject({
            id: environmentId,
            variables: [{ name: 'REGION', value: 'fixture', type: 'default' }]
        })
        expect(workspaceAccess.assertCan).not.toHaveBeenCalled()
        await expect(service.findOne(environmentId)).rejects.toBeInstanceOf(ForbiddenException)
        await expect(service.update(environmentId, { name: 'Changed' })).rejects.toBeInstanceOf(ForbiddenException)
        await expect(service.findOneForRuntime(otherEnvironmentId)).rejects.toBeInstanceOf(ForbiddenException)
    })

    it.each([
        `app = '{"enabled":true,"public":false}'`,
        `app = '{"enabled":false,"public":true}'`,
        'latest = false',
        'active = false',
        '"publishAt" = NULL',
        '"deletedAt" = now()',
        '"environmentId" = NULL',
        '"tenantId" = gen_random_uuid()',
        '"organizationId" = gen_random_uuid()',
        '"workspaceId" = gen_random_uuid()'
    ])('rejects an unavailable or changed publication: %s', async (update) => {
        await database.query(`UPDATE xpert SET ${update}`)
        await expect(service.findOneForRuntime(environmentId)).rejects.toBeInstanceOf(ForbiddenException)
    })

    it.each([
        '"isArchived" = true',
        '"deletedAt" = now()',
        '"tenantId" = gen_random_uuid()',
        '"organizationId" = gen_random_uuid()',
        '"workspaceId" = gen_random_uuid()'
    ])('rejects an unavailable or out-of-scope environment: %s', async (update) => {
        await database.query(`UPDATE environment SET ${update}`)
        await expect(service.findOneForRuntime(environmentId)).rejects.toBeInstanceOf(ForbiddenException)
    })

    it.each(["status = 'archived'", '"tenantId" = gen_random_uuid()', '"organizationId" = gen_random_uuid()'])(
        'rejects an unavailable workspace: %s',
        async (update) => {
            await database.query(`UPDATE xpert_workspace SET ${update}`)
            await expect(service.findOneForRuntime(environmentId)).rejects.toBeInstanceOf(ForbiddenException)
        }
    )

    it('rejects an environment whose workspace no longer exists', async () => {
        await database.query('DELETE FROM xpert_workspace')
        await expect(service.findOneForRuntime(environmentId)).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('does not accept another Assistant audience or organization', async () => {
        principal.resourceScope = { kind: 'assistant', xpertId: randomUUID() }
        await expect(service.findOneForRuntime(environmentId)).rejects.toBeInstanceOf(ForbiddenException)
        principal.resourceScope = { kind: 'assistant', xpertId: assistantId }
        principal.requestedOrganizationId = randomUUID()
        await expect(service.findOneForRuntime(environmentId)).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('supports tenant-scoped publications without weakening nullable scope equality', async () => {
        await database.query('UPDATE xpert SET "organizationId" = NULL, active = NULL')
        await database.query('UPDATE environment SET "organizationId" = NULL')
        await database.query('UPDATE xpert_workspace SET "organizationId" = NULL')
        await expect(service.findOneForRuntime(environmentId)).rejects.toBeInstanceOf(ForbiddenException)
        principal.requestedOrganizationId = null
        await expect(service.findOneForRuntime(environmentId)).resolves.toMatchObject({ id: environmentId })
    })

    it('rejects arbitrary query options, relations and invalid visitor identities', async () => {
        await expect(service.findOneForRuntime({ where: { id: environmentId } })).rejects.toBeInstanceOf(
            ForbiddenException
        )
        await expect(service.findOneForRuntime(environmentId, { relations: ['workspace'] })).rejects.toBeInstanceOf(
            ForbiddenException
        )
        principal.type = UserType.USER
        await expect(service.findOneForRuntime(environmentId)).rejects.toBeInstanceOf(ForbiddenException)
    })
})
