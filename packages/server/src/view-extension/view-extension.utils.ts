import { normalizeViewAccess } from './view-access.schema'
import {
	AGENT_WORKBENCH_SLOT,
	I18nObject,
	XpertExtensionViewManifest,
	XpertRemoteComponentRuntime,
	XpertResolvedViewHostContext,
	XpertViewActionDefinition,
	XpertViewActionPlacement,
	XpertViewActionTransport,
	XpertViewActionType,
	XpertViewClientCommandDefinition,
	XpertViewDataSource,
	XpertViewFilter,
	XpertViewFilterOperator,
	XpertViewFileAccessDefinition,
	XpertViewFileAccessPurpose,
	XpertViewHostContext,
	XpertViewHostEventSubscriptionActionType,
	XpertViewHostEvents,
	XpertViewParameterDefinition,
	XpertViewQuery,
	XpertViewScalar,
	XpertViewSchemaType
} from '@xpert-ai/contracts'
import { BadRequestException, UnauthorizedException } from '@nestjs/common'
import { LanguagesEnum } from '@xpert-ai/contracts'
import i18next from 'i18next'
import { RequestContext } from '../core/context'

const ALLOWED_SCHEMA_TYPES = new Set<XpertViewSchemaType>([
	'stats',
	'table',
	'list',
	'detail',
	'raw_json',
	'remote_component'
])
const ALLOWED_ACTION_TYPES = new Set<XpertViewActionType>(['invoke', 'navigate', 'open_detail', 'refresh'])
const ALLOWED_ACTION_PLACEMENTS = new Set<XpertViewActionPlacement>(['toolbar', 'row'])
const ALLOWED_ACTION_TRANSPORTS = new Set<XpertViewActionTransport>(['json', 'file'])
const ALLOWED_FILE_ACCESS_PURPOSES = new Set<XpertViewFileAccessPurpose>(['preview', 'download'])
const ALLOWED_REMOTE_COMPONENT_RUNTIMES = new Set<XpertRemoteComponentRuntime>(['react', 'vue', 'esm'])
const ALLOWED_HOST_EVENT_ACTION_TYPES = new Set<XpertViewHostEventSubscriptionActionType>([
	'refresh',
	'forward',
	'refresh-and-forward'
])
const VIEW_KEY_SEPARATOR = '__'
const ALLOWED_QUERY_KEYS = new Set([
	'page',
	'pageSize',
	'cursor',
	'search',
	'sortBy',
	'sortDirection',
	'filters',
	'selectionId',
	'parameters'
])

const VIEW_EXTENSION_QUERY_ERROR_KEYS = {
	queryParameters: 'ViewExtension.Errors.QueryParameters',
	pagination: 'ViewExtension.Errors.Pagination',
	cursor: 'ViewExtension.Errors.Cursor',
	search: 'ViewExtension.Errors.Search',
	sorting: 'ViewExtension.Errors.Sorting',
	filters: 'ViewExtension.Errors.Filters',
	selection: 'ViewExtension.Errors.Selection',
	parameterized: 'ViewExtension.Errors.Parameterized'
} as const

const VIEW_EXTENSION_QUERY_ERROR_DEFAULTS: Record<keyof typeof VIEW_EXTENSION_QUERY_ERROR_KEYS, string> = {
	queryParameters: 'This view does not support query parameters',
	pagination: 'This view does not support pagination',
	cursor: 'This view does not support cursor queries',
	search: 'This view does not support search',
	sorting: 'This view does not support sorting',
	filters: 'This view does not support filters',
	selection: 'This view does not support selection queries',
	parameterized: 'This view does not support parameterized queries'
}

export function buildBaseViewHostContext(hostType: string, hostId: string): XpertViewHostContext {
	const tenantId = RequestContext.currentTenantId()
	const organizationId = RequestContext.getOrganizationId()
	const userId = RequestContext.currentUserId()

	if (!tenantId || !userId) {
		throw new UnauthorizedException()
	}

	return {
		tenantId,
		organizationId,
		userId,
		hostType,
		hostId,
		locale: RequestContext.getLanguageCode() ?? LanguagesEnum.English
	}
}

export function isSupportedRemoteComponentRuntime(runtime: string | undefined): runtime is XpertRemoteComponentRuntime {
	return ALLOWED_REMOTE_COMPONENT_RUNTIMES.has(runtime as XpertRemoteComponentRuntime)
}

