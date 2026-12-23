import { Permissions } from '@xpert-ai/server-core'
import { unreadSnapshot, unreadSyncSchema } from './unread-sync'
import type { z } from 'zod/v3'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import {
    ChatConversationEntry,
    IChatConversationMarkReadRequest,
    IChatConversationUnreadXpertSummary,
    IChatConversationUnreadXpertsRequest,
    IPagination,
    TThreadGoalPatchRequest,
    TThreadGoalSetRequest
} from '@xpert-ai/contracts'
import {
    PaginationParams,
    ParseJsonPipe,
    RequestContext,
    StorageFilePublicDTO,
    TransformInterceptor,
    transformWhere,
    UUIDValidationPipe,
    ZodValidationPipe
} from '@xpert-ai/server-core'
import {
    Body,
    BadRequestException,
    Controller,
    Delete,
    ForbiddenException,
    Get,
    HttpStatus,
    Logger,
    Param,
    Patch,
    Post,
    Put,
    Query,
    Res,
    UploadedFile,
    UseInterceptors
} from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { FileInterceptor } from '@nestjs/platform-express'
import { Like } from 'typeorm'
import type { Response } from 'express'
import archiver from 'archiver'
import { finished } from 'stream/promises'
import { t } from 'i18next'
import { SuperAdminOrganizationScopeService } from '../shared/super-admin-organization-scope.service'
import { FindXpertQuery } from '../xpert'
import { ChatConversation } from './conversation.entity'
import { ChatConversationService } from './conversation.service'
import { ChatConversationPublicDTO, ChatConversationSimpleDTO } from './dto'
import { CancelConversationCommand, ChatConversationBindXpertCommand } from './commands'
import { ChatConversationGoalService } from './goal'
import { assertSafeChatConversationRelations } from './conversation-relations'
import { conversationDetailRelationsSchema, type ConversationDetailRelations } from './conversation-detail.schema'
import { navigationThreadSchema, navigationMessageSchema, navigationProjectSchema } from './workbench-navigation.schema'
import { WorkbenchAssistantConversationNavigationService } from './workbench-assistant-conversation-navigation.service'
import { GetGroupConversationEntryCommand } from '../chat-group/group-conversation-entry.command'

@ApiTags('ChatConversation')
@ApiBearerAuth()
@UseInterceptors(TransformInterceptor)
@Controller()
@Permissions(AIPermissionsEnum.XPERT_VIEW)
export class ChatConversationController {
    readonly #logger = new Logger(ChatConversationController.name)

    constructor(
        private readonly service: ChatConversationService,
        private readonly goalService: ChatConversationGoalService,
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus,
        private readonly organizationScopeService: SuperAdminOrganizationScopeService,
        private readonly workbenchNavigationService: WorkbenchAssistantConversationNavigationService
    ) {}

    @ApiOperation({ summary: 'find my all' })
    @ApiResponse({
        status: HttpStatus.OK,
        description: 'Found my records'
    })
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Get('my')
    async findMyAllPublic(
        @Query('data', ParseJsonPipe) filter?: PaginationParams<ChatConversation>,
        @Query('search') search?: string,
        ...options: any[]
    ): Promise<IPagination<ChatConversationPublicDTO>> {
        assertSafeChatConversationRelations(filter?.relations)
        const where = {
            ...transformWhere(filter?.where ?? {}),
            createdById: this.requireCurrentUserId(),
            purpose: 'private'
        } as any
        if (search) {
            where.title = Like(`%${search}%`)
        }

        const result = await this.service.findAll({ ...filter, where })

        return {
            ...result,
            items: result.items.map((_) => new ChatConversationPublicDTO(_))
        }
    }

    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Post('unread/xperts')
    async getUnreadByXperts(
        @Body() body: IChatConversationUnreadXpertsRequest,
        @Query('organizationId') organizationId?: string
    ): Promise<IChatConversationUnreadXpertSummary[]> {
        return this.organizationScopeService.run(organizationId, () =>
            this.service.getUnreadByXperts(
                body?.xpertIds ?? [],
                body?.includePending === true,
                body?.includeRunning === true
            )
        )
    }

    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Post('unread/xperts/sync')
    async syncUnreadByXperts(
        @Body(
            new ZodValidationPipe(
                unreadSyncSchema,
                () => new BadRequestException(t('server-ai:Error.InvalidUnreadSyncRequest'))
            )
        )
        body: z.output<typeof unreadSyncSchema>,
        @Res({ passthrough: true }) response: Response,
        @Query('organizationId') organizationId?: string
    ) {
        return this.organizationScopeService.run(organizationId, async () => {
            const snapshot = unreadSnapshot(await this.service.getUnreadByXperts(body.xpertIds, false, true), [
                RequestContext.currentTenantId(),
                RequestContext.getOrganizationId(),
                RequestContext.currentUserId()
            ])
            response.setHeader('Cache-Control', 'private, no-store')
            if (body.version === snapshot.version) {
                response.status(HttpStatus.NO_CONTENT)
                return
            }
            response.status(HttpStatus.OK)
            return snapshot
        })
    }

