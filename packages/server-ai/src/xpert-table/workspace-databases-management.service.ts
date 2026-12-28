import { BadRequestException, Injectable } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { PermissionsEnum } from '@xpert-ai/contracts'
import type { IDataSource, IDSSchema, IDSTable, IUser } from '@xpert-ai/contracts'
import { DataSourceService } from '@xpert-ai/server-core'
import { createHash } from 'node:crypto'
import { WorkspaceManagementTargetResolver } from '../xpert-workspace/workspace-management-target-resolver.service'
import type {
    WorkspaceDatabaseHealthInput,
    WorkspaceDatabaseRefInput,
    WorkspaceDatabaseSchemasInput,
    WorkspaceDatabaseTablesInput,
    WorkspaceDatabasesCatalogInput
} from './workspace-databases-management.schemas'

const MAX_PAGE_SIZE = 50
const MAX_SCHEMA_COUNT = 100
const MAX_TABLE_COUNT = 500
const MAX_COLUMN_COUNT = 200
const MAX_TEXT = 500

type ManagementStatus = 'ok' | 'not_found' | 'ambiguous' | 'rejected' | 'unavailable' | 'conflict'
type ManagementResult = { status: ManagementStatus; summary: string; [key: string]: unknown }
type DataSourceItem = {
    id: string
    name?: string
    type?: { type?: string; protocol?: string }
}
type DatabaseResolution =
    | { status: 'ok'; database: DataSourceItem }
    | ({ status: Exclude<ManagementStatus, 'ok'>; summary: string } & Record<string, unknown>)

function text(value: unknown, limit = MAX_TEXT): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : undefined
}