export function normalizeManifest(
	manifest: XpertExtensionViewManifest,
	providerKey: string,
	context: XpertResolvedViewHostContext,
	slot: string
): XpertExtensionViewManifest {
	validateProviderKey(providerKey)
	validateManifestShape(manifest, providerKey, context, slot)

	const normalized: XpertExtensionViewManifest = {
		...manifest,
		access: normalizeViewAccess(manifest.access),
		key: composePublicViewKey(providerKey, manifest.key),
		source: {
			provider: providerKey,
			plugin: manifest.source?.plugin,
			version: manifest.source?.version
		},
		dataSource: normalizeDataSource(manifest.dataSource),
		runtime: normalizeRuntime(manifest, context),
		actions: normalizeActions(manifest.actions),
		clientCommands: normalizeClientCommands(manifest.clientCommands),
		fileAccess: normalizeFileAccess(manifest.fileAccess),
		hostEvents: normalizeHostEvents(manifest.hostEvents)
	}

	// Project access lets ChatKit mount the editor for a resource without advertising it as an Assistant tool.
	if (
		context.hostType === 'agent' &&
		slot === AGENT_WORKBENCH_SLOT &&
		context.runtimeScope?.projectId &&
		manifest.activation?.projectResource &&
		!matchesFeatureActivation(manifest, context)
	) {
		normalized.workbench = {
			...manifest.workbench,
			openMode: 'on-demand',
			menu: { ...manifest.workbench?.menu, enabled: false }
		}
	}
	return normalized
}

function normalizeRuntime(
	manifest: XpertExtensionViewManifest,
	context: XpertResolvedViewHostContext
): XpertExtensionViewManifest['runtime'] {
	const requiredFeatures = normalizeStringList(manifest.activation?.requiredFeatures)
	if (!requiredFeatures.length) {
		return undefined
	}

	const providersByFeature = context.capabilities?.featureProviders
	if (!providersByFeature) {
		return undefined
	}

	const [firstFeature, ...remainingFeatures] = requiredFeatures
	const eligibleProviderIds = remainingFeatures.reduce(
		(providerIds, feature) => {
			const featureProviderIds = new Set((providersByFeature[feature] ?? []).map(({ xpertId }) => xpertId))
			return new Set([...providerIds].filter((xpertId) => featureProviderIds.has(xpertId)))
		},
		new Set((providersByFeature[firstFeature] ?? []).map(({ xpertId }) => xpertId))
	)

	return {
		featureProviders: (providersByFeature[firstFeature] ?? []).filter(({ xpertId }, index, providers) => {
			return (
				eligibleProviderIds.has(xpertId) &&
				providers.findIndex((provider) => provider.xpertId === xpertId) === index
			)
		})
	}
}

export function isManifestActiveForContext(
	manifest: XpertExtensionViewManifest,
	context: XpertResolvedViewHostContext,
	purpose: 'discover' | 'open' = 'discover'
): boolean {
	const activation = manifest.activation
	// Project editors must be discoverable so ChatKit can mount them locally on demand.
	// This grants no tool capability or resource access: provider actions still authorize the actor.
	if (activation?.projectResource && (context.hostType === 'project' || context.runtimeScope?.projectId)) return true
	return matchesFeatureActivation(manifest, context)
}

function matchesFeatureActivation(
	manifest: XpertExtensionViewManifest,
	context: XpertResolvedViewHostContext
): boolean {
	const requiredFeatures = normalizeStringList(manifest.activation?.requiredFeatures)

	if (requiresFeatureActivation(manifest, context) && requiredFeatures.length === 0) {
		return false
	}

	if (requiredFeatures.length) {
		const availableFeatures = new Set(normalizeStringList(context.capabilities?.features))
		if (!requiredFeatures.every((feature) => availableFeatures.has(feature))) {
			return false
		}
	}

	return true
}

function requiresFeatureActivation(
	manifest: XpertExtensionViewManifest,
	context: XpertResolvedViewHostContext
): boolean {
	return context.slots.find((slot) => slot.key === manifest.slot)?.manifestPolicy?.requireFeatureActivation === true
}

export function composePublicViewKey(providerKey: string, manifestKey: string) {
	validateProviderKey(providerKey)
	validateManifestKey(manifestKey)
	return `${providerKey}${VIEW_KEY_SEPARATOR}${manifestKey}`
}

