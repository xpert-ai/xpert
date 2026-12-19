import { projectOverviewAction } from './services/project-action.policy'
import { AssistantOperations } from '../authorization/assistant-operations'
import { getPublicXpertSessionAssistantId } from '../ai/public-xpert-principal'
import { projectReadScope } from '../authorization/project.policy'
import { ConversationProjectMoveService } from './services/conversation-project-move'
import { runtimeProject } from './dto/runtime-project'
import { z } from 'zod/v3'
import { XpertProjectPlanningController } from './project-planning.controller'
import { XpertProjectTypeService } from './services/project-type.service'
import {
    AIPermissionsEnum,
    SecretTokenBindingType,
    type ConversationProjectMoveConfirmation,
    IKnowledgebase,
    IPagination,
    IXpertProject,
    IXpertProjectAsset,
    IXpertProjectAutomation,
    IXpertProjectCreateInput,
    IXpertToolset,
    TXpertProjectMemberRole,
    TXpertProjectSkillFile
} from '@xpert-ai/contracts'
import { getErrorMessage } from '@xpert-ai/server-common'
import {
    Public,
    AllowClientSecretBindings,
    Permissions,
    ResourceEndpointPermission,
    ResourceAction,
    PaginationParams,
    ParseJsonPipe,
    ZodValidationPipe,
    TransformInterceptor,
    UploadFileCommand,
    requireFileAssetDestination
} from '@xpert-ai/server-core'
import {
    ParseUUIDPipe,
    BadRequestException,
    ForbiddenException,
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    HttpStatus,
    Inject,
    Logger,
    NotFoundException,
    Param,
    Patch,
    Post,
    Put,
    Query,
    UploadedFile,
    UseGuards,
    UseInterceptors,
    UsePipes
} from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { FindOptionsWhere } from 'typeorm'
import { t } from 'i18next'
import { ProjectUpdateInputDTO, XpertProjectDto, createProjectUpdateValidationPipe } from './dto'
import { XpertProject } from './entities/project.entity'
import { XpertProjectTask } from './entities/project-task.entity'
import {
    ProjectPermission,
    RequireProjectAction,
    XpertProjectAuthGuard,
    XpertProjectFeatureGuard,
    XpertProjectGuard,
    XpertProjectOwnerGuard,
    XpertProjectPermissionGuard
} from './guards'
import { XpertProjectService } from './project.service'
import { VOLUME_CLIENT, VolumeClient } from '../shared/volume'
import {
    XpertProjectActivityService,
    XpertProjectAssetService,
    XpertProjectAutomationService,
    XpertProjectPlanService
} from './services'
import { XpertProjectAccessService } from './services/project-access.service'
import { XpertProjectContentService } from './services/project-content.service'
import { XpertProjectMembershipService } from './services/project-membership.service'
import { XpertProjectInvitationService } from './services/project-invitation.service'
import { XpertProjectWorkspaceFilesService } from './services/project-workspace-files.service'

const PROJECT_WORKSPACE_FILE_UPLOAD_MAX_BYTES = 10 * 1024 * 1024
const PROJECT_SKILL_ARCHIVE_MAX_BYTES = 25 * 1024 * 1024

@ApiTags('XpertProject')
@ApiBearerAuth()
@Public()
@UseInterceptors(TransformInterceptor)
@UseGuards(XpertProjectAuthGuard, XpertProjectFeatureGuard, XpertProjectPermissionGuard)
@ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
@Controller()
export class XpertProjectController extends XpertProjectPlanningController {
    readonly #logger = new Logger(XpertProjectController.name)
    constructor(
        private readonly service: XpertProjectService,
        private readonly projectTypes: XpertProjectTypeService,
        private readonly commandBus: CommandBus,
        private readonly planService: XpertProjectPlanService,
        private readonly activityService: XpertProjectActivityService,
        private readonly assetService: XpertProjectAssetService,
        private readonly automationService: XpertProjectAutomationService,
        private readonly accessService: XpertProjectAccessService,
        private readonly contentService: XpertProjectContentService,
        private readonly membershipService: XpertProjectMembershipService,
        private readonly invitationService: XpertProjectInvitationService,
        private readonly projectWorkspaceFilesService: XpertProjectWorkspaceFilesService,
        @Inject(VOLUME_CLIENT)
        private readonly volumeClient: VolumeClient,
        private readonly conversationMoves: ConversationProjectMoveService
    ) {
        super(service, planService, activityService, automationService)
    }

