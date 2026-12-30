import { Permissions } from './../shared/decorators/permissions'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import {
	BadRequestException,
	Body,
	Controller,
	Get,
	Param,
	Post,
	Query,
	Res,
	UploadedFile,
	UseGuards,
	UseInterceptors
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { IsObject, IsOptional, IsString, Length } from 'class-validator'
import type { Response } from 'express'
import { SecretTokenBindingType, type XpertViewScalar } from '@xpert-ai/contracts'
import { parseQueryBoolean } from '@xpert-ai/server-common'
import { TransformInterceptor } from '../core/interceptors'
import { AllowClientSecretBindings, Public } from '../shared/decorators'
import { ApiKeyOrClientSecretAuthGuard } from '../shared/guards'
import { ResourceAction } from '../authorization/model'
import { UseValidationPipe } from '../shared/pipes'
import { ViewOperations } from './view-operations'
import { ViewExtensionService } from './view-extension.service'
import { parseParameterOptionsQuery, parseViewQuery } from './view-extension.utils'

class LocalDraftBindingQuery {
	@IsString()
	@Length(1, 256)
	resourceId: string
}

class ExecuteViewActionDto {
	@IsOptional()
	@IsString()
	targetId?: string

	@IsOptional()
	@IsObject()
	input?: Record<string, unknown>

	@IsOptional()
	@IsObject()
	parameters?: Record<string, XpertViewScalar | XpertViewScalar[]>
}

type UploadedViewActionFile = {
	buffer: Buffer
	originalname?: string
	mimetype?: string
	size?: number
}

/** Shared protocol routes; each entry point supplies its own authentication boundary. */
export class ViewExtensionRoutes {
	constructor(private readonly service: ViewExtensionService) {}

	@Get(':hostType/:hostId/slots/:slot/views/discovery')
	@ResourceAction(ViewOperations.ListSlot)
	async getSlotViewDiscovery(
		@Param('hostType') hostType: string,
		@Param('hostId') hostId: string,
		@Param('slot') slot: string,
		@Query('isDraft') isDraftQuery?: string | string[]
	) {
		const isDraft = parseQueryBoolean(isDraftQuery)
		return this.service.listSlotViewDiscovery(hostType, hostId, slot, isDraft ? { isDraft: true } : undefined)
	}

	@Get(':hostType/:hostId/slots/:slot/views')
	@ResourceAction(ViewOperations.ListSlot)
	async getSlotViews(
		@Param('hostType') hostType: string,
		@Param('hostId') hostId: string,
		@Param('slot') slot: string,
		@Query('isDraft') isDraftQuery?: string | string[]
	) {
		const isDraft = parseQueryBoolean(isDraftQuery)
		return this.service.listSlotViews(hostType, hostId, slot, isDraft ? { isDraft: true } : undefined)
	}

	@Get(':hostType/:hostId/views/:viewKey/data')
	@ResourceAction(ViewOperations.ReadData)
	async getViewData(
		@Param('hostType') hostType: string,
		@Param('hostId') hostId: string,
		@Param('viewKey') viewKey: string,
		@Query() query: Record<string, string | string[] | undefined>
	) {
		return this.service.getViewData(hostType, hostId, viewKey, parseViewQuery(query))
	}

	@Get(':hostType/:hostId/views/:viewKey/local-draft-binding')
	@UseValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })
	@ResourceAction(ViewOperations.ReadLocalDraftBinding)
	async getLocalDraftBinding(
		@Param('hostType') hostType: string,
		@Param('hostId') hostId: string,
		@Param('viewKey') viewKey: string,
		@Query() query: LocalDraftBindingQuery,
		@Res({ passthrough: true }) response: Response
	) {
		response.setHeader('Cache-Control', 'no-store')
		return this.service.getLocalDraftBinding(hostType, hostId, viewKey, query.resourceId)
	}

	@Get(':hostType/:hostId/views/:viewKey/manifest')
	@ResourceAction(ViewOperations.ReadManifest)
	async getViewManifest(
		@Param('hostType') hostType: string,
		@Param('hostId') hostId: string,
		@Param('viewKey') viewKey: string
	) {
		return this.service.getViewManifest(hostType, hostId, viewKey)
	}

	@Get(':hostType/:hostId/views/:viewKey/remote-component/entry')
	@ResourceAction(ViewOperations.ReadEntry)
	async getRemoteComponentEntry(
		@Param('hostType') hostType: string,
		@Param('hostId') hostId: string,
		@Param('viewKey') viewKey: string,
		@Res({ passthrough: true }) response: Response
	) {
		const entry = await this.service.getRemoteComponentEntry(hostType, hostId, viewKey)
		response.setHeader('Content-Type', entry.contentType ?? 'text/html; charset=utf-8')
		response.setHeader('Cache-Control', 'no-store')
		return entry.html
	}

	@Get(':hostType/:hostId/views/:viewKey/parameters/:parameterKey/options')
	@ResourceAction(ViewOperations.ReadParameterOptions)
	async getViewParameterOptions(
		@Param('hostType') hostType: string,
		@Param('hostId') hostId: string,
		@Param('viewKey') viewKey: string,
		@Param('parameterKey') parameterKey: string,
		@Query() query: Record<string, string | string[] | undefined>
	) {
		return this.service.getViewParameterOptions(
			hostType,
			hostId,
			viewKey,
			parameterKey,
			parseParameterOptionsQuery(query)
		)
	}

	@Post(':hostType/:hostId/views/:viewKey/actions/:actionKey')
	@UseValidationPipe({ whitelist: true, transform: true })
	@ResourceAction(ViewOperations.ExecuteAction)
	async executeAction(
		@Param('hostType') hostType: string,
		@Param('hostId') hostId: string,
		@Param('viewKey') viewKey: string,
		@Param('actionKey') actionKey: string,
		@Body() body: ExecuteViewActionDto
	) {
		return this.service.executeAction(hostType, hostId, viewKey, actionKey, body)
	}

	@Post(':hostType/:hostId/views/:viewKey/actions/:actionKey/file')
	@UseInterceptors(FileInterceptor('file'))
	@ResourceAction(ViewOperations.ExecuteFileAction)
	async executeFileAction(
		@Param('hostType') hostType: string,
		@Param('hostId') hostId: string,
		@Param('viewKey') viewKey: string,
		@Param('actionKey') actionKey: string,
		@UploadedFile() file: UploadedViewActionFile | undefined,
		@Body() body: Record<string, unknown>
	) {
		if (!file || !Buffer.isBuffer(file.buffer)) {
			throw new BadRequestException('file is required')
		}
		return this.service.executeFileAction(
			hostType,
			hostId,
			viewKey,
			actionKey,
			parseMultipartActionBody(body),
			file
		)
	}
}