export function splitPublicViewKey(viewKey: string) {
	const separatorIndex = viewKey.indexOf(VIEW_KEY_SEPARATOR)
	if (separatorIndex <= 0 || separatorIndex === viewKey.length - VIEW_KEY_SEPARATOR.length) {
		throw new BadRequestException(`Invalid view key '${viewKey}'`)
	}

	const providerKey = viewKey.slice(0, separatorIndex)
	const manifestKey = viewKey.slice(separatorIndex + VIEW_KEY_SEPARATOR.length)

	validateProviderKey(providerKey)
	validateManifestKey(manifestKey)

	return {
		providerKey,
		manifestKey
	}
}

export function validateQuery(query: XpertViewQuery, dataSource: XpertViewDataSource) {
	const schema = dataSource.querySchema
	const hasQuery =
		query.page !== undefined ||
		query.pageSize !== undefined ||
		query.cursor !== undefined ||
		query.search !== undefined ||
		query.sortBy !== undefined ||
		query.sortDirection !== undefined ||
		query.selectionId !== undefined ||
		(query.filters?.length ?? 0) > 0 ||
		Object.keys(query.parameters ?? {}).length > 0

	if (!schema) {
		if (hasQuery) {
			throwViewExtensionQueryException('queryParameters')
		}

		return query
	}

	if (!schema.supportsPagination && (query.page !== undefined || query.pageSize !== undefined)) {
		throwViewExtensionQueryException('pagination')
	}

	if (!schema.supportsCursor && query.cursor) {
		throwViewExtensionQueryException('cursor')
	}

	if (!schema.supportsSearch && query.search) {
		throwViewExtensionQueryException('search')
	}

	if (!schema.supportsSort && (query.sortBy || query.sortDirection)) {
		throwViewExtensionQueryException('sorting')
	}

	if (!schema.supportsFilter && query.filters?.length) {
		throwViewExtensionQueryException('filters')
	}

	if (!schema.supportsSelection && query.selectionId) {
		throwViewExtensionQueryException('selection')
	}

	if (!schema.supportsParameters && Object.keys(query.parameters ?? {}).length > 0) {
		throwViewExtensionQueryException('parameterized')
	}

	return query
}

function throwViewExtensionQueryException(key: keyof typeof VIEW_EXTENSION_QUERY_ERROR_KEYS): never {
	const i18nKey = VIEW_EXTENSION_QUERY_ERROR_KEYS[key]
	const message = i18next.t(`server:${i18nKey}`, {
		defaultValue: VIEW_EXTENSION_QUERY_ERROR_DEFAULTS[key]
	})

	throw new BadRequestException({
		message,
		i18nKey
	})
}

export function parseViewQuery(input: Record<string, string | string[] | undefined>): XpertViewQuery {
	for (const key of Object.keys(input)) {
		if (!ALLOWED_QUERY_KEYS.has(key)) {
			throw new BadRequestException(`Unsupported query parameter '${key}'`)
		}
	}

	const page = parseOptionalPositiveInt(input['page'])
	const pageSize = parseOptionalPositiveInt(input['pageSize'])
	const cursor = parseOptionalString(input['cursor'])
	const search = parseOptionalString(input['search'])
	const sortBy = parseOptionalString(input['sortBy'])
	const sortDirection = parseSortDirection(input['sortDirection'])
	const selectionId = parseOptionalString(input['selectionId'])
	const filters = parseFilters(input['filters'])
	const parameters = parseParameters(input['parameters'])

	return {
		page,
		pageSize,
		cursor,
		search,
		sortBy,
		sortDirection,
		filters,
		selectionId,
		parameters
	}
}

export function parseParameterOptionsQuery(input: Record<string, string | string[] | undefined>) {
	for (const key of Object.keys(input)) {
		if (key !== 'search' && key !== 'parameters') {
			throw new BadRequestException(`Unsupported query parameter '${key}'`)
		}
	}

	return {
		search: parseOptionalString(input['search']),
		parameters: parseParameters(input['parameters'])
	}
}

function validateManifestShape(
	manifest: XpertExtensionViewManifest,
	providerKey: string,
	context: XpertResolvedViewHostContext,
	slot: string
) {
	validateManifestKey(manifest.key)

	if (!hasI18nText(manifest.title)) {
		throw new BadRequestException(`View manifest '${providerKey}:${manifest.key}' must have a title`)
	}

	if (manifest.description !== undefined) {
		assertI18nText(
			manifest.description,
			`View manifest '${providerKey}:${manifest.key}' has an invalid description`
		)
	}

	if (manifest.hostType !== context.hostType) {
		throw new BadRequestException(`View manifest '${providerKey}:${manifest.key}' has an invalid hostType`)
	}

	if (manifest.slot !== slot) {
		throw new BadRequestException(`View manifest '${providerKey}:${manifest.key}' has an invalid slot`)
	}

	if (!ALLOWED_SCHEMA_TYPES.has(manifest.view.type)) {
		throw new BadRequestException(`Unsupported view schema type '${manifest.view.type}'`)
	}

	if (manifest.dataSource.mode !== 'platform') {
		throw new BadRequestException(
			`View manifest '${providerKey}:${manifest.key}' must use platform dataSource mode`
		)
	}

	validateSchemaText(manifest, providerKey)
	validateManifestParameters(manifest.parameters, providerKey, manifest.key)
}

