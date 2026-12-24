import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common'
import {
    AGENT_WORKBENCH_SLOT,
    GENERAL_PROJECT_TYPE,
    WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND
} from '@xpert-ai/contracts'
import { ViewExtensionService } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { ProjectApplicationService } from '../../xpert-project/services/project-application.service'
import { XpertProjectTypeService } from '../../xpert-project/services/project-type.service'
import type { CreationTeamQuery, ManualProjectInput } from './manual-project.schema'

@Injectable()
export class ManualProjectService {
    constructor(
        private readonly types: XpertProjectTypeService,
        private readonly projects: ProjectApplicationService,
        private readonly views: ViewExtensionService
    ) {}

    private async checkView({ viewKey, xpertId }: CreationTeamQuery, projectId?: string) {
        if (!viewKey) return
        const manifests = await this.views.listSlotViews('agent', xpertId, AGENT_WORKBENCH_SLOT, {
            runtimeScope: { projectId }
        })
        if (
            !manifests.some(
                (view) =>
                    view.key === viewKey &&
                    view.visible !== false &&
                    view.clientCommands?.some(({ key }) => key === WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND)
            )
        ) {
            throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        }
    }

    async team(query: CreationTeamQuery, projectId?: string) {
        await this.checkView(query, projectId)
        const { projectType, assistants, roles } = await this.types.applicationAssistants(query.xpertId, 'preview')
        return { projectType, assistants, roles }
    }

    async create(input: ManualProjectInput, scope: CreationTeamQuery, projectId?: string) {
        const { name, projectType, xpertIds } = input
        const { xpertId } = scope
        if (projectType.applicationKey === GENERAL_PROJECT_TYPE.applicationKey) {
            const { items, defaultProjectType } = await this.types.list(xpertId)
            const unclassified =
                !items.length &&
                !defaultProjectType &&
                projectType.projectTypeKey === GENERAL_PROJECT_TYPE.projectTypeKey
            const advertised = items.some(
                (type) =>
                    type.applicationKey === projectType.applicationKey &&
                    type.projectTypeKey === projectType.projectTypeKey &&
                    type.available &&
                    type.binding.kind === 'project'
            )
            // An unclassified Assistant may create General. Other platform types must be advertised.
            if (scope.viewKey || xpertIds.length !== 1 || xpertIds[0] !== xpertId || !(unclassified || advertised)) {
                throw new ConflictException(t('server-ai:Error.ProjectTypeUnavailable'))
            }
            const project = await this.projects.create({
                name,
                projectType: { applicationKey: projectType.applicationKey, projectTypeKey: projectType.projectTypeKey },
                xpertIds: [xpertId]
            })
            return { id: project.id, name: project.name, status: project.status }
        }

        await this.checkView(scope, projectId)
        const team = await this.types.applicationAssistants(xpertId, input.xpertIds)
        if (
            team.projectType.applicationKey !== projectType.applicationKey ||
            team.projectType.projectTypeKey !== projectType.projectTypeKey
        ) {
            throw new ConflictException(t('server-ai:Error.ProjectApplicationAssistantsUnavailable'))
        }
        const project = await this.projects.create(
            { name, projectType: team.projectType, xpertIds: team.assistants.map((item) => item.id) },
            team.installationId
        )
        return { id: project.id, name: project.name, status: project.status }
    }
}