    @ApiOperation({ summary: 'Find by id' })
    @ApiResponse({
        status: HttpStatus.OK,
        description: 'Found one record' /*, type: T*/
    })
    @ApiResponse({
        status: HttpStatus.NOT_FOUND,
        description: 'Record not found'
    })
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Get('by-thread')
    async findOneByThreadId(
        @Query('threadId') threadId: string,
        @Query('organizationId') organizationId?: string
    ): Promise<ChatConversationPublicDTO> {
        return this.organizationScopeService.run(organizationId, async () => {
            const conversation = await this.service.findOneByThreadId(threadId)
            return new ChatConversationPublicDTO(await this.service.assertAccess(conversation))
        })
    }

    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Get('entry-by-thread')
    async findEntryByThreadId(
        @Query(
            'threadId',
            new ZodValidationPipe(
                navigationThreadSchema.unwrap(),
                () => new BadRequestException(t('server-ai:ConversationMap.InvalidQuery'))
            )
        )
        threadId: string,
        @Query('organizationId') organizationId?: string
    ): Promise<ChatConversationEntry> {
        return this.organizationScopeService.run(organizationId, async () => {
            const conversation = await this.service.findOneByThreadId(threadId)
            if (conversation.purpose === 'group') {
                return this.commandBus.execute(new GetGroupConversationEntryCommand(conversation.id))
            }
            await this.service.assertAccess(conversation)
            return {
                id: conversation.id,
                threadId,
                xpertId: conversation.xpertId,
                title: conversation.title,
                purpose: 'private'
            }
        })
    }

    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Get(':id')
    async findOneById(
        @Param('id', UUIDValidationPipe) id: string,
        @Query('organizationId') organizationId: string,
        @Query(
            new ZodValidationPipe(
                conversationDetailRelationsSchema,
                () => new BadRequestException(t('server-ai:Error.ConversationDetailQueryInvalid'))
            )
        )
        relations?: ConversationDetailRelations,
        @Query('$select', ParseJsonPipe) select?: PaginationParams<ChatConversation>['select'],
        ...options: any[]
    ): Promise<ChatConversationPublicDTO> {
        return this.organizationScopeService.run(organizationId, async () => {
            await this.service.assertAccess(id)
            assertSafeChatConversationRelations(relations)
            return this.service.findOneDetail(id, { select, relations })
        })
    }

    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Get(':id/workbench-navigation')
    async resolveWorkbenchNavigation(
        @Param('id', UUIDValidationPipe) id: string,
        @Query('requesterXpertId') requesterXpertId: string,
        @Query('organizationId') organizationId?: string,
        @Query(
            'threadId',
            new ZodValidationPipe(
                navigationThreadSchema,
                () => new BadRequestException(t('server-ai:ConversationMap.InvalidQuery'))
            )
        )
        threadId?: string,
        @Query(
            'messageId',
            new ZodValidationPipe(
                navigationMessageSchema,
                () => new BadRequestException(t('server-ai:ConversationMap.InvalidQuery'))
            )
        )
        messageId?: string,
        @Query(
            'projectId',
            new ZodValidationPipe(
                navigationProjectSchema,
                () => new BadRequestException(t('server-ai:ConversationMap.InvalidQuery'))
            )
        )
        projectId?: string
    ) {
        return this.organizationScopeService.run(organizationId, async () => {
            const anchor = { threadId, messageId }
            if (projectId) {
                const { resolution } = await this.workbenchNavigationService.resolveProjectRead(
                    id,
                    requesterXpertId,
                    projectId,
                    anchor
                )
                return resolution
            }
            return this.workbenchNavigationService.resolve(id, requesterXpertId, anchor)
        })
    }