function normalizeDataSource(dataSource: XpertViewDataSource): XpertViewDataSource {
	return {
		...dataSource,
		mode: 'platform'
	}
}

function normalizeActions(actions?: XpertViewActionDefinition[]) {
	return actions?.map((action) => {
		if (!action.key?.trim()) {
			throw new BadRequestException('View actions must have a key')
		}

		if (!hasI18nText(action.label)) {
			throw new BadRequestException(`View action '${action.key}' must have a label`)
		}

		if (action.confirm?.title !== undefined) {
			assertI18nText(action.confirm.title, `View action '${action.key}' has an invalid confirm title`)
		}

		if (action.confirm?.message !== undefined) {
			assertI18nText(action.confirm.message, `View action '${action.key}' has an invalid confirm message`)
		}

		if (!ALLOWED_ACTION_TYPES.has(action.actionType)) {
			throw new BadRequestException(`Unsupported action type '${action.actionType}'`)
		}

		const placement = action.placement ?? 'toolbar'
		if (!ALLOWED_ACTION_PLACEMENTS.has(placement)) {
			throw new BadRequestException(`Unsupported action placement '${placement}'`)
		}

		const transport = action.transport ?? 'json'
		if (!ALLOWED_ACTION_TRANSPORTS.has(transport)) {
			throw new BadRequestException(`Unsupported action transport '${transport}'`)
		}

		return {
			...action,
			placement,
			transport
		}
	})
}

function normalizeClientCommands(clientCommands?: XpertViewClientCommandDefinition[]) {
	const seenKeys = new Set<string>()

	return clientCommands?.map((command) => {
		if (!command.key?.trim()) {
			throw new BadRequestException('View client commands must have a key')
		}
		if (seenKeys.has(command.key)) {
			throw new BadRequestException(`Duplicate view client command '${command.key}'`)
		}
		seenKeys.add(command.key)
		if (command.required !== undefined && typeof command.required !== 'boolean') {
			throw new BadRequestException('View client command required must be a boolean')
		}
		if (command.label !== undefined) {
			assertI18nText(command.label, `View client command '${command.key}' has an invalid label`)
		}
		if (command.description !== undefined) {
			assertI18nText(command.description, `View client command '${command.key}' has an invalid description`)
		}

		return command
	})
}

function normalizeFileAccess(fileAccess?: XpertViewFileAccessDefinition): XpertViewFileAccessDefinition | undefined {
	if (!fileAccess) {
		return undefined
	}

	const purposes = [...new Set(fileAccess.purposes ?? [])]
	if (!purposes.length) {
		throw new BadRequestException('View file access must declare at least one purpose')
	}
	for (const purpose of purposes) {
		if (!ALLOWED_FILE_ACCESS_PURPOSES.has(purpose)) {
			throw new BadRequestException(`Unsupported view file access purpose '${purpose}'`)
		}
	}

	return { purposes }
}

function normalizeHostEvents(hostEvents?: XpertViewHostEvents) {
	if (!hostEvents) {
		return undefined
	}

	const seenKeys = new Set<string>()
	const subscriptions = (hostEvents.subscriptions ?? []).map((subscription) => {
		if (!subscription.key?.trim()) {
			throw new BadRequestException('View host event subscriptions must have a key')
		}
		if (!subscription.event?.trim()) {
			throw new BadRequestException(`View host event subscription '${subscription.key}' must have an event`)
		}
		if (seenKeys.has(subscription.key)) {
			throw new BadRequestException(`Duplicate view host event subscription '${subscription.key}'`)
		}
		seenKeys.add(subscription.key)

		const actionType = subscription.action?.type ?? 'refresh'
		if (!ALLOWED_HOST_EVENT_ACTION_TYPES.has(actionType)) {
			throw new BadRequestException(`Unsupported host event action '${actionType}'`)
		}
		const debounceMs = subscription.action?.debounceMs

		return {
			...subscription,
			filter: subscription.filter
				? {
						sources: normalizeStringList(subscription.filter.sources),
						toolNames: normalizeStringList(subscription.filter.toolNames),
						viewKeys: normalizeStringList(subscription.filter.viewKeys),
						visualizationTypes: normalizeStringList(subscription.filter.visualizationTypes)
					}
				: undefined,
			action: {
				type: actionType,
				debounceMs:
					typeof debounceMs === 'number' && Number.isFinite(debounceMs)
						? Math.max(0, Math.floor(debounceMs))
						: undefined
			}
		}
	})

	return {
		subscriptions
	}
}

