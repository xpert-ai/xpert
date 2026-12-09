import { Controller, Get, Param, Query, UseGuards, BadRequestException } from '@nestjs/common'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { AIPermissionsEnum, OrderTypeEnum } from '@xpert-ai/contracts'
import { ZodValidationPipe } from '@xpert-ai/server-core'
import { XpertProjectService } from '../project.service'
import { ProjectPermission, XpertProjectFeatureGuard, XpertProjectPermissionGuard } from '../guards'

const idSchema = z.string().uuid()
const directoryQuery = z
    .object({
        skip: z.coerce.number().int().min(0).default(0),
        take: z.coerce.number().int().min(1).max(100).default(100)
    })
    .strict()

// These endpoints use the ordinary signed-in user guard, never an Assistant client secret.
@Controller('desktop')
@UseGuards(XpertProjectFeatureGuard, XpertProjectPermissionGuard)
@ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
export class ProjectDesktopController {
    constructor(private readonly projects: XpertProjectService) {}

    @Get('directory')
    async directory(
        @Query(
            new ZodValidationPipe(
                directoryQuery,
                () =>
                    new BadRequestException(
                        t('server-ai:Error.DesktopProjectDirectoryQueryInvalid', {
                            defaultValue: 'Invalid directory query'
                        })
                    )
            )
        )
        query: z.infer<typeof directoryQuery>
    ) {
        const page = await this.projects.findAllMy({
            ...query,
            order: { id: OrderTypeEnum.ASC },
            where: { status: 'all' }
        })
        return {
            total: page.total,
            items: page.items.map(
                ({
                    id,
                    name,
                    updatedAt,
                    description,
                    status,
                    applicationKey,
                    projectTypeKey,
                    projectTypeSnapshot
                }) => ({
                    id,
                    name,
                    updatedAt,
                    description,
                    status,
                    applicationKey,
                    projectTypeKey,
                    projectTypeSnapshot
                })
            )
        }
    }

    @Get(':id/experts/:assistantId')
    async expert(
        @Param(
            'id',
            new ZodValidationPipe(
                idSchema,
                () =>
                    new BadRequestException(
                        t('server-ai:Error.DesktopProjectResourceIdInvalid', { defaultValue: 'Invalid resource ID' })
                    )
            )
        )
        projectId: string,
        @Param(
            'assistantId',
            new ZodValidationPipe(
                idSchema,
                () =>
                    new BadRequestException(
                        t('server-ai:Error.DesktopProjectResourceIdInvalid', { defaultValue: 'Invalid resource ID' })
                    )
            )
        )
        assistantId: string
    ) {
        await this.projects.assertRuntimeAccess(projectId, assistantId)
        const { items } = await this.projects.getXperts(projectId, {
            take: 1000,
            skip: 0,
            order: {},
            where: {},
            withDeleted: false
        })
        const assistant = items.find((item) => item.id === assistantId)
        return {
            id: assistantId,
            assistantId,
            name: assistant?.title || assistant?.name || '',
            description: assistant?.description || '',
            avatarUrl: null,
            avatarEmoji: null
        }
    }
}