    @Get('conversation-move/:threadId')
    pendingConversationMove(@Param('threadId') threadId: string) {
        return this.conversationMoves.pending(threadId)
    }

    @Post('conversation-move')
    confirmConversationMove(@Body() input: unknown) {
        return this.conversationMoves.confirm(input)
    }

    @Delete('conversation-move/:threadId/:requestId')
    dismissConversationMove(@Param('threadId') threadId: string, @Param('requestId') requestId: string) {
        return this.conversationMoves.dismiss(threadId, requestId)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_CREATE)
    @Post('import')
    async importDsl(@Body() input: unknown) {
        return new XpertProjectDto(await this.service.importProject(input))
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @AllowClientSecretBindings(SecretTokenBindingType.PUBLIC)
    @Permissions(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @ResourceAction(projectOverviewAction)
    @Get('overview')
    async overview(@Query('projectId') projectId?: string) {
        const scope = projectReadScope(projectId, projectOverviewAction)
        if (scope) return this.service.getOverviewSummary(scope.projectId, scope.tenantId, scope.organizationId)
        const id = projectId?.trim()
        if (!id) return this.service.findAllMy({ take: 25, skip: 0, order: {}, where: {}, withDeleted: false })
        await this.service.assertProjectAccess(id)
        const [plans, tasks, assets, assetTotal, activities, automations] = await Promise.all([
            this.planService.list(id),
            this.service.getTasks(id, {
                take: 100,
                skip: 0,
                order: {},
                where: {},
                relations: ['steps'],
                withDeleted: false
            }),
            this.assetService.list(id, undefined, undefined, { take: 100, skip: 0 }),
            this.assetService.countProjectAssets(id),
            this.activityService.list(id, 20),
            this.automationService.list(id, { includeRuns: false })
        ])
        return {
            project: await this.service.findOne(id, {
                relations: ['owner', 'members', 'workspace', 'xperts', 'toolsets', 'knowledges']
            }),
            plans,
            tasks,
            assets,
            assetTotal,
            activities,
            automations
        }
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_CREATE)
    @HttpCode(HttpStatus.CREATED)
    @Post()
    async create(
        @Body() entity: IXpertProjectCreateInput & Partial<Omit<ConversationProjectMoveConfirmation, 'target'>>
    ): Promise<XpertProject> {
        if ('moveFromConversationId' in entity) {
            const { projectId } = await this.conversationMoves.confirm({
                requestId: entity.requestId,
                threadId: entity.threadId,
                shareHistory: entity.shareHistory,
                moveFromConversationId: entity.moveFromConversationId,
                target: { mode: 'create', name: entity.name }
            })
            return this.service.findOne(projectId, { relations: ['owner', 'members', 'xperts', 'copilotModel'] })
        }
        const { xpertIds, toolsetIds, knowledgebaseIds, memberIds, ...projectInput } = entity
        void toolsetIds
        void knowledgebaseIds
        const project = await this.service.createProject({
            ...projectInput,
            xpertIds,
            status: projectInput.status ?? 'active',
            settings: {
                instruction: projectInput.settings?.instruction ?? '',
                mode: projectInput.settings?.mode,
                managementMode: projectInput.settings?.managementMode ?? 'simple'
            }
        })

        const initialMemberIds = [
            ...new Set(
                (memberIds ?? []).map((id) => id?.trim()).filter((id): id is string => !!id && id !== project.ownerId)
            )
        ]

        for (const memberId of initialMemberIds) await this.membershipService.add(project.id, memberId, 'member')

        await this.planService.ensureDefaults(project.id)
        await this.activityService.record(project.id, {
            type: 'project.created',
            summary: `Project ${project.name} created`,
            entityType: 'project',
            entityId: project.id,
            payload: {
                xpertCount: project.xperts?.length ?? 0,
                // Deprecated direct capability selections are intentionally ignored.
                toolsetCount: 0,
                knowledgebaseCount: 0,
                memberCount: initialMemberIds.length
            }
        })
        return this.service.findOne(project.id, {
            relations: ['owner', 'members', 'xperts', 'copilotModel']
        })
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @Get('types')
    listTypes(@Query('xpertId') xpertId?: string) {
        return this.projectTypes.list(xpertId)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @Get('type-entry')
    projectTypeEntry(
        @Query('applicationKey') applicationKey: string,
        @Query('projectTypeKey') projectTypeKey: string,
        @Query('projectId') projectId?: string,
        @Query('xpertId') xpertId?: string,
        @Query(
            'pipelineNodeId',
            new ZodValidationPipe(
                z.string().uuid().optional(),
                () => new BadRequestException(t('server-ai:Error.ProjectPipelineConfigurationInvalid'))
            )
        )
        pipelineNodeId?: string
    ) {
        return this.projectTypes.entry({ applicationKey, projectTypeKey }, { projectId, xpertId, pipelineNodeId })
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @AllowClientSecretBindings(SecretTokenBindingType.PUBLIC)
    @ResourceEndpointPermission(AIPermissionsEnum.CHAT_VIEW)
    @ResourceAction(AssistantOperations.ReadProjectDirectory)
    @Get('available')
    async findAvailable(
        @Query('xpertId') xpertId?: string,
        @Query('status') status?: 'active' | 'archived' | 'all',
        @Query('skip') skip?: string,
        @Query('take') take?: string,
        @Query('applicationKey') applicationKey?: string,
        @Query('projectTypeKey') projectTypeKey?: string,
        @Query('search') search?: string,
        @Query('unclassified') unclassified?: string,
        @Query('manageableOnly') manageableOnly?: string
    ) {
        const publicAssistantId = getPublicXpertSessionAssistantId()
        const requestedXpertId = xpertId?.trim()
        if (publicAssistantId && requestedXpertId && requestedXpertId !== publicAssistantId) {
            throw new ForbiddenException()
        }
        const effectiveXpertId = publicAssistantId ?? requestedXpertId
        if (!effectiveXpertId) {
            throw new BadRequestException(
                t('server-ai:Error.ProjectXpertIdRequired', { defaultValue: 'A Project Xpert ID is required' })
            )
        }
        const query = {
            xpertId: effectiveXpertId,
            filter: { applicationKey, projectTypeKey, search, unclassified: unclassified === 'true' },
            skip: Math.max(Number(skip) || 0, 0),
            take: Math.min(Math.max(Number(take) || 25, 1), 100)
        }
        if (publicAssistantId) return this.service.findPublicAssistantProjects(query)
        const page = await this.service.findAvailableForXpert({
            ...query,
            ...(manageableOnly === 'true' ? { manageableOnly: true } : {}),
            status
        })
        return {
            ...page,
            items: page.items.map((project) => ({
                ...runtimeProject(project),
                myRole: project.myRole,
                canEdit: project.canEdit,
                canManage: project.canManage
            }))
        }
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @Get('')
    async findAll(
        @Query('data', ParseJsonPipe) params: PaginationParams<XpertProject>
    ): Promise<IPagination<XpertProject>> {
        return this.service.findAllMy(params)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @Get('count')
    async getCount(@Query('$where', ParseJsonPipe) where?: FindOptionsWhere<XpertProject>): Promise<number> {
        return (await this.service.findAllMy({ where, take: 1, skip: 0 })).total
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @Get('pagination')
    async pagination(
        @Query('data', ParseJsonPipe) params?: PaginationParams<XpertProject>
    ): Promise<IPagination<XpertProject>> {
        return this.service.findAllMy(params)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard)
    @Put(':id/workspace')
    async bindWorkspace(@Param('id') _id: string, @Body() _input: { workspaceId?: string }) {
        throw new BadRequestException(
            t('server-ai:Error.ProjectWorkspaceBindingDeprecated', {
                defaultValue: 'Projects no longer bind to a Workspace'
            })
        )
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @UseGuards(XpertProjectGuard)
    @UsePipes(createProjectUpdateValidationPipe())
    @Put(':id')
    async update(@Param('id') id: string, @Body() entity: ProjectUpdateInputDTO) {
        const project = await this.service.update(id, entity)
        await this.activityService.record(id, {
            type: 'project.updated',
            summary: 'Project configuration updated',
            entityType: 'project',
            entityId: id
        })
        return new XpertProjectDto(project)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard, XpertProjectOwnerGuard)
    @Delete(':id')
    async delete(@Param('id') id: string) {
        return this.service.deleteProject(id)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard, XpertProjectOwnerGuard)
    @Delete(':id/soft')
    async softRemove(@Param('id') id: string) {
        return this.service.softRemoveProject(id)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard)
    @Put(':id/recover')
    async recover(@Param('id') id: string) {
        return this.service.softRecover(id)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard)
    @Post(':id/archive')
    async archive(@Param('id') id: string) {
        const project = await this.service.archive(id)
        await this.activityService.record(id, {
            type: 'project.archived',
            summary: `Project ${project.name} archived`,
            entityType: 'project',
            entityId: id
        })
        return new XpertProjectDto(project)
    }

    @ApiOperation({ summary: 'find my all' })
    @ApiResponse({
        status: HttpStatus.OK,
        description: 'Found my records'
    })
    @Get('my')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    async findAllMyProjects(
        @Query('data', ParseJsonPipe) params: PaginationParams<XpertProject>,
        @Query('applicationKey') applicationKey?: string,
        @Query('projectTypeKey') projectTypeKey?: string,
        @Query('search') search?: string,
        @Query('unclassified') unclassified?: string
    ) {
        const result = await this.service.findAllMy(params, {
            applicationKey,
            projectTypeKey,
            search,
            unclassified: unclassified === 'true'
        })
        return { ...result, items: result.items.map(runtimeProject) }
    }

    @Get(':id')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @UseGuards(XpertProjectGuard)
    async getXpertProject(@Param('id') id: string) {
        const project = await this.service.findOne(id, {
            relations: ['createdBy', 'owner', 'members', 'xperts', 'copilotModel']
        })
        return runtimeProject(new XpertProjectDto(project))
    }

    @Post(':id/duplicate')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_CREATE)
    @UseGuards(XpertProjectGuard)
    async duplicateProject(@Param('id') id: string) {
        const project = await this.service.duplicate(id)
        return new XpertProjectDto(project)
    }

    @UseGuards(XpertProjectGuard)
    @Get(':id/export')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    async exportDsl(@Param('id') id: string) {
        return {
            data: await this.service.exportProject(id)
        }
    }

    @Get(':id/xperts')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @UseGuards(XpertProjectGuard)
    async getXperts(@Param('id') id: string, @Query('data', ParseJsonPipe) params: PaginationParams<IXpertProject>) {
        return this.service.getXperts(id, params)
    }

    @Get(':id/available-xperts')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard)
    async getAvailableXperts(@Param('id') id: string, @Query('skip') skip?: string, @Query('take') take?: string) {
        return this.service.getAvailableXperts(id, {
            skip: Math.max(Number(skip) || 0, 0),
            take: Math.min(Math.max(Number(take) || 50, 1), 100)
        })
    }

    @Put(':id/xperts/:xpert')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard)
    async updateXperts(@Param('id') id: string, @Param('xpert') xpertId: string) {
        return this.service.addXpert(id, xpertId)
    }

    @Put(':id/assistant')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard)
    async setAssistant(@Param('id') id: string, @Body() input: { xpertId?: string }) {
        const xpertId = input?.xpertId?.trim()
        if (!xpertId) {
            throw new BadRequestException(
                t('server-ai:Error.ProjectXpertSelectionRequired', { defaultValue: 'A Project Xpert is required' })
            )
        }
        return new XpertProjectDto(await this.service.setAssistant(id, xpertId))
    }

    @Delete(':id/xperts/:xpert')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard)
    async removeXpert(@Param('id') id: string, @Param('xpert') xpertId: string) {
        return this.service.removeXpert(id, xpertId)
    }

    @Get(':id/conversations')
    @AllowClientSecretBindings(SecretTokenBindingType.PUBLIC)
    @ResourceEndpointPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @RequireProjectAction('conversation.read')
    @UseGuards(XpertProjectGuard)
    getConversations(@Param('id') id: string) {
        return this.service.conversations(id)
    }

    @Get(':id/conversations/:conversationId/messages')
    @AllowClientSecretBindings(SecretTokenBindingType.PUBLIC)
    @ResourceEndpointPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @RequireProjectAction('conversation.read')
    @UseGuards(XpertProjectGuard)
    transcript(@Param('id') id: string, @Param('conversationId', ParseUUIDPipe) conversationId: string) {
        return this.service.transcript(id, conversationId)
    }

    @Get(':id/toolsets')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @UseGuards(XpertProjectGuard)
    async getToolsets(@Param('id') id: string, @Query('data', ParseJsonPipe) params: PaginationParams<IXpertToolset>) {
        return this.service.getToolsets(id, params)
    }

    @Put(':id/toolsets/:toolset')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @UseGuards(XpertProjectGuard)
    async updateToolsets(@Param('id') id: string, @Param('toolset') toolsetId: string) {
        await this.service.addToolset(id, toolsetId)
    }

    @Delete(':id/toolsets/:toolset')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @UseGuards(XpertProjectGuard)
    async removeToolset(@Param('id') id: string, @Param('toolset') toolsetId: string) {
        await this.service.removeToolset(id, toolsetId)
    }

    @Get(':id/knowledges')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @UseGuards(XpertProjectGuard)
    async getKnowledges(
        @Param('id') id: string,
        @Query('data', ParseJsonPipe) params: PaginationParams<IKnowledgebase>
    ) {
        return this.service.getKnowledges(id, params)
    }

    @Put(':id/knowledges/:kb')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @UseGuards(XpertProjectGuard)
    async updateKnowledges(@Param('id') id: string, @Param('kb') kbId: string) {
        await this.service.addKnowledge(id, kbId)
    }

    @Delete(':id/knowledges/:kb')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @UseGuards(XpertProjectGuard)
    async removeKnowledge(@Param('id') id: string, @Param('kb') kbId: string) {
        await this.service.removeKnowledgebase(id, kbId)
    }

    @UseGuards(XpertProjectGuard)
    @Get(':id/members')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    async getMembers(@Param('id') id: string) {
        return this.membershipService.list(id)
    }

    @UseGuards(XpertProjectGuard)
    @Put(':id/members')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    async updateMembers(@Param('id') id: string, @Body() members: string[]) {
        await this.membershipService.replaceMembers(id, members)
    }

    @UseGuards(XpertProjectGuard)
    @Post(':id/members')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    addMember(@Param('id') id: string, @Body() input: { userId: string; role?: TXpertProjectMemberRole }) {
        return this.membershipService.add(id, input.userId, input.role ?? 'member')
    }

    @UseGuards(XpertProjectGuard)
    @Patch(':id/members/:userId')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    updateMemberRole(
        @Param('id') id: string,
        @Param('userId') userId: string,
        @Body() input: { role: TXpertProjectMemberRole }
    ) {
        return this.membershipService.updateRole(id, userId, input.role)
    }

    @UseGuards(XpertProjectGuard)
    @Delete(':id/members/:userId')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    removeMember(@Param('id') id: string, @Param('userId') userId: string) {
        return this.membershipService.remove(id, userId)
    }

    @UseGuards(XpertProjectGuard, XpertProjectOwnerGuard)
    @Patch(':id/owner')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    transferOwnership(@Param('id') id: string, @Body() input: { userId: string }) {
        return this.membershipService.transferOwnership(id, input.userId)
    }

    @UseGuards(XpertProjectGuard)
    @Get(':id/access')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    async getAccess(@Param('id') id: string) {
        const { role, project } = await this.accessService.assertCanRead(id)
        return {
            role,
            capabilities: {
                canRead: true,
                canEdit: ['owner', 'manager', 'editor'].includes(role),
                canManage: ['owner', 'manager'].includes(role),
                canUse: project.status !== 'archived'
            }
        }
    }

    @UseGuards(XpertProjectGuard)
    @Get(':id/content/instructions')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    getInstructions(@Param('id') id: string) {
        return this.contentService.readInstructions(id)
    }

    @UseGuards(XpertProjectGuard)
    @Put(':id/content/instructions')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    updateInstructions(@Param('id') id: string, @Body() input: { content?: string }) {
        return this.contentService.updateInstructions(id, input.content ?? '')
    }

    @UseGuards(XpertProjectGuard)
    @Get(':id/content/skills')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    getProjectSkills(@Param('id') id: string) {
        return this.contentService.listSkills(id)
    }

    @UseGuards(XpertProjectGuard)
    @Post(':id/content/skills/install')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    installProjectSkill(@Param('id') id: string, @Body() input: { indexId?: string }) {
        return this.contentService.installSkill(id, input.indexId ?? '')
    }

    @UseGuards(XpertProjectGuard)
    @Post(':id/content/skills/upload')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @UseInterceptors(FileInterceptor('file', { limits: { fileSize: PROJECT_SKILL_ARCHIVE_MAX_BYTES } }))
    uploadProjectSkills(@Param('id') id: string, @UploadedFile() file: Express.Multer.File) {
        return this.contentService.uploadSkills(id, file)
    }

    @UseGuards(XpertProjectGuard)
    @Patch(':id/content/skills')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    updateProjectSkillState(@Param('id') id: string, @Body() input: { skillId?: string; enabled?: boolean }) {
        if (typeof input.enabled !== 'boolean') {
            throw new BadRequestException(
                t('server-ai:Error.ProjectSkillEnabledRequired', {
                    defaultValue: 'Project skill enabled state is required'
                })
            )
        }
        return this.contentService.setSkillEnabled(id, input.skillId ?? '', input.enabled)
    }

    @UseGuards(XpertProjectGuard)
    @Delete(':id/content/skills')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @HttpCode(HttpStatus.NO_CONTENT)
    uninstallProjectSkill(@Param('id') id: string, @Query('skillId') skillId: string) {
        return this.contentService.uninstallSkill(id, skillId)
    }

    @UseGuards(XpertProjectGuard)
    @Get(':id/content/skills/file')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    getProjectSkillFile(@Param('id') id: string, @Query('path') filePath: string): Promise<TXpertProjectSkillFile> {
        return this.contentService.readSkillFile(id, filePath)
    }

    @UseGuards(XpertProjectGuard)
    @Put(':id/content/skills/file')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    updateProjectSkillFile(
        @Param('id') id: string,
        @Body() input: { path: string; content?: string }
    ): Promise<TXpertProjectSkillFile> {
        return this.contentService.writeSkillFile(id, input.path, input.content ?? '')
    }

    @UseGuards(XpertProjectGuard)
    @Delete(':id/content/skills/file')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @HttpCode(HttpStatus.NO_CONTENT)
    deleteProjectSkillPath(@Param('id') id: string, @Query('path') filePath: string) {
        return this.contentService.deleteSkillPath(id, filePath)
    }

    @UseGuards(XpertProjectGuard)
    @Get(':id/invitations')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    listInvitations(@Param('id') id: string) {
        return this.invitationService.list(id)
    }

    @UseGuards(XpertProjectGuard)
    @Post(':id/invitations')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    inviteMember(@Param('id') id: string, @Body() input: { email: string; role?: TXpertProjectMemberRole }) {
        return this.invitationService.invite(id, input.email, input.role ?? 'member')
    }

    @UseGuards(XpertProjectGuard)
    @Delete(':id/invitations/:invitationId')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    revokeInvitation(@Param('id') id: string, @Param('invitationId') invitationId: string) {
        return this.invitationService.revoke(id, invitationId)
    }

    // Activities
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @UseGuards(XpertProjectGuard)
    @Get(':id/activities')
    listActivities(@Param('id') id: string, @Query('take') take?: number) {
        return this.activityService.list(id, take)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @UseGuards(XpertProjectGuard)
    @Get(':id/workspace/files')
    @RequireProjectAction('file.read')
    listWorkspaceFiles(@Param('id') id: string, @Query('path') filePath?: string, @Query('deepth') deepth?: number) {
        return this.projectWorkspaceFilesService.list(id, filePath, deepth)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @UseGuards(XpertProjectGuard)
    @Get(':id/workspace/file')
    @RequireProjectAction('file.read')
    readWorkspaceFile(@Param('id') id: string, @Query('path') filePath: string) {
        return this.projectWorkspaceFilesService.read(id, filePath)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @UseGuards(XpertProjectGuard)
    @Put(':id/workspace/file')
    @RequireProjectAction('file.update')
    saveWorkspaceFile(@Param('id') id: string, @Body() input: { path: string; content?: string }) {
        return this.projectWorkspaceFilesService.save(id, input.path, input.content ?? '')
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @UseGuards(XpertProjectGuard)
    @Post(':id/workspace/file/upload')
    @RequireProjectAction('file.upload')
    @UseInterceptors(FileInterceptor('file', { limits: { fileSize: PROJECT_WORKSPACE_FILE_UPLOAD_MAX_BYTES } }))
    uploadWorkspaceFile(
        @Param('id') id: string,
        @Body('path') folderPath: string,
        @UploadedFile() file: Express.Multer.File
    ) {
        if (!file) {
            throw new BadRequestException(
                t('server-ai:Error.WorkspaceFileUploadRequired', { defaultValue: 'Workspace file is required.' })
            )
        }
        return this.projectWorkspaceFilesService.uploadToFolder(id, folderPath, file)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @UseGuards(XpertProjectGuard)
    @Delete(':id/workspace/file')
    @RequireProjectAction('file.delete')
    deleteWorkspaceFile(@Param('id') id: string, @Query('path') filePath: string) {
        return this.projectWorkspaceFilesService.delete(id, filePath)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @UseGuards(XpertProjectGuard)
    @Get(':id/assets')
    listAssets(
        @Param('id') id: string,
        @Query('parentId') parentId?: string,
        @Query('kind') kind?: IXpertProjectAsset['kind'],
        @Query('skip') skip?: string,
        @Query('take') take?: string
    ) {
        return this.assetService.list(id, parentId, kind, {
            skip: Math.max(Number(skip) || 0, 0),
            take: Math.min(Math.max(Number(take) || 100, 1), 200)
        })
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    @UseGuards(XpertProjectGuard)
    @Get(':id/assets/tree')
    assetTree(@Param('id') id: string) {
        return this.assetService.tree(id)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @UseGuards(XpertProjectGuard)
    @Post(':id/assets')
    createAsset(@Param('id') id: string, @Body() input: Partial<IXpertProjectAsset>) {
        return this.assetService.createAsset(id, input).then((asset) => {
            void this.activityService.record(id, {
                type: 'asset.created',
                summary: `Asset ${asset.name} added`,
                entityType: 'asset',
                entityId: asset.id
            })
            void this.automationService.triggerEvent(id, 'asset.created', asset.id)
            return asset
        })
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @UseGuards(XpertProjectGuard)
    @Put(':id/assets/:assetId')
    updateAsset(
        @Param('id') id: string,
        @Param('assetId') assetId: string,
        @Body() input: Partial<IXpertProjectAsset>
    ) {
        return this.assetService.updateAsset(id, assetId, input)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @UseGuards(XpertProjectGuard)
    @Delete(':id/assets/:assetId')
    removeAsset(@Param('id') id: string, @Param('assetId') assetId: string) {
        return this.assetService.removeAsset(id, assetId)
    }

    // Automations
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard)
    @Get(':id/automations')
    listAutomations(@Param('id') id: string) {
        return this.automationService.list(id)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard)
    @Post(':id/automations')
    createAutomation(@Param('id') id: string, @Body() input: Partial<IXpertProjectAutomation>) {
        return this.automationService.createAutomation(id, input).then((automation) => {
            void this.activityService.record(id, {
                type: 'automation.created',
                summary: `Automation ${automation.name} created`,
                entityType: 'assistant',
                entityId: automation.id
            })
            return automation
        })
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard)
    @Put(':id/automations/:automationId')
    updateAutomation(
        @Param('id') id: string,
        @Param('automationId') automationId: string,
        @Body() input: Partial<IXpertProjectAutomation>
    ) {
        return this.automationService.updateAutomation(id, automationId, input)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard)
    @Delete(':id/automations/:automationId')
    removeAutomation(@Param('id') id: string, @Param('automationId') automationId: string) {
        return this.automationService.removeAutomation(id, automationId)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard)
    @Post(':id/automations/:automationId/run')
    runAutomation(
        @Param('id') id: string,
        @Param('automationId') automationId: string,
        @Body() input: { occurrenceKey?: string }
    ) {
        return this.automationService.run(id, automationId, input?.occurrenceKey)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @UseGuards(XpertProjectGuard)
    @Get(':id/automations/runs')
    listAutomationRuns(@Param('id') id: string, @Query('automationId') automationId?: string) {
        return this.automationService.listRuns(id, automationId)
    }

    // Files
    @UseGuards(XpertProjectGuard)
    @Get(':id/files')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    async readFiles(@Param('id') id: string, @Query('deepth') deepth: number, @Query('path') path: string) {
        const project = await this.service.findOne(id, { relations: ['createdBy'] })
        const client = await this.volumeClient
            .resolve({
                tenantId: project.tenantId,
                userId: project.ownerId,
                catalog: 'projects',
                projectId: project.id
            })
            .ensureRoot()

        return await client.list({ path, deepth })
    }

    @Post(':id/file/upload')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @UseGuards(XpertProjectGuard)
    @UseInterceptors(FileInterceptor('file'))
    async uploadFile(@Param('id') id: string, @UploadedFile() file: Express.Multer.File) {
        if (!file) {
            throw new BadRequestException(
                t('server-ai:Error.ProjectFileRequired', { defaultValue: 'A Project file is required' })
            )
        }
        if (XpertProjectContentService.isGovernedPath(file.originalname)) {
            throw new BadRequestException(
                t('server-ai:Error.ProjectContentApiRequired', {
                    defaultValue: 'Use the Project Content API to modify project.md or Project skills'
                })
            )
        }
        const asset = await this.commandBus.execute(
            new UploadFileCommand({
                source: {
                    kind: 'multipart',
                    file
                },
                targets: [
                    {
                        kind: 'volume',
                        catalog: 'projects',
                        projectId: id
                    }
                ]
            })
        )
        const destination = requireFileAssetDestination(asset, 'volume')
        const metadata = await this.assetService.createAsset(id, {
            name: file.originalname,
            path: file.originalname,
            kind: 'file',
            mimeType: file.mimetype,
            size: file.size,
            source: 'upload',
            status: 'available'
        })
        await this.automationService.triggerEvent(id, 'asset.created', metadata.id)
        return { url: destination.url, asset: metadata }
    }

    @UseGuards(XpertProjectGuard)
    @Delete(':id/file')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    async deleteFile(@Param('id') id: string, @Query('path') filePath: string) {
        if (XpertProjectContentService.isGovernedPath(filePath)) {
            throw new BadRequestException(
                t('server-ai:Error.ProjectContentDeleteApiRequired', {
                    defaultValue: 'Project instructions and skills cannot be deleted through the file API'
                })
            )
        }
        const project = await this.service.findOne(id)
        const client = await this.volumeClient
            .resolve({
                tenantId: project.tenantId,
                userId: project.ownerId,
                catalog: 'projects',
                projectId: id
            })
            .ensureRoot()
        try {
            await client.deleteFile(filePath)
        } catch (error) {
            this.#logger.error(`Error deleting file: ${error.message}`, error.stack)
            throw new BadRequestException(getErrorMessage(error))
        }
    }

    /**
     * Add storage files as attachments to the project.
     *
     * @param id
     * @param files
     */
    @UseGuards(XpertProjectGuard)
    @Put(':id/attachments')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    async addAttachments(@Param('id') id: string, @Body() files: string[]) {
        await this.service.addAttachments(id, files)
    }

    @UseGuards(XpertProjectGuard)
    @Delete(':id/attachments/:file')
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    async removeAttachments(@Param('id') id: string, @Param('file') file: string) {
        await this.service.removeAttachments(id, [file])
    }
}