function normalizeStringList(values?: string[]) {
	return (values ?? []).map((value) => value?.trim()).filter((value): value is string => Boolean(value))
}

function validateProviderKey(providerKey: string) {
	if (!providerKey?.trim() || providerKey.includes(VIEW_KEY_SEPARATOR)) {
		throw new BadRequestException(`Invalid provider key '${providerKey}'`)
	}
}

function validateManifestKey(manifestKey: string) {
	if (!manifestKey?.trim() || manifestKey.includes(VIEW_KEY_SEPARATOR)) {
		throw new BadRequestException(`Invalid manifest key '${manifestKey}'`)
	}
}

function validateSchemaText(manifest: XpertExtensionViewManifest, providerKey: string) {
	switch (manifest.view.type) {
		case 'stats':
			manifest.view.items.forEach((item) => {
				if (!hasI18nText(item.label)) {
					throw new BadRequestException(
						`Stats item '${providerKey}:${manifest.key}:${item.key}' must have a label`
					)
				}
			})
			break
		case 'table':
			manifest.view.columns.forEach((column) => {
				if (!hasI18nText(column.label)) {
					throw new BadRequestException(
						`Table column '${providerKey}:${manifest.key}:${column.key}' must have a label`
					)
				}
			})

			if (manifest.view.search?.placeholder !== undefined) {
				assertI18nText(
					manifest.view.search.placeholder,
					`Table view '${providerKey}:${manifest.key}' has an invalid search placeholder`
				)
			}
			break
		case 'list':
			if (manifest.view.search?.placeholder !== undefined) {
				assertI18nText(
					manifest.view.search.placeholder,
					`List view '${providerKey}:${manifest.key}' has an invalid search placeholder`
				)
			}
			break
		case 'detail':
			manifest.view.fields.forEach((field) => {
				if (!hasI18nText(field.label)) {
					throw new BadRequestException(
						`Detail field '${providerKey}:${manifest.key}:${field.key}' must have a label`
					)
				}
			})
			break
		case 'raw_json':
			break
		case 'remote_component':
			if (!isSupportedRemoteComponentRuntime(manifest.view.runtime)) {
				throw new BadRequestException(
					`Remote component view '${providerKey}:${manifest.key}' uses an unsupported runtime`
				)
			}
			if (manifest.view.protocolVersion !== 1) {
				throw new BadRequestException(
					`Remote component view '${providerKey}:${manifest.key}' has an unsupported protocolVersion`
				)
			}
			if (!manifest.view.component?.entry) {
				throw new BadRequestException(
					`Remote component view '${providerKey}:${manifest.key}' must define component.entry`
				)
			}
			break
	}
}

function validateManifestParameters(
	parameters: XpertViewParameterDefinition[] | undefined,
	providerKey: string,
	manifestKey: string
) {
	const seenKeys = new Set<string>()

	for (const parameter of parameters ?? []) {
		if (!parameter.key?.trim()) {
			throw new BadRequestException(`View parameter '${providerKey}:${manifestKey}' must have a key`)
		}

		if (seenKeys.has(parameter.key)) {
			throw new BadRequestException(`Duplicate view parameter '${providerKey}:${manifestKey}:${parameter.key}'`)
		}
		seenKeys.add(parameter.key)

		if (!hasI18nText(parameter.label)) {
			throw new BadRequestException(
				`View parameter '${providerKey}:${manifestKey}:${parameter.key}' must have a label`
			)
		}

		if (parameter.description !== undefined) {
			assertI18nText(
				parameter.description,
				`View parameter '${providerKey}:${manifestKey}:${parameter.key}' has an invalid description`
			)
		}
	}
}

function assertI18nText(value: unknown, message: string): asserts value is I18nObject {
	if (!isI18nObject(value)) {
		throw new BadRequestException(message)
	}
}

function hasI18nText(value: unknown): value is I18nObject {
	return isI18nObject(value) && value.en_US.trim().length > 0
}