    @Put(':id')
    async updateConversation(
        @Param('id', UUIDValidationPipe) id: string,
        @Body() body: Partial<Pick<ChatConversation, 'title' | 'status' | 'options' | 'xpertId'>>,
        @Query('organizationId') organizationId?: string
    ) {
        return this.organizationScopeService.run(organizationId, async () => {
            let conversation = await this.service.assertAccess(id, 'manage')
            if (body.xpertId !== undefined) {
                const xpertId = this.requireXpertId(body.xpertId)
                if (conversation.xpertId && conversation.xpertId !== xpertId) {
                    throw new ForbiddenException(
                        t('server-ai:Error.ConversationXpertImmutable', {
                            defaultValue: 'A conversation cannot be moved to another Xpert'
                        })
                    )
                }
                if (!conversation.xpertId) {
                    await this.assertCanBindOwnedXpert(xpertId)
                    conversation = await this.commandBus.execute(new ChatConversationBindXpertCommand(id, xpertId))
                    if (conversation.xpertId !== xpertId) {
                        throw new ForbiddenException(
                            t('server-ai:Error.ConversationXpertImmutable', {
                                defaultValue: 'A conversation cannot be moved to another Xpert'
                            })
                        )
                    }
                }
            }
            await this.service.update(id, {
                ...(body.title !== undefined ? { title: body.title } : {}),
                ...(body.status !== undefined ? { status: body.status } : {}),
                ...(body.options !== undefined ? { options: body.options } : {})
            })
            return this.service.findOneDetail(id, {})
        })
    }

    @Delete(':id')
    async deleteConversation(
        @Param('id', UUIDValidationPipe) id: string,
        @Query('organizationId') organizationId?: string
    ) {
        return this.organizationScopeService.run(organizationId, async () => {
            await this.service.assertAccess(id, 'manage')
            return this.service.delete(id)
        })
    }

    @Get(':id/state')
    async getThreadState(
        @Param('id', UUIDValidationPipe) id: string,
        @Query('organizationId') organizationId?: string
    ): Promise<any> {
        return this.organizationScopeService.run(organizationId, async () => {
            await this.service.assertAccess(id)
            return this.service.getThreadState(id)
        })
    }

    @ApiOperation({
        summary: 'Get conversation goal',
        description: 'Deprecated compatibility route. Use GET /ai/conversations/{conversation_id}/goal instead.',
        deprecated: true
    })
    @Get(':id/goal')
    async getGoal(@Param('id', UUIDValidationPipe) id: string, @Query('organizationId') organizationId?: string) {
        this.warnLegacyGoalRoute('GET', id, organizationId)
        return this.organizationScopeService.run(organizationId, async () => {
            const conversation = await this.service.assertAccess(id)
            return this.goalService.getByConversationId(conversation.id)
        })
    }

    @ApiOperation({
        summary: 'Set conversation goal',
        description: 'Deprecated compatibility route. Use PUT /ai/conversations/{conversation_id}/goal instead.',
        deprecated: true
    })
    @Put(':id/goal')
    async setGoal(
        @Param('id', UUIDValidationPipe) id: string,
        @Body() body: TThreadGoalSetRequest,
        @Query('organizationId') organizationId?: string
    ) {
        this.warnLegacyGoalRoute('PUT', id, organizationId)
        return this.organizationScopeService.run(organizationId, async () => {
            const conversation = await this.service.assertAccess(id, 'contribute')
            return this.goalService.setGoalFromUser(conversation.id, body)
        })
    }

    @ApiOperation({
        summary: 'Update conversation goal',
        description: 'Deprecated compatibility route. Use PATCH /ai/conversations/{conversation_id}/goal instead.',
        deprecated: true
    })
    @Patch(':id/goal')
    async updateGoal(
        @Param('id', UUIDValidationPipe) id: string,
        @Body() body: TThreadGoalPatchRequest,
        @Query('organizationId') organizationId?: string
    ) {
        this.warnLegacyGoalRoute('PATCH', id, organizationId)
        return this.organizationScopeService.run(organizationId, async () => {
            const conversation = await this.service.assertAccess(id, 'contribute')
            return this.goalService.patchGoalFromUser(conversation.id, body)
        })
    }