function digest(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function safeColumn(column: NonNullable<IDSTable['columns']>[number]) {
    return {
        name: text(column.name, 200),
        label: text(column.label, 300),
        type: column.type,
        dataType: text(column.dataType, 200),
        nullable: column.nullable,
        position: column.position,
        comment: text(column.comment, 500)
    }
}

function safeTable(table: IDSTable) {
    const columns = (table.columns ?? []).slice(0, MAX_COLUMN_COUNT).map(safeColumn)
    return {
        schema: text(table.schema, 200),
        name: text(table.name, 200),
        label: text(table.label, 300),
        columnCount: table.columns?.length ?? 0,
        columns,
        columnsTruncated: (table.columns?.length ?? 0) > MAX_COLUMN_COUNT
    }
}

function safeSchema(schema: IDSSchema) {
    const tables = (schema.tables ?? []).slice(0, MAX_TABLE_COUNT).map(safeTable)
    return {
        catalog: text(schema.catalog, 200),
        schema: text(schema.schema, 200),
        name: text(schema.name, 200),
        label: text(schema.label, 300),
        type: text(schema.type, 100),
        tableCount: schema.tables?.length ?? 0,
        tables,
        tablesTruncated: (schema.tables?.length ?? 0) > MAX_TABLE_COUNT
    }
}

function sourceSummary(source: DataSourceItem) {
    return {
        id: source.id,
        name: text(source.name, 200),
        type: text(source.type?.type, 100),
        protocol: text(source.type?.protocol, 100),
        revision: digest({ id: source.id, name: source.name, type: source.type?.type, protocol: source.type?.protocol })
    }
}

@Injectable()
export class WorkspaceDatabasesManagementService {
    constructor(
        private readonly dataSources: DataSourceService,
        private readonly targetResolver: WorkspaceManagementTargetResolver
    ) {}

    async catalog(projectId: string | undefined, input: WorkspaceDatabasesCatalogInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireDataSourceView()
        this.requireUser()
        const page = input.page ?? 1
        const pageSize = Math.min(input.pageSize ?? 20, MAX_PAGE_SIZE)
        const search = input.search?.trim().toLocaleLowerCase()
        const result = await this.dataSources.findSqlDataSources()
        const mapped = ((result.items ?? []) as DataSourceItem[]).map(sourceSummary).filter((item) => {
            if (!search) return true
            return [item.id, item.name, item.type, item.protocol]
                .filter(Boolean)
                .some((value) => String(value).toLocaleLowerCase().includes(search))
        })
        const skip = (page - 1) * pageSize
        const items = mapped.slice(skip, skip + pageSize)
        return {
            status: 'ok',
            summary: `Found ${mapped.length} SQL databases available to the current organization.`,
            projectId: target.target.projectId,
            workspaceId: target.target.workspaceId,
            page,
            pageSize,
            total: mapped.length,
            items
        }
    }

    async schemas(projectId: string | undefined, input: WorkspaceDatabaseSchemasInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireDataSourceView()
        const source = await this.resolveDatabase(input.databaseRef)
        if (source.status !== 'ok' || !source.database) return this.asManagementResult(source)
        try {
            const rawSchemas = await this.dataSources.getCatalogs(source.database.id)
            const schemas = rawSchemas.slice(0, MAX_SCHEMA_COUNT).map(safeSchema)
            const revision = digest(schemas)
            if (input.expectedRevision && input.expectedRevision !== revision)
                return this.revisionConflict(input.expectedRevision, revision)
            return {
                status: 'ok',
                summary: `Listed schemas for database ${source.database.id}.`,
                database: sourceSummary(source.database),
                revision,
                total: schemas.length,
                schemas,
                truncated: rawSchemas.length > MAX_SCHEMA_COUNT
            }
        } catch {
            return this.unavailable(
                'Database schema inspection is unavailable.',
                'database_schema_unavailable',
                source.database.id
            )
        }
    }

    async tables(projectId: string | undefined, input: WorkspaceDatabaseTablesInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireDataSourceView()
        const source = await this.resolveDatabase(input.databaseRef)
        if (source.status !== 'ok' || !source.database) return this.asManagementResult(source)
        try {
            const raw = await this.dataSources.getSchema(source.database.id, input.schema, input.table)
            const allTablesRaw = raw.flatMap((schema) =>
                (schema.tables ?? []).map((table) => ({
                    ...table,
                    schema: table.schema ?? schema.schema ?? schema.name
                }))
            )
            const allTables = allTablesRaw.slice(0, MAX_TABLE_COUNT)
            const search = input.search?.trim().toLocaleLowerCase()
            const filtered = allTables.filter((table) => {
                if (!search) return true
                return [table.name, table.label, table.schema]
                    .filter(Boolean)
                    .some((value) => String(value).toLocaleLowerCase().includes(search))
            })
            const page = input.page ?? 1
            const pageSize = Math.min(input.pageSize ?? 20, MAX_PAGE_SIZE)
            const skip = (page - 1) * pageSize
            const items = filtered.slice(skip, skip + pageSize).map(safeTable)
            const revision = digest(filtered.map(safeTable))
            if (input.expectedRevision && input.expectedRevision !== revision)
                return this.revisionConflict(input.expectedRevision, revision)
            return {
                status: 'ok',
                summary: `Listed tables for database ${source.database.id}.`,
                database: sourceSummary(source.database),
                schema: input.schema,
                page,
                pageSize,
                total: filtered.length,
                revision,
                items,
                truncated: allTablesRaw.length > MAX_TABLE_COUNT
            }
        } catch {
            return this.unavailable(
                'Database table metadata is unavailable.',
                'database_tables_unavailable',
                source.database.id
            )
        }
    }

    async health(projectId: string | undefined, input: WorkspaceDatabaseHealthInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireDataSourceView()
        const source = await this.resolveDatabase(input.databaseRef)
        if (source.status !== 'ok' || !source.database) return this.asManagementResult(source)
        const started = Date.now()
        try {
            await this.dataSources.ping(source.database.id, source.database as IDataSource)
            return {
                status: 'ok',
                summary: `Database ${source.database.name} is reachable.`,
                database: sourceSummary(source.database),
                health: { status: 'healthy', checkedAt: new Date().toISOString(), latencyMs: Date.now() - started }
            }
        } catch {
            return {
                status: 'unavailable',
                summary: `Database ${source.database.name} health check failed.`,
                code: 'database_health_unavailable',
                database: sourceSummary(source.database),
                health: { status: 'unhealthy', checkedAt: new Date().toISOString(), latencyMs: Date.now() - started }
            }
        }
    }

    private async resolveTarget(projectId?: string) {
        return this.targetResolver.resolve(projectId)
    }

    private async resolveDatabase(ref: WorkspaceDatabaseRefInput): Promise<DatabaseResolution> {
        const result = await this.dataSources.findSqlDataSources()
        const matches = ((result.items ?? []) as DataSourceItem[]).filter((item) => {
            if (ref.id) return item.id === ref.id
            return item.name === ref.name
        })
        if (!matches.length) return { status: 'not_found', summary: 'No SQL database matched the provided reference.' }
        if (matches.length > 1)
            return {
                status: 'ambiguous',
                summary: 'Multiple SQL databases matched the provided name.',
                candidates: matches.slice(0, 20).map(sourceSummary)
            }
        return { status: 'ok', database: matches[0] }
    }

    private requireUser(): IUser {
        const user = RequestContext.currentUser()
        if (!user?.id)
            throw new BadRequestException('Authenticated request context is required for database management.')
        return user
    }

    private requireDataSourceView() {
        RequestContext.hasPermission(PermissionsEnum.DATA_SOURCE_VIEW, true)
    }

    private revisionConflict(expectedRevision: string, currentRevision: string): ManagementResult {
        return {
            status: 'conflict',
            summary: 'Database metadata changed after it was inspected. Refresh before continuing.',
            code: 'revision_conflict',
            expectedRevision,
            currentRevision
        }
    }

    private asManagementResult(result: DatabaseResolution): ManagementResult {
        if (result.status === 'ok') throw new Error('Expected an unsuccessful database resolution.')
        return result
    }

    private unavailable(summary: string, code: string, databaseId: string): ManagementResult {
        return { status: 'unavailable', summary, code, databaseId }
    }
}