@ApiTags('ViewExtension')
@ApiBearerAuth()
@Public()
@AllowClientSecretBindings(
	SecretTokenBindingType.ENTERPRISE_XPERT,
	SecretTokenBindingType.PUBLIC,
	SecretTokenBindingType.PUBLIC_WORKBENCH
)
@UseGuards(ApiKeyOrClientSecretAuthGuard)
@UseInterceptors(TransformInterceptor)
@Permissions(AIPermissionsEnum.CHAT_VIEW)
@Controller()
export class ViewExtensionController extends ViewExtensionRoutes {
	constructor(service: ViewExtensionService) {
		super(service)
	}
}

function parseMultipartActionBody(body: Record<string, unknown> | undefined): ExecuteViewActionDto {
	const targetId = normalizeOptionalString(body?.targetId)
	return {
		targetId,
		input: parseOptionalObject(body?.input, 'input') ?? undefined,
		parameters: parseOptionalObject(body?.parameters, 'parameters') as
			| Record<string, XpertViewScalar | XpertViewScalar[]>
			| undefined
	}
}

function parseOptionalObject(value: unknown, fieldName: string): Record<string, unknown> | undefined {
	if (value === undefined || value === null || value === '') {
		return undefined
	}
	const parsed = typeof value === 'string' ? parseJson(value, fieldName) : value
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new BadRequestException(`${fieldName} must be a JSON object`)
	}
	return parsed as Record<string, unknown>
}

function parseJson(value: string, fieldName: string): unknown {
	try {
		return JSON.parse(value)
	} catch {
		throw new BadRequestException(`${fieldName} must be valid JSON`)
	}
}

function normalizeOptionalString(value: unknown): string | undefined {
	return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