    @ApiOperation({
        summary: 'Clear conversation goal',
        description: 'Deprecated compatibility route. Use DELETE /ai/conversations/{conversation_id}/goal instead.',
        deprecated: true
    })
    @Delete(':id/goal')
    async clearGoal(@Param('id', UUIDValidationPipe) id: string, @Query('organizationId') organizationId?: string) {
        this.warnLegacyGoalRoute('DELETE', id, organizationId)
        return this.organizationScopeService.run(organizationId, async () => {
            const conversation = await this.service.assertAccess(id, 'contribute')
            return this.goalService.clearGoalFromUser(conversation.id)
        })
    }

    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Post(':id/read-state')
    async markRead(
        @Param('id', UUIDValidationPipe) id: string,
        @Body() body: IChatConversationMarkReadRequest,
        @Query('organizationId') organizationId?: string
    ) {
        return this.organizationScopeService.run(organizationId, async () => {
            await this.service.assertAccess(id)
            return this.service.markRead(id, body?.lastReadMessageId)
        })
    }

    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Post(':id/cancel')
    async cancelConversation(
        @Param('id', UUIDValidationPipe) id: string,
        @Query('organizationId') organizationId?: string
    ) {
        try {
            return await this.organizationScopeService.run(organizationId, async () => {
                await this.service.assertAccess(id, 'contribute')
                return this.commandBus.execute(new CancelConversationCommand({ conversationId: id }))
            })
        } catch (error) {
            console.error('Error cancelling conversation:', error)
            throw error
        }
    }

    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Get('xpert/:id')
    async findByXpert(
        @Param('id', UUIDValidationPipe) xpertId: string,
        @Query('data', ParseJsonPipe) filter?: PaginationParams<ChatConversation>
    ) {
        assertSafeChatConversationRelations(filter?.relations)
        const result = await this.service.findAllByXpert(xpertId, {
            ...filter,
            where: {
                ...(filter?.where ?? {}),
                createdById: this.requireCurrentUserId(),
                purpose: 'private'
            }
        })
        return {
            ...result,
            items: result.items.map((_) => new ChatConversationSimpleDTO(_))
        }
    }

    @Get(':id/attachments')
    async getAttachments(@Param('id') id: string, @Query('organizationId') organizationId?: string) {
        return this.organizationScopeService.run(organizationId, async () => {
            const items = await this.service.getAttachments(id)
            return items.map((_) => new StorageFilePublicDTO(_))
        })
    }

    @Get(':id/files')
    async getFiles(
        @Param('id', UUIDValidationPipe) id: string,
        @Query('organizationId') organizationId: string,
        @Query('deepth') deepth: number,
        @Query('path') path: string
    ) {
        return this.organizationScopeService.run(organizationId, () => this.service.getWorkspaceFiles(id, path, deepth))
    }

    @Get(':id/file')
    async getFile(
        @Param('id', UUIDValidationPipe) id: string,
        @Query('path') path: string,
        @Query('organizationId') organizationId?: string,
        @Query('fileAssetId') fileAssetId?: string,
        @Query('metadataOnly') metadataOnly?: string
    ) {
        return this.organizationScopeService.run(organizationId, () =>
            this.service.readWorkspaceFile(id, path, fileAssetId, metadataOnly === 'true')
        )
    }

