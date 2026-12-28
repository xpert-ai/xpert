import type { IChatConversation, IXpert, ProjectSelection, TXpertChatSendRequest } from '@xpert-ai/contracts'
import { BadRequestException } from '@nestjs/common'
import { t } from 'i18next'
import z from 'zod'

export const projectSelectionSchema = z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('none') }).strict(),
    z.object({ mode: z.literal('auto-new') }).strict(),
    z.object({ mode: z.literal('existing'), projectId: z.string().trim().min(1) }).strict()
])

/** Explicit intent wins over incidental Workbench context; saved conversations cannot move. */
export function resolveSendProjectSelection(
    request: TXpertChatSendRequest,
    conversation: IChatConversation,
    xpert: IXpert
): { projectId?: string; selection?: ProjectSelection } {
    const savedSelection = conversation.options?.projectSelection
    const legacyProjectId = request.projectId?.trim() || undefined
    if (savedSelection?.mode === 'none' && request.projectSelection?.mode === 'existing') {
        throw new BadRequestException(
            t('server-ai:Error.ConversationProjectImmutable', {
                defaultValue: 'A conversation cannot be moved to another Project'
            })
        )
    }
    const selection = savedSelection?.mode === 'none' ? savedSelection : (request.projectSelection ?? savedSelection)

    // Project-required Assistants use the current ChatKit contract. A send must
    // carry an explicit selection or a legacy request projectId during migration.
    if (
        xpert.options?.workspaceScope?.mode === 'project-required' &&
        !request.projectSelection &&
        !savedSelection &&
        !legacyProjectId
    ) {
        throw new BadRequestException(
            t('server-ai:Error.ProjectSelectionRequired', {
                defaultValue: 'This Assistant requires an explicit projectSelection.'
            })
        )
    }
    if (
        conversation.options?.projectCreation?.status === 'awaiting_confirmation' &&
        request.projectSelection?.mode !== 'auto-new'
    ) {
        throw new BadRequestException(
            t('server-ai:Error.ProjectSelectionRequired', {
                defaultValue: 'A pending Project setup requires projectSelection.mode="auto-new".'
            })
        )
    }
    if (conversation.projectId) {
        if (
            selection?.mode === 'none' ||
            (selection?.mode === 'existing' && selection.projectId !== conversation.projectId) ||
            (request.projectId !== undefined && legacyProjectId !== conversation.projectId)
        ) {
            throw new BadRequestException(
                t('server-ai:Error.ConversationProjectImmutable', {
                    defaultValue: 'A conversation cannot be moved to another Project'
                })
            )
        }
        return { projectId: conversation.projectId, selection: { mode: 'existing', projectId: conversation.projectId } }
    }
    if (selection?.mode === 'none') return { selection }
    if (selection?.mode === 'auto-new') {
        const onMissing = xpert.options?.workspaceScope?.onMissing
        if (onMissing !== 'create' && onMissing !== 'confirm') {
            throw new BadRequestException(
                t('server-ai:Error.ProjectAutoCreateUnavailable', {
                    defaultValue: 'This Assistant does not support automatic Project creation'
                })
            )
        }
        return { selection }
    }
    if (selection?.mode === 'existing') return { projectId: selection.projectId, selection }
    if (request.projectId !== undefined && !selection) {
        if (!legacyProjectId) {
            throw new BadRequestException(
                t('server-ai:Error.ProjectSelectionInvalid', {
                    defaultValue: 'Provide a valid projectSelection or legacy projectId.'
                })
            )
        }
        return {
            projectId: legacyProjectId,
            selection: { mode: 'existing', projectId: legacyProjectId }
        }
    }
    return { selection }
}

/** Remove stale host scope before forwarding explicit user intent into Agent tools. */
export function clearContextProject(context?: Record<string, unknown>) {
    if (!context) return context
    const { projectId: _projectId, ...rest } = context
    const env = rest.env
    if (env && typeof env === 'object' && !Array.isArray(env) && 'projectId' in env) {
        const { projectId: _envProjectId, ...otherEnv } = env
        return { ...rest, env: otherEnv }
    }
    return rest
}