function isI18nObject(value: unknown): value is I18nObject {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		return false
	}

	const english = Reflect.get(value, 'en_US')
	const chinese = Reflect.get(value, 'zh_Hans')

	if (typeof english !== 'string') {
		return false
	}

	if (chinese !== undefined && typeof chinese !== 'string') {
		return false
	}

	return true
}

function parseOptionalPositiveInt(value: string | string[] | undefined) {
	if (!value) {
		return undefined
	}

	if (Array.isArray(value)) {
		throw new BadRequestException('Duplicate query parameter')
	}

	const parsed = Number.parseInt(value, 10)
	if (!Number.isFinite(parsed) || parsed <= 0) {
		throw new BadRequestException(`Invalid numeric query parameter '${value}'`)
	}

	return parsed
}

function parseOptionalString(value: string | string[] | undefined) {
	if (!value) {
		return undefined
	}

	if (Array.isArray(value)) {
		throw new BadRequestException('Duplicate query parameter')
	}

	return value
}

function parseSortDirection(value: string | string[] | undefined) {
	const normalized = parseOptionalString(value)
	if (!normalized) {
		return undefined
	}

	if (normalized !== 'asc' && normalized !== 'desc') {
		throw new BadRequestException(`Invalid sortDirection '${normalized}'`)
	}

	return normalized
}

function parseFilters(value: string | string[] | undefined) {
	const normalized = parseOptionalString(value)
	if (!normalized) {
		return undefined
	}

	let parsed: unknown
	try {
		parsed = JSON.parse(normalized)
	} catch {
		throw new BadRequestException('Invalid filters payload')
	}

	if (!Array.isArray(parsed)) {
		throw new BadRequestException('filters must be an array')
	}

	return parsed.map(parseFilter)
}

function parseParameters(value: string | string[] | undefined) {
	const normalized = parseOptionalString(value)
	if (!normalized) {
		return undefined
	}

	let parsed: unknown
	try {
		parsed = JSON.parse(normalized)
	} catch {
		throw new BadRequestException('Invalid parameters payload')
	}

	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new BadRequestException('parameters must be an object')
	}

	const parameters: Record<string, XpertViewScalar | XpertViewScalar[]> = {}
	for (const [key, parameterValue] of Object.entries(parsed)) {
		if (!key.trim()) {
			throw new BadRequestException('Parameter key is required')
		}

		if (!isScalarOrScalarArray(parameterValue)) {
			throw new BadRequestException(`Invalid parameter value for '${key}'`)
		}

		parameters[key] = parameterValue
	}

	return parameters
}

function parseFilter(value: unknown): XpertViewFilter {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new BadRequestException('Invalid filter item')
	}

	const keyValue = Reflect.get(value, 'key')
	const operatorValue = Reflect.get(value, 'operator')
	const filterValue = Reflect.get(value, 'value')

	if (typeof keyValue !== 'string' || keyValue.length === 0) {
		throw new BadRequestException('Filter key is required')
	}

	if (
		operatorValue !== undefined &&
		operatorValue !== 'eq' &&
		operatorValue !== 'neq' &&
		operatorValue !== 'contains' &&
		operatorValue !== 'starts_with' &&
		operatorValue !== 'ends_with' &&
		operatorValue !== 'in' &&
		operatorValue !== 'gt' &&
		operatorValue !== 'gte' &&
		operatorValue !== 'lt' &&
		operatorValue !== 'lte'
	) {
		throw new BadRequestException(`Unsupported filter operator '${String(operatorValue)}'`)
	}

	if (!isScalarOrScalarArray(filterValue)) {
		throw new BadRequestException('Invalid filter value')
	}

	return {
		key: keyValue,
		operator: parseFilterOperator(operatorValue),
		value: filterValue
	}
}

function parseFilterOperator(value: unknown): XpertViewFilterOperator | undefined {
	if (
		value !== 'eq' &&
		value !== 'neq' &&
		value !== 'contains' &&
		value !== 'starts_with' &&
		value !== 'ends_with' &&
		value !== 'in' &&
		value !== 'gt' &&
		value !== 'gte' &&
		value !== 'lt' &&
		value !== 'lte'
	) {
		return undefined
	}

	return value
}

function isScalarOrScalarArray(
	value: unknown
): value is string | number | boolean | null | Array<string | number | boolean | null> {
	if (value === null) {
		return true
	}

	if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
		return true
	}

	if (!Array.isArray(value)) {
		return false
	}

	return value.every(
		(item) => item === null || typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean'
	)
}
