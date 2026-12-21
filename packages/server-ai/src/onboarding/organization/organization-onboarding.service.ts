// Organization completion and personal deferrals have different owners. Serialize
// progress writes per owner; application lifecycle records remain authoritative.
import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import {
    BosiEntryState,
    DeferEntryOnboardingTask,
    ITenantSetting,
    OrganizationApplicationOnboardingProgress,
    OrganizationOnboardingContext,
    SaveOrganizationOnboardingProgress,
    SavePersonalOnboardingProgress
} from '@xpert-ai/contracts'
import { TenantSettingGetCommand } from '@xpert-ai/server-core'
import { getConfig } from '@xpert-ai/server-config'
import { t } from 'i18next'
import { GetBosiEntryStateQuery } from '../../assistant-binding/bosi/queries/index'
import { PluginApplicationService } from '../../plugin-resource/application/plugin-application.service'
import { OnboardingApplicationCatalogService } from '../applications/onboarding-application-catalog.service'
import { OrganizationOnboardingScopeService } from './organization-onboarding-scope.service'
import { OrganizationOnboarding, UserOrganizationOnboarding } from './organization-onboarding.entity'
import { initialPersonalOnboarding } from './organization-onboarding.schema'

type EntryScope = Awaited<ReturnType<OrganizationOnboardingScopeService['context']>>

@Injectable()
export class OrganizationOnboardingService {
    constructor(
        private readonly database: DataSource,
        private readonly scope: OrganizationOnboardingScopeService,
        private readonly commands: CommandBus,
        private readonly queries: QueryBus,
        private readonly catalog: OnboardingApplicationCatalogService,
        private readonly applications: PluginApplicationService
    ) {}

    async context(): Promise<OrganizationOnboardingContext> {
        const scope = await this.scope.context()
        const [personal, applications, bosiState] = await Promise.all([
            this.personalRecord(scope),
            scope.canManageApplications ? this.organizationRecord(scope) : null,
            scope.canCreateBosi
                ? this.queries.execute<GetBosiEntryStateQuery, BosiEntryState>(new GetBosiEntryStateQuery())
                : Promise.resolve<BosiEntryState>('unavailable')
        ])
        return {
            organization: scope.organization,
            enabled: !getConfig().appPlatform,
            canManageApplications: scope.canManageApplications,
            canCreateBosi: scope.canCreateBosi,
            applications: applications?.progress ?? null,
            personal: personal.progress,
            bosiState
        }
    }

    /** The app directory only needs shared progress, never a personal Bosi setup lookup. */
    async applicationContext() {
        const scope = await this.scope.context(true)
        const { progress } = await this.organizationRecord(scope)
        return { organization: scope.organization.name, progress }
    }

    private organizationWhere(scope: EntryScope) {
        return { tenantId: scope.tenantId, organizationId: scope.organizationId }
    }

    private personalWhere(scope: EntryScope) {
        return { ...this.organizationWhere(scope), userId: scope.userId }
    }

    private async organizationRecord(scope: EntryScope) {
        const repository = this.database.getRepository(OrganizationOnboarding)
        const where = this.organizationWhere(scope)
        const existing = await repository.findOneBy(where)
        if (existing) return existing
        // Only the exact default organization inherits an explicitly completed system setup.
        const settings = scope.organization.isDefault
            ? await this.commands.execute<TenantSettingGetCommand, ITenantSetting>(new TenantSettingGetCommand())
            : null
        const progress: OrganizationApplicationOnboardingProgress = {
            status: settings?.onboardingStep === 'complete' ? 'completed' : 'not_started',
            revision: 0,
            selectedApplications: [],
            currentApplication: null
        }
        await repository
            .createQueryBuilder()
            .insert()
            .values({ ...where, progress })
            .orIgnore()
            .execute()
        return repository.findOneByOrFail(where)
    }

    private async personalRecord(scope: EntryScope) {
        const repository = this.database.getRepository(UserOrganizationOnboarding)
        const where = this.personalWhere(scope)
        const existing = await repository.findOneBy(where)
        if (existing) return existing
        await repository
            .createQueryBuilder()
            .insert()
            .values({ ...where, progress: initialPersonalOnboarding() })
            .orIgnore()
            .execute()
        return repository.findOneByOrFail(where)
    }

