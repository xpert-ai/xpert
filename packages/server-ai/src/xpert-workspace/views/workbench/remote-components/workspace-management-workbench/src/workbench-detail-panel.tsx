import {
    Badge,
    Button,
    Card,
    CardContent,
    CardHeader,
    CardTitle,
    Separator,
    Spinner,
    Tabs,
    TabsContent,
    TabsList,
    TabsTrigger,
    cn
} from '@xpert-ai/shadcn-ui'
import {
    CircleCheck,
    Database,
    FileText,
    GitBranch,
    Info,
    Link,
    ListTree,
    Network,
    Package,
    Settings,
    Sparkles,
    Wrench
} from '@/icons/hugeicons'
import { DetailHeader, MetricCard, ResultBanner, StatusBadge } from './workbench-ui'
import { useWorkbenchI18n } from './workbench-i18n'
import type { RecordValue, ResourceKey, WorkspaceResource } from './workbench-model'
import { displayName, isRecord, numberText, statusOf, text } from './workbench-utils'

type Props = {
    error: string
    catalog: unknown
    toolsetsCatalog: unknown
    managementCatalog: unknown
    selected: RecordValue | null
    detailLoading: boolean
    actionLoading: string | null
    resource: ResourceKey
    currentResource: WorkspaceResource
    selectedStatus: string
    fileList: string[]
    inspection: RecordValue | null
    preview: RecordValue | null
    file: RecordValue | null
    capabilities: RecordValue | null
    resourceOperation: RecordValue | null
    detailTab: 'overview' | 'files' | 'revision' | 'tools' | 'capabilities'
    setDetailTab(value: 'overview' | 'files' | 'revision' | 'tools' | 'capabilities'): void
    readFile(path: string): void | Promise<void>
    loadCapabilities(): void | Promise<void>
    previewBinding(): void | Promise<void>
    runResourceOperation(operation: string): void | Promise<void>
}

