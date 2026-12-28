import { Button, Card, CardContent, CardHeader, CardTitle } from '@xpert-ai/shadcn-ui'
import { ClipboardCheck, GitBranch, Link, Settings } from '@/icons/hugeicons'
import { useWorkbenchI18n } from './workbench-i18n'
import type { RecordValue, ResourceKey } from './workbench-model'
import { StatusBadge } from './workbench-ui'
import { statusOf, text } from './workbench-utils'

export function WorkspaceManagementReviewPanel({
    resource,
    selectedStatus,
    inspection,
    preview,
    bindingPreview,
    projectId
}: {
    resource: ResourceKey
    selectedStatus: string
    inspection: RecordValue | null
    preview: RecordValue | null
    bindingPreview: RecordValue | null
    projectId: string
}) {
    const copy = useWorkbenchI18n()
    return (
        <aside className="workspace-management-review min-h-0 overflow-y-auto border-l border-border p-4">
            <div className="mb-4 flex items-center gap-2 text-sm font-semibold">
                <ClipboardCheck aria-hidden className="size-4 text-primary" />
                {copy.review}
            </div>
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm">
                        <GitBranch aria-hidden className="size-4 text-chart-3" />
                        {copy.revision}
                    </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">{copy.statusLabel}</span>
                        <StatusBadge status={selectedStatus || 'unknown'} />
                    </div>
                    <div className="flex items-start justify-between gap-2">
                        <span className="text-muted-foreground">{copy.current}</span>
                        <span className="max-w-[9rem] truncate font-mono text-xs">
                            {text(inspection, 'revision') || '—'}
                        </span>
                    </div>
                    {preview && (
                        <div className="flex items-start justify-between gap-2">
                            <span className="text-muted-foreground">{copy.preview}</span>
                            <span className="max-w-[9rem] truncate font-mono text-xs">
                                {text(preview, 'previewRevision') || '—'}
                            </span>
                        </div>
                    )}
                </CardContent>
            </Card>
            <Card className="mt-3">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm">
                        <Settings aria-hidden className="size-4 text-chart-3" />
                        {copy.access}
                    </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-2 text-xs text-muted-foreground">
                    <div>{copy.workspaceContext}</div>
                    <div className="truncate font-mono text-foreground">{projectId || '—'}</div>
                    <div>{copy.capabilityControlled}</div>
                </CardContent>
            </Card>
            <Card className="mt-3">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm">
                        <Link aria-hidden className="size-4 text-primary" />
                        {resource === 'toolsets'
                            ? copy.bindingPreview
                            : resource === 'skills'
                              ? copy.installPreview
                              : copy.currentResourceStatus(resource)}
                    </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 text-sm">
                    {resource === 'toolsets' ? (
                        bindingPreview ? (
                            <>
                                <StatusBadge status={statusOf(bindingPreview)} />
                                <p className="text-muted-foreground">
                                    {text(bindingPreview, 'summary') || copy.noAssistantDraftChanged}
                                </p>
                                {Array.isArray(bindingPreview.targets) && (
                                    <p className="text-xs text-muted-foreground">
                                        {copy.label('authorableAssistants')} {bindingPreview.targets.length}
                                    </p>
                                )}
                            </>
                        ) : (
                            <p className="text-muted-foreground">{copy.selectToolsetBinding}</p>
                        )
                    ) : resource === 'skills' ? (
                        preview ? (
                            <>
                                <StatusBadge status={statusOf(preview)} />
                                <p className="text-muted-foreground">
                                    {text(preview, 'summary') || copy.previewGenerated}
                                </p>
                            </>
                        ) : (
                            <p className="text-muted-foreground">{copy.selectSkillPreview}</p>
                        )
                    ) : inspection ? (
                        <>
                            <StatusBadge status={statusOf(inspection)} />
                            <p className="text-muted-foreground">
                                {text(inspection, 'summary') || copy.currentResourceLoaded}
                            </p>
                        </>
                    ) : (
                        <p className="text-muted-foreground">{copy.selectResourceStatus}</p>
                    )}
                </CardContent>
            </Card>
            <Button type="button" className="mt-4 w-full" disabled={!preview && !bindingPreview}>
                {copy.label('reviewChanges')}
            </Button>
        </aside>
    )
}