    private assertRevision(actual: number, expected: number) {
        if (actual !== expected) throw new ConflictException(t('server-ai:Error.EntryOnboardingConflict'))
    }

    async saveApplications(input: SaveOrganizationOnboardingProgress) {
        const scope = await this.scope.context(true)
        const catalog = await this.catalog.identities()
        const visible = (pluginName: string, appName: string) =>
            catalog.some((app) => app.pluginName === pluginName && app.appName === appName)
        for (const app of [
            ...input.selectedApplications,
            ...(input.currentApplication ? [input.currentApplication] : [])
        ]) {
            if (!visible(app.pluginName, app.appName))
                throw new BadRequestException(t('server-ai:Error.EntryOnboardingInvalidInput'))
        }
        await this.organizationRecord(scope)
        return this.database.transaction(async (manager) => {
            const repository = manager.getRepository(OrganizationOnboarding)
            const record = await repository.findOneOrFail({
                where: this.organizationWhere(scope),
                lock: { mode: 'pessimistic_write' }
            })
            this.assertRevision(record.progress.revision, input.revision)
            record.progress = {
                ...input,
                revision: input.revision + 1,
                status: record.progress.status === 'completed' ? 'completed' : 'in_progress'
            }
            record.updatedById = scope.userId
            await repository.save(record)
            return record.progress
        })
    }

    async completeApplications(revision: number) {
        const scope = await this.scope.context(true)
        await this.organizationRecord(scope)
        return this.database.transaction(async (manager) => {
            const repository = manager.getRepository(OrganizationOnboarding)
            const record = await repository.findOneOrFail({
                where: this.organizationWhere(scope),
                lock: { mode: 'pessimistic_write' }
            })
            this.assertRevision(record.progress.revision, revision)
            if (record.progress.status === 'completed') return record.progress
            if (!record.progress.selectedApplications.length && (await this.catalog.identities()).length)
                throw new BadRequestException(t('server-ai:Error.EntryOnboardingApplicationsRequired'))
            for (const app of record.progress.selectedApplications) {
                await this.catalog.assertPluginsReady(app.pluginName, app.appName)
                const detail = await this.applications.getDetail(app.pluginName, app.appName, 'organization', {
                    setup: true
                })
                if (detail.status.status !== 'ready')
                    throw new ConflictException(t('server-ai:Error.EntryOnboardingApplicationsPending'))
            }
            record.progress = { ...record.progress, revision: revision + 1, status: 'completed' }
            record.updatedById = scope.userId
            await repository.save(record)
            return record.progress
        })
    }

    async savePersonal(input: SavePersonalOnboardingProgress) {
        const scope = await this.scope.context()
        if (input.task === 'bosi' && !scope.canCreateBosi)
            throw new ForbiddenException(t('server-ai:Error.EntryOnboardingForbidden'))
        await this.personalRecord(scope)
        return this.database.transaction(async (manager) => {
            const repository = manager.getRepository(UserOrganizationOnboarding)
            const record = await repository.findOneOrFail({
                where: this.personalWhere(scope),
                lock: { mode: 'pessimistic_write' }
            })
            this.assertRevision(record.progress.revision, input.revision)
            if (input.task === 'bosi') record.progress.bosi = input.progress
            else record.progress.menu = input.progress
            record.progress.revision++
            await repository.save(record)
            return record.progress
        })
    }

    async defer(task: DeferEntryOnboardingTask, deferred: boolean) {
        const scope = await this.scope.context(task === 'applications')
        if (task === 'bosi' && !scope.canCreateBosi)
            throw new ForbiddenException(t('server-ai:Error.EntryOnboardingForbidden'))
        await this.personalRecord(scope)
        return this.database.transaction(async (manager) => {
            const repository = manager.getRepository(UserOrganizationOnboarding)
            const record = await repository.findOneOrFail({
                where: this.personalWhere(scope),
                lock: { mode: 'pessimistic_write' }
            })
            if (task === 'applications') record.progress.applicationsDeferred = deferred
            else record.progress[task].deferred = deferred
            record.progress.revision++
            await repository.save(record)
            return record.progress
        })
    }
}