export function WorkspaceManagementDetailPanel({
    error,
    catalog,
    toolsetsCatalog,
    managementCatalog,
    selected,
    detailLoading,
    actionLoading,
    resource,
    currentResource,
    selectedStatus,
    fileList,
    inspection,
    preview,
    file,
    capabilities,
    resourceOperation,
    detailTab,
    setDetailTab,
    readFile,
    loadCapabilities,
    previewBinding,
    runResourceOperation
}: Props) {
    const copy = useWorkbenchI18n()
    const CurrentResourceIcon = currentResource.icon
    const toolset = isRecord(inspection?.toolset) ? inspection.toolset : null
    const toolsetTools = Array.isArray(toolset?.tools) ? toolset.tools.filter(isRecord) : []
    const capabilityServers = Array.isArray(capabilities?.servers) ? capabilities.servers.filter(isRecord) : []

    return (
        <section className="min-h-0 overflow-y-auto p-4 sm:p-6" aria-live="polite">
            {error && (catalog || toolsetsCatalog || managementCatalog) && (
                <ResultBanner
                    className="mb-4"
                    status="error"
                    title={copy.label('workspaceRequestFailed')}
                    description={error}
                />
            )}
            {selected && (detailLoading || actionLoading) && (
                <div
                    className="mb-4 flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm text-muted-foreground"
                    role="status"
                    aria-live="polite"
                    aria-busy="true"
                >
                    <Spinner data-icon="inline-start" aria-label={copy.loading} className="text-primary" />
                    <span>{detailLoading ? copy.loadingDetail : copy.loadingAdditionalStatus}</span>
                </div>
            )}
            {!selected && (
                <div className="grid min-h-64 place-items-center rounded-lg border border-dashed border-border p-6 text-center">
                    <div>
                        <div className="flex items-center justify-center gap-2 text-sm font-medium">
                            <CurrentResourceIcon aria-hidden className={cn('size-4', currentResource.iconClassName)} />
                            {resource === 'toolsets'
                                ? copy.label('selectToolset')
                                : resource === 'skills'
                                  ? copy.label('selectSkill')
                                  : copy.selectResource(resource)}
                        </div>
                        <p className="mt-1 text-sm text-muted-foreground">
                            {resource === 'toolsets'
                                ? copy.label('selectToolsetDescription')
                                : copy.selectResourceDescription(resource)}
                        </p>
                    </div>
                </div>
            )}
            {selected && !detailLoading && resource === 'skills' && (
                <div className="flex flex-col gap-4">
                    <DetailHeader
                        title={displayName(selected)}
                        description={text(selected, 'description')}
                        status={selectedStatus ? <StatusBadge status={selectedStatus} /> : undefined}
                        revision={
                            text(inspection, 'revision')
                                ? `${copy.label('currentRevision')} ${text(inspection, 'revision')}`
                                : undefined
                        }
                    />
                    <Tabs value={detailTab} onValueChange={(value) => setDetailTab(value as typeof detailTab)}>
                        <TabsList>
                            <TabsTrigger value="overview">
                                <span className="inline-flex items-center gap-1.5">
                                    <Info aria-hidden className="size-3.5 text-primary" />
                                    {copy.label('details')}
                                </span>
                            </TabsTrigger>
                            <TabsTrigger value="files" disabled={!inspection}>
                                <span className="inline-flex items-center gap-1.5">
                                    <FileText aria-hidden className="size-3.5 text-chart-2" />
                                    {copy.label('files')}
                                    {inspection && <Badge variant="secondary">{fileList.length}</Badge>}
                                </span>
                            </TabsTrigger>
                            <TabsTrigger value="revision">
                                <span className="inline-flex items-center gap-1.5">
                                    <GitBranch aria-hidden className="size-3.5 text-chart-3" />
                                    {copy.revision}
                                </span>
                            </TabsTrigger>
                        </TabsList>
                        <TabsContent value="overview" className="mt-4 flex flex-col gap-4">
                            {inspection ? (
                                <Card>
                                    <CardHeader>
                                        <CardTitle className="flex items-center gap-2">
                                            <Sparkles aria-hidden className="size-4 text-chart-5" />
                                            {copy.label('skillInspection')}
                                        </CardTitle>
                                    </CardHeader>
                                    <CardContent className="grid gap-3 sm:grid-cols-3">
                                        <MetricCard
                                            label={copy.label('version')}
                                            value={
                                                text(isRecord(inspection.skill) ? inspection.skill : null, 'version') ||
                                                '—'
                                            }
                                        />
                                        <MetricCard
                                            label={copy.label('fileCount')}
                                            value={text(inspection, 'fileCount') || String(fileList.length)}
                                        />
                                        <MetricCard
                                            label={copy.label('source')}
                                            value={
                                                text(isRecord(inspection.skill) ? inspection.skill : null, 'source') ||
                                                'workspace'
                                            }
                                        />
                                    </CardContent>
                                </Card>
                            ) : preview ? (
                                <Card>
                                    <CardHeader>
                                        <CardTitle className="flex items-center gap-2">
                                            <Package aria-hidden className="size-4 text-chart-3" />
                                            {copy.label('installationPreview')}
                                        </CardTitle>
                                    </CardHeader>
                                    <CardContent className="flex flex-col gap-3 text-sm">
                                        <p>{text(preview, 'summary')}</p>
                                        <Separator />
                                        <div className="grid gap-3 sm:grid-cols-2">
                                            <MetricCard
                                                label={copy.label('expectedEffect')}
                                                value={text(preview, 'expectedEffect') || '—'}
                                            />
                                            <MetricCard
                                                label={copy.label('previewRevision')}
                                                value={text(preview, 'previewRevision') || '—'}
                                            />
                                        </div>
                                    </CardContent>
                                </Card>
                            ) : (
                                <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
                                    {copy.label('skillDetailsLoading')}
                                </div>
                            )}
                        </TabsContent>
                        <TabsContent value="files" className="mt-4">
                            <Card>
                                <CardHeader>
                                    <CardTitle className="flex items-center gap-2">
                                        <FileText aria-hidden className="size-4 text-chart-2" />
                                        {copy.label('restrictedFileAccess')}
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="flex flex-col gap-3">
                                    <div className="flex flex-wrap gap-2">
                                        {fileList.length ? (
                                            fileList.map((path) => (
                                                <Button
                                                    key={path}
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={Boolean(actionLoading)}
                                                    onClick={() => void readFile(path)}
                                                >
                                                    {actionLoading === 'read' ? (
                                                        <Spinner data-icon="inline-start" aria-label={copy.loading} />
                                                    ) : (
                                                        <FileText aria-hidden className="size-3.5 text-chart-2" />
                                                    )}
                                                    {path}
                                                </Button>
                                            ))
                                        ) : (
                                            <p className="text-sm text-muted-foreground">
                                                {copy.label('noReadableFiles')}
                                            </p>
                                        )}
                                    </div>
                                    {file && (
                                        <pre className="max-h-[28rem] overflow-auto rounded-md bg-muted p-3 text-xs leading-relaxed whitespace-pre-wrap">
                                            {text(file, 'contents')}
                                        </pre>
                                    )}
                                </CardContent>
                            </Card>
                        </TabsContent>
                        <TabsContent value="revision" className="mt-4">
                            <Card>
                                <CardHeader>
                                    <CardTitle className="flex items-center gap-2">
                                        <GitBranch aria-hidden className="size-4 text-chart-3" />
                                        {copy.label('revisionValidation')}
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="flex flex-col gap-3 text-sm">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <StatusBadge
                                            status={text(inspection ?? preview ?? selected, 'status') || 'unknown'}
                                        />
                                        <span className="font-mono text-xs text-muted-foreground">
                                            {text(inspection, 'revision') || text(preview, 'previewRevision') || '—'}
                                        </span>
                                    </div>
                                    <p className="text-muted-foreground">
                                        {text(preview, 'summary') || copy.label('fileRevisionDescription')}
                                    </p>
                                </CardContent>
                            </Card>
                        </TabsContent>
                    </Tabs>
                </div>
            )}
            {selected && !detailLoading && resource === 'toolsets' && (
                <div className="flex flex-col gap-4">
                    <DetailHeader
                        title={displayName(selected, resource)}
                        description={text(selected, 'description')}
                        status={selectedStatus ? <StatusBadge status={selectedStatus} /> : undefined}
                        revision={
                            text(inspection, 'revision')
                                ? `${copy.label('currentRevision')} ${text(inspection, 'revision')}`
                                : undefined
                        }
                    />
                    <div className="flex flex-wrap gap-2">
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void loadCapabilities()}
                            disabled={!inspection || Boolean(actionLoading)}
                        >
                            {actionLoading === 'capabilities' ? (
                                <Spinner data-icon="inline-start" aria-label={copy.loading} className="text-chart-2" />
                            ) : (
                                <Network aria-hidden className="size-4 text-chart-2" />
                            )}
                            {copy.label('discoverMcp')}
                        </Button>
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void previewBinding()}
                            disabled={!inspection || Boolean(actionLoading)}
                        >
                            {actionLoading === 'binding-preview' ? (
                                <Spinner
                                    data-icon="inline-start"
                                    aria-label={copy.label('loading')}
                                    className="text-primary"
                                />
                            ) : (
                                <Link aria-hidden className="size-4 text-primary" />
                            )}
                            {copy.label('bindingPreview')}
                        </Button>
                    </div>
                    <Tabs value={detailTab} onValueChange={(value) => setDetailTab(value as typeof detailTab)}>
                        <TabsList>
                            <TabsTrigger value="overview">
                                <span className="inline-flex items-center gap-1.5">
                                    <Info aria-hidden className="size-3.5 text-primary" />
                                    {copy.label('details')}
                                </span>
                            </TabsTrigger>
                            <TabsTrigger value="tools">
                                <span className="inline-flex items-center gap-1.5">
                                    <ListTree aria-hidden className="size-3.5 text-chart-2" />
                                    {copy.label('tools')} <Badge variant="secondary">{toolsetTools.length}</Badge>
                                </span>
                            </TabsTrigger>
                            <TabsTrigger value="capabilities">
                                <span className="inline-flex items-center gap-1.5">
                                    <Network aria-hidden className="size-3.5 text-chart-2" />
                                    {copy.label('mcpCapabilities')}{' '}
                                    <Badge variant="secondary">{capabilityServers.length}</Badge>
                                </span>
                            </TabsTrigger>
                            <TabsTrigger value="revision">
                                <span className="inline-flex items-center gap-1.5">
                                    <GitBranch aria-hidden className="size-3.5 text-chart-3" />
                                    Revision
                                </span>
                            </TabsTrigger>
                        </TabsList>
                        <TabsContent value="overview" className="mt-4">
                            <Card>
                                <CardHeader>
                                    <CardTitle className="flex items-center gap-2">
                                        <Wrench aria-hidden className="size-4 text-chart-2" />
                                        {copy.label('toolsetInspection')}
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="grid gap-3 sm:grid-cols-3">
                                    <MetricCard
                                        label={copy.label('toolCount')}
                                        value={String(Number(inspection?.toolCount ?? toolsetTools.length))}
                                    />
                                    <MetricCard
                                        label={copy.label('category')}
                                        value={text(inspection, 'category') || text(selected, 'category') || '—'}
                                    />
                                    <MetricCard
                                        label={copy.label('type')}
                                        value={text(inspection, 'type') || text(selected, 'type') || '—'}
                                    />
                                </CardContent>
                            </Card>
                        </TabsContent>
                        <TabsContent value="tools" className="mt-4">
                            <Card>
                                <CardHeader>
                                    <CardTitle className="flex items-center gap-2">
                                        <ListTree aria-hidden className="size-4 text-chart-2" />
                                        {copy.label('toolInventory')}
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="flex flex-col gap-2">
                                    {toolsetTools.length ? (
                                        toolsetTools.map((tool) => (
                                            <div
                                                key={text(tool, 'id') || text(tool, 'name')}
                                                className="border-b border-border py-2 last:border-0"
                                            >
                                                <div className="font-medium">
                                                    {text(tool, 'label') || text(tool, 'name')}
                                                </div>
                                                <div className="text-xs text-muted-foreground">
                                                    {text(tool, 'description')}
                                                </div>
                                            </div>
                                        ))
                                    ) : (
                                        <p className="text-sm text-muted-foreground">{copy.label('noTools')}</p>
                                    )}
                                </CardContent>
                            </Card>
                        </TabsContent>
                        <TabsContent value="capabilities" className="mt-4">
                            <Card>
                                <CardHeader>
                                    <CardTitle className="flex items-center gap-2">
                                        <Network aria-hidden className="size-4 text-chart-2" />
                                        {copy.label('mcpCapabilities')}
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="flex flex-col gap-3">
                                    {capabilities ? (
                                        <>
                                            <div className="flex items-center gap-2 text-sm">
                                                <StatusBadge status={statusOf(capabilities)} />
                                                <span className="text-muted-foreground">
                                                    {text(capabilities, 'summary')}
                                                </span>
                                            </div>
                                            {capabilityServers.map((server) => (
                                                <div
                                                    key={text(server, 'serverName')}
                                                    className="rounded-md bg-muted p-3 text-sm"
                                                >
                                                    <div className="font-medium">
                                                        {text(server, 'serverName') || copy.label('mcpServer')}
                                                    </div>
                                                    <div className="mt-2 grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                                                        <span>
                                                            {copy.label('tools')}{' '}
                                                            {Array.isArray(server.tools) ? server.tools.length : 0}
                                                        </span>
                                                        <span>
                                                            {copy.label('resources')}{' '}
                                                            {Array.isArray(server.resources)
                                                                ? server.resources.length
                                                                : 0}
                                                        </span>
                                                        <span>
                                                            {copy.label('prompts')}{' '}
                                                            {Array.isArray(server.prompts) ? server.prompts.length : 0}
                                                        </span>
                                                        <span>
                                                            {copy.label('apps')}{' '}
                                                            {Array.isArray(server.apps) ? server.apps.length : 0}
                                                        </span>
                                                    </div>
                                                </div>
                                            ))}
                                        </>
                                    ) : (
                                        <p className="text-sm text-muted-foreground">
                                            {copy.label('discoverMcpDescription')}
                                        </p>
                                    )}
                                </CardContent>
                            </Card>
                        </TabsContent>
                        <TabsContent value="revision" className="mt-4">
                            <Card>
                                <CardHeader>
                                    <CardTitle className="flex items-center gap-2">
                                        <GitBranch aria-hidden className="size-4 text-chart-3" />
                                        {copy.revision} {copy.label('validation')}
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="flex flex-col gap-3 text-sm">
                                    <div className="flex items-center gap-2">
                                        <StatusBadge status={selectedStatus || 'unknown'} />
                                        <span className="font-mono text-xs text-muted-foreground">
                                            {text(inspection, 'revision') || '—'}
                                        </span>
                                    </div>
                                    <p className="text-muted-foreground">{copy.label('mcpRevisionDescription')}</p>
                                </CardContent>
                            </Card>
                        </TabsContent>
                    </Tabs>
                </div>
            )}
            {selected && !detailLoading && resource !== 'skills' && resource !== 'toolsets' && (
                <div className="flex flex-col gap-4">
                    <DetailHeader
                        title={displayName(selected, resource)}
                        description={text(selected, 'description') || text(selected, 'summary')}
                        status={<StatusBadge status={selectedStatus || 'ready'} />}
                        revision={
                            text(inspection, 'revision')
                                ? `${copy.label('currentRevision')} ${text(inspection, 'revision')}`
                                : undefined
                        }
                    />
                    <Card>
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2">
                                <CurrentResourceIcon
                                    aria-hidden
                                    className={cn('size-4', currentResource.iconClassName)}
                                />
                                {copy.currentResourceStatus(resource)}
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="grid gap-3 sm:grid-cols-3">
                            <MetricCard
                                label={copy.label('status')}
                                value={text(inspection ?? selected, 'status') || '—'}
                                status={<StatusBadge status={selectedStatus || 'ready'} />}
                            />
                            <MetricCard label={copy.revision} value={text(inspection, 'revision') || '—'} />
                            <MetricCard
                                label={copy.label('type')}
                                value={
                                    text(inspection ?? selected, 'type') ||
                                    text(inspection ?? selected, 'provider') ||
                                    resource
                                }
                            />
                        </CardContent>
                    </Card>
                    <div className="flex flex-wrap gap-2">
                        {resource === 'xperts' && (
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={!inspection || Boolean(actionLoading)}
                                onClick={() => void runResourceOperation('diff')}
                            >
                                <GitBranch aria-hidden className="size-3.5 text-chart-3" />
                                {copy.label('graphDiff')}
                            </Button>
                        )}
                        {resource === 'databases' && (
                            <>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={!inspection || Boolean(actionLoading)}
                                    onClick={() => void runResourceOperation('schemas')}
                                >
                                    <Database aria-hidden className="size-3.5 text-chart-1" />
                                    {copy.label('readSchemas')}
                                </Button>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={!inspection || Boolean(actionLoading)}
                                    onClick={() => void runResourceOperation('tables')}
                                >
                                    <ListTree aria-hidden className="size-3.5 text-chart-2" />
                                    {copy.label('tableMetadata')}
                                </Button>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={!inspection || Boolean(actionLoading)}
                                    onClick={() => void runResourceOperation('health')}
                                >
                                    <CircleCheck aria-hidden className="size-3.5 text-primary" />
                                    {copy.label('healthCheck')}
                                </Button>
                            </>
                        )}
                        {resource === 'env' && (
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={!inspection || Boolean(actionLoading)}
                                onClick={() => void runResourceOperation('default')}
                            >
                                <Settings aria-hidden className="size-3.5 text-chart-3" />
                                {copy.label('defaultEnvironment')}
                            </Button>
                        )}
                        {resource === 'knowledgebases' && (
                            <>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={!inspection || Boolean(actionLoading)}
                                    onClick={() => void runResourceOperation('documents')}
                                >
                                    <FileText aria-hidden className="size-3.5 text-chart-2" />
                                    {copy.label('documentStatus')}
                                </Button>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={!inspection || Boolean(actionLoading)}
                                    onClick={() => void runResourceOperation('index_status')}
                                >
                                    <Network aria-hidden className="size-3.5 text-chart-5" />
                                    {copy.label('indexStatus')}
                                </Button>
                            </>
                        )}
                        {resource === 'connectors' && (
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={!inspection || Boolean(actionLoading)}
                                onClick={() => void runResourceOperation('resources')}
                            >
                                <Package aria-hidden className="size-3.5 text-accent" />
                                {copy.label('pluginResources')}
                            </Button>
                        )}
                    </div>
                    {resourceOperation && (
                        <Card>
                            <CardHeader>
                                <CardTitle className="flex items-center gap-2">
                                    <Info aria-hidden className="size-4 text-primary" />
                                    {copy.label('additionalStatus')}
                                </CardTitle>
                            </CardHeader>
                            <CardContent className="flex flex-col gap-2 text-sm">
                                <div className="flex items-center gap-2">
                                    <StatusBadge status={statusOf(resourceOperation)} />
                                    <span className="text-muted-foreground">{text(resourceOperation, 'summary')}</span>
                                </div>
                                <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
                                    <span>
                                        {copy.label('items')}{' '}
                                        {numberText(resourceOperation, 'total') ||
                                            (Array.isArray(resourceOperation.items)
                                                ? resourceOperation.items.length
                                                : '—')}
                                    </span>
                                    <span>
                                        {copy.revision} {text(resourceOperation, 'revision') || '—'}
                                    </span>
                                    <span>
                                        {copy.label('status')}{' '}
                                        {text(resourceOperation, 'health') ||
                                            text(resourceOperation, 'indexStatus') ||
                                            text(resourceOperation, 'status') ||
                                            '—'}
                                    </span>
                                </div>
                            </CardContent>
                        </Card>
                    )}
                    <Card>
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2">
                                <Info aria-hidden className="size-4 text-muted-foreground" />
                                {copy.label('statusSummary')}
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="flex flex-col gap-2 text-sm">
                            <p className="text-muted-foreground">
                                {text(inspection, 'summary') ||
                                    text(selected, 'summary') ||
                                    copy.label('resourceMetadataLoaded')}
                            </p>
                            <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                                {resource === 'databases' && (
                                    <span>
                                        {copy.label('schemas')} {numberText(inspection, 'schemaCount') || '—'}
                                    </span>
                                )}
                                {resource === 'databases' && (
                                    <span>
                                        {copy.label('tables')} {numberText(inspection, 'tableCount') || '—'}
                                    </span>
                                )}
                                {resource === 'env' && (
                                    <span>
                                        {copy.label('variables')} {numberText(inspection, 'variableCount') || '—'}
                                    </span>
                                )}
                                {resource === 'knowledgebases' && (
                                    <span>
                                        {copy.label('documents')} {numberText(inspection, 'documentCount') || '—'}
                                    </span>
                                )}
                                {resource === 'knowledgebases' && (
                                    <span>
                                        {copy.label('index')} {text(inspection, 'indexStatus') || '—'}
                                    </span>
                                )}
                                {resource === 'connectors' && (
                                    <span>
                                        {copy.label('provider')} {text(inspection, 'provider') || '—'}
                                    </span>
                                )}
                                {resource === 'xperts' && (
                                    <span>
                                        {copy.label('nodes')} {numberText(inspection, 'nodeCount') || '—'}
                                    </span>
                                )}
                            </div>
                        </CardContent>
                    </Card>
                </div>
            )}
        </section>
    )
}
