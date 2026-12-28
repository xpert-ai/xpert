import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    Button,
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    Input,
    Label,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Textarea
} from '@xpert-ai/shadcn-ui'
import { request } from '@xpert-ai/plugin-sdk/remote-component'
import { z } from 'zod'
import { workspaceProjectSwitchRequest } from './workbench-target-command'
import { getWorkbenchI18n, useWorkbenchI18n } from './workbench-i18n'

export type WorkspaceManagementTarget = Record<string, unknown>

const targetsResponse = z.object({
    item: z.object({
        status: z.string(),
        targets: z.array(z.record(z.unknown())),
        currentProjectId: z.string().nullable().optional(),
        resources: z.array(z.string().min(1)).optional()
    })
})

const actionResponse = z.object({
    success: z.boolean(),
    data: z.record(z.unknown()).optional(),
    message: z.union([z.string(), z.record(z.unknown())]).optional()
})

const clientCommandResponse = z.object({
    success: z.boolean(),
    code: z.string().optional(),
    message: z.string().optional()
})

const TARGET_PREFIX = 'workspace:'

function targetText(target: WorkspaceManagementTarget | null | undefined, key: string) {
    const value = target?.[key]
    return typeof value === 'string' ? value : ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function targetBinding(target: WorkspaceManagementTarget) {
    const value = target.binding
    return isRecord(value) ? value : undefined
}

function targetProjectId(target: WorkspaceManagementTarget) {
    const direct = targetText(target, 'projectId')
    if (direct) return direct
    return targetText(targetBinding(target), 'projectId')
}

function targetBindingStatus(target: WorkspaceManagementTarget) {
    const raw = target.binding
    if (typeof raw === 'string' && ['bound', 'unbound', 'repair_required'].includes(raw)) return raw
    const status = targetText(targetBinding(target), 'status') || targetText(target, 'bindingStatus')
    return status || (targetProjectId(target) ? 'bound' : 'unbound')
}

function targetValue(target: WorkspaceManagementTarget) {
    const projectId = targetProjectId(target)
    return projectId || `${TARGET_PREFIX}${targetText(target, 'workspaceId')}`
}

function targetLabel(target: WorkspaceManagementTarget, copy: ReturnType<typeof getWorkbenchI18n>) {
    const workspaceName =
        targetText(target, 'workspaceName') || targetText(target, 'name') || targetText(target, 'workspaceId')
    const projectName = targetText(target, 'projectName')
    const status = targetBindingStatus(target)
    if (status === 'unbound') return `${workspaceName} · ${copy.label('unboundProject')}`
    if (status === 'repair_required') return `${workspaceName} · ${copy.label('bindingNeedsRepair')}`
    return projectName ? `${workspaceName} · ${projectName}` : workspaceName
}

function responseProjectId(data: Record<string, unknown> | undefined) {
    if (!data) return ''
    const direct = targetText(data, 'projectId')
    if (direct) return direct
    const target = data.target
    return isRecord(target) ? targetText(target, 'projectId') : ''
}

export function workspaceTargetProjectId(target: WorkspaceManagementTarget | null | undefined) {
    return target ? targetProjectId(target) : ''
}

export function useWorkspaceManagementTargetSelection(connected: boolean, locale: string, contextRevision = 0) {
    const [targets, setTargets] = useState<WorkspaceManagementTarget[]>([])
    const [projectId, setProjectId] = useState('')
    const [runtimeProjectId, setRuntimeProjectId] = useState('')
    const [targetsLoading, setTargetsLoading] = useState(false)
    const [targetError, setTargetError] = useState('')
    const [enabledResources, setEnabledResources] = useState<string[]>([])
    const copy = getWorkbenchI18n(locale)

    const refreshTargets = useCallback(async () => {
        if (!connected) return
        setTargetsLoading(true)
        try {
            const response = targetsResponse.parse(
                await request('requestData', { query: { parameters: { operation: 'targets' } } })
            )
            const next = response.item.targets
            const nextRuntimeProjectId = response.item.currentProjectId ?? ''
            setEnabledResources(response.item.resources?.length ? response.item.resources : ['skills', 'toolsets'])
            setTargets(next)
            setRuntimeProjectId(nextRuntimeProjectId)
            setProjectId((current) => {
                if (nextRuntimeProjectId) {
                    return next.some((target) => targetProjectId(target) === nextRuntimeProjectId)
                        ? nextRuntimeProjectId
                        : ''
                }
                if (next.some((target) => targetProjectId(target) === current)) return current
                return targetProjectId(next.find((target) => targetBindingStatus(target) === 'bound'))
            })
            setTargetError('')
        } catch (cause) {
            setTargetError(cause instanceof Error ? cause.message : copy.label('manageableWorkspacesLoadFailed'))
        } finally {
            setTargetsLoading(false)
        }
    }, [connected, locale])

    useEffect(() => {
        if (connected) void refreshTargets()
        else {
            setTargets([])
            setProjectId('')
            setRuntimeProjectId('')
            setEnabledResources([])
            setTargetError('')
        }
    }, [connected, contextRevision, refreshTargets])

    return {
        targets,
        projectId,
        setProjectId,
        runtimeProjectId,
        targetsLoading,
        targetError,
        enabledResources,
        refreshTargets
    }
}

export function WorkspaceManagementTargetSelector({
    connected,
    projectId,
    runtimeProjectId,
    targets,
    targetsLoading,
    targetError,
    onProjectChange,
    onRefresh
}: {
    connected: boolean
    projectId: string
    runtimeProjectId: string
    targets: WorkspaceManagementTarget[]
    targetsLoading: boolean
    targetError?: string
    onProjectChange(projectId: string): void
    onRefresh(): Promise<void> | void
}) {
    const [pendingTarget, setPendingTarget] = useState<WorkspaceManagementTarget | null>(null)
    const [dialogOpen, setDialogOpen] = useState(false)
    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [saving, setSaving] = useState(false)
    const [actionError, setActionError] = useState('')
    const ensuringProjectId = useRef('')
    const pendingProjectId = useRef('')
    const [pendingProject, setPendingProject] = useState('')
    const copy = useWorkbenchI18n()

    const options = useMemo(
        () => targets.map((target) => ({ value: targetValue(target), label: targetLabel(target, copy), target })),
        [targets, copy]
    )

    const openBindingDialog = useCallback((target: WorkspaceManagementTarget) => {
        setPendingTarget(target)
        setName(targetText(target, 'workspaceName') || targetText(target, 'name'))
        setDescription('')
        setActionError('')
        setDialogOpen(true)
    }, [])

    const switchChatkitProject = useCallback(
        async (nextProjectId: string) => {
            if (!nextProjectId || nextProjectId === runtimeProjectId) return
            if (pendingProjectId.current === nextProjectId) return
            pendingProjectId.current = nextProjectId
            setPendingProject(nextProjectId)
            try {
                const result = clientCommandResponse.parse(
                    await request('invokeClientCommand', workspaceProjectSwitchRequest(nextProjectId))
                )
                if (!result.success) {
                    throw new Error(result.message || result.code || copy.label('chatkitProjectSwitchUnavailable'))
                }
            } catch (cause) {
                // Keep the local View selection usable when an older host does
                // not implement the optional ChatKit bridge command.
                setActionError(cause instanceof Error ? cause.message : copy.label('chatkitProjectSwitchFailed'))
                pendingProjectId.current = ''
                setPendingProject('')
            }
        },
        [copy, runtimeProjectId]
    )

    const ensureAndSwitchProject = useCallback(
        async (target: WorkspaceManagementTarget, fallbackProjectId: string) => {
            const workspaceId = targetText(target, 'workspaceId')
            if (!workspaceId) throw new Error(copy.label('workspaceIdMissing'))
            const response = actionResponse.parse(
                await request('executeAction', {
                    actionKey: 'create-management-project',
                    input: { workspaceId }
                })
            )
            if (!response.success) {
                const message = response.message
                throw new Error(typeof message === 'string' ? message : copy.label('repairBindingFailed'))
            }
            const nextProjectId = responseProjectId(response.data) || fallbackProjectId
            if (!nextProjectId) throw new Error(copy.label('managementProjectIdMissing'))
            onProjectChange(nextProjectId)
            await switchChatkitProject(nextProjectId)
        },
        [copy, onProjectChange, switchChatkitProject]
    )

    const reportEnsureError = useCallback(
        (cause: unknown) => {
            setActionError(cause instanceof Error ? cause.message : copy.label('repairBindingFailed'))
        },
        [copy]
    )

    useEffect(() => {
        if (!pendingProject) return
        if (runtimeProjectId === pendingProject || (runtimeProjectId && runtimeProjectId !== pendingProject)) {
            pendingProjectId.current = ''
            setPendingProject('')
        }
    }, [pendingProject, runtimeProjectId])

    const selectTarget = useCallback(
        (value: string) => {
            const option = options.find((candidate) => candidate.value === value)
            if (!option) return
            const status = targetBindingStatus(option.target)
            if (status === 'unbound') {
                openBindingDialog(option.target)
                return
            }
            if (status === 'repair_required') {
                setActionError(copy.label('bindingNeedsRepairContact'))
                return
            }
            const nextProjectId = targetProjectId(option.target)
            if (nextProjectId) {
                if (nextProjectId === runtimeProjectId) {
                    onProjectChange(nextProjectId)
                    return
                }
                if (ensuringProjectId.current === nextProjectId) return
                if (pendingProjectId.current === nextProjectId) return
                ensuringProjectId.current = nextProjectId
                void ensureAndSwitchProject(option.target, nextProjectId)
                    .catch(reportEnsureError)
                    .finally(() => {
                        if (ensuringProjectId.current === nextProjectId) ensuringProjectId.current = ''
                    })
            }
        },
        [copy, ensureAndSwitchProject, onProjectChange, openBindingDialog, options, reportEnsureError, runtimeProjectId]
    )

    const createManagementProject = async () => {
        const workspaceId = targetText(pendingTarget, 'workspaceId')
        const trimmedName = name.trim()
        if (!workspaceId || !trimmedName) return
        setSaving(true)
        setActionError('')
        try {
            const response = actionResponse.parse(
                await request('executeAction', {
                    actionKey: 'create-management-project',
                    input: {
                        workspaceId,
                        name: trimmedName,
                        ...(description.trim() ? { description: description.trim() } : {})
                    }
                })
            )
            if (!response.success) {
                const message = response.message
                throw new Error(typeof message === 'string' ? message : copy.label('createManagementProjectFailed'))
            }
            await onRefresh()
            const project = responseProjectId(response.data)
            if (project) {
                onProjectChange(project)
                await switchChatkitProject(project)
            }
            setDialogOpen(false)
            setPendingTarget(null)
        } catch (cause) {
            setActionError(cause instanceof Error ? cause.message : copy.label('createManagementProjectFailed'))
        } finally {
            setSaving(false)
        }
    }

    return (
        <>
            <div className="flex min-w-[16rem] flex-1 items-center gap-2 sm:max-w-md">
                <span className="shrink-0 text-xs text-muted-foreground">{copy.workspace}</span>
                <Select
                    value={projectId || undefined}
                    onValueChange={selectTarget}
                    disabled={!connected || targetsLoading || !targets.length}
                >
                    <SelectTrigger className="h-9 flex-1">
                        <SelectValue placeholder={targetsLoading ? `${copy.loading}…` : `${copy.workspace}`} />
                    </SelectTrigger>
                    <SelectContent>
                        {options.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                                {option.label}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            {(targetError || actionError) && (
                <p role="alert" className="text-sm text-destructive">
                    {targetError || actionError}
                </p>
            )}
            <Dialog open={dialogOpen} onOpenChange={(open) => !saving && setDialogOpen(open)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{copy.createProject}</DialogTitle>
                        <DialogDescription>
                            {copy.workspaceUnboundDescription(
                                targetText(pendingTarget, 'workspaceName') || targetText(pendingTarget, 'name')
                            )}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 py-2">
                        <div className="space-y-2">
                            <Label htmlFor="workspace-management-project-name">{copy.projectName}</Label>
                            <Input
                                id="workspace-management-project-name"
                                value={name}
                                onChange={(event) => setName(event.target.value)}
                                disabled={saving}
                                autoFocus
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="workspace-management-project-description">{copy.descriptionOptional}</Label>
                            <Textarea
                                id="workspace-management-project-description"
                                value={description}
                                onChange={(event) => setDescription(event.target.value)}
                                disabled={saving}
                                rows={3}
                            />
                        </div>
                        {actionError && (
                            <p role="alert" className="text-sm text-destructive">
                                {actionError}
                            </p>
                        )}
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
                            {copy.cancel}
                        </Button>
                        <Button onClick={() => void createManagementProject()} disabled={saving || !name.trim()}>
                            {saving ? copy.creating : copy.createAndBind}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}