    @Get(':id/file/download')
    async downloadFile(
        @Param('id', UUIDValidationPipe) id: string,
        @Query('path') path: string,
        @Query('organizationId') organizationId: string,
        @Res() res: Response
    ) {
        const file = await this.organizationScopeService.run(organizationId, () =>
            this.service.getWorkspaceFileDownload(id, path)
        )
        const encodedFilename = encodeURIComponent(file.fileName)
        res.setHeader('Content-Type', file.mimeType)
        res.setHeader(
            'Content-Disposition',
            `attachment; filename="${encodedFilename}"; filename*=UTF-8''${encodedFilename}`
        )

        if (file.type === 'directory') {
            if (res.destroyed || res.writableEnded) {
                await file.entries.return(undefined)
                await file.directoryHandle.close().catch(() => undefined)
                return
            }
            const archive = archiver('zip', { zlib: { level: 9 } })
            let currentStream: ReturnType<typeof file.directoryHandle.createReadStream> | null = null
            const abort = () => {
                archive.abort()
                currentStream?.destroy()
                void file.entries.return(undefined)
                void file.directoryHandle.close().catch(() => undefined)
            }
            res.once('close', abort)
            res.once('error', abort)
            try {
                archive.on('error', (error) => {
                    res.destroy(error)
                })
                archive.pipe(res)
                for await (const entry of file.entries) {
                    if (entry.type === 'directory') {
                        archive.append('', { name: entry.archivePath })
                    } else {
                        currentStream = entry.fileHandle.createReadStream()
                        archive.append(currentStream, { name: entry.archivePath })
                        await finished(currentStream)
                        currentStream = null
                    }
                }
                await archive.finalize()
            } catch (error) {
                if (!res.destroyed && !res.writableEnded) throw error
            } finally {
                res.off('close', abort)
                res.off('error', abort)
                currentStream?.destroy()
                await file.entries.return(undefined)
                await file.directoryHandle.close().catch(() => undefined)
            }
            return
        }

        if (res.destroyed || res.writableEnded) {
            await file.fileHandle.close().catch(() => undefined)
            return
        }
        const stream = file.fileHandle.createReadStream({ autoClose: false })
        const abort = () => stream.destroy()
        res.once('close', abort)
        res.once('error', abort)
        try {
            stream.on('error', (error) => res.destroy(error))
            stream.pipe(res)
            await finished(stream)
        } catch (error) {
            if (!res.destroyed && !res.writableEnded) throw error
        } finally {
            res.off('close', abort)
            res.off('error', abort)
            stream.destroy()
            await file.fileHandle.close().catch(() => undefined)
        }
    }

    @Put(':id/file')
    async saveFile(
        @Param('id', UUIDValidationPipe) id: string,
        @Query('organizationId') organizationId: string,
        @Body() body: { path: string; content: string }
    ) {
        return this.organizationScopeService.run(organizationId, () =>
            this.service.saveWorkspaceFile(id, body?.path, body?.content ?? '')
        )
    }

    @Post(':id/file/upload')
    @UseInterceptors(FileInterceptor('file'))
    async uploadFile(
        @Param('id', UUIDValidationPipe) id: string,
        @Query('organizationId') organizationId: string,
        @Body('path') path: string,
        @UploadedFile() file: Express.Multer.File
    ) {
        return this.organizationScopeService.run(organizationId, () => this.service.uploadWorkspaceFile(id, path, file))
    }

    @Delete(':id/file')
    async deleteFile(
        @Param('id', UUIDValidationPipe) id: string,
        @Query('path') path: string,
        @Query('organizationId') organizationId?: string
    ) {
        return this.organizationScopeService.run(organizationId, () => this.service.deleteWorkspaceFile(id, path))
    }

    private warnLegacyGoalRoute(method: string, conversationId: string, organizationId?: string) {
        this.#logger.warn(
            `Deprecated ${method} /chat-conversation/:id/goal route used; use /ai/conversations/:conversation_id/goal instead. conversationId=${conversationId}${organizationId ? ` organizationId=${organizationId}` : ''}`
        )
    }

    private requireCurrentUserId() {
        const userId = RequestContext.currentUserId()
        if (!userId) {
            throw new ForbiddenException(
                t('server-ai:Error.ConversationUserContextRequired', {
                    defaultValue: 'A user context is required to access conversations'
                })
            )
        }
        return userId
    }

    private requireXpertId(value: unknown) {
        if (typeof value !== 'string' || !value.trim()) {
            throw new BadRequestException(
                t('server-ai:Error.InvalidThreadAssistantId', {
                    defaultValue: 'Thread assistant_id must be a non-empty string.'
                })
            )
        }
        return value.trim()
    }

    private async assertCanBindOwnedXpert(xpertId: string) {
        try {
            await this.queryBus.execute(
                new FindXpertQuery({
                    id: xpertId,
                    createdById: this.requireCurrentUserId()
                })
            )
        } catch {
            throw new ForbiddenException(
                t('server-ai:Error.AssistantAccessForbidden', {
                    defaultValue: 'You do not have access to this assistant.'
                })
            )
        }
    }
}
