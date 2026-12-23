import { ConversationDTO } from './conversation.dto'
import { publicRunControl, PublicRunControl } from '../../chat-conversation/control-view/public-run-control'
import type { ThreadControlView } from '@xpert-ai/contracts'
import { RUN_OWNER_KEY } from '../../chat-conversation/thread-run-owner'
import { DISPLAY_PAUSE_KEY } from '../../chat-conversation/thread-display-pause'
import { ChatThreadPurpose, IUser, TChatConversationStatus, TSensitiveOperation } from '@xpert-ai/contracts'
import { pick } from '@xpert-ai/server-common'
import { UserPublicDTO } from '@xpert-ai/server-core'
import { Exclude, Expose, Transform } from 'class-transformer'
import { ChatConversation, ChatConversationThread } from '../../core/entities/internal'

@Exclude()
export class ThreadDTO {
    id: string

    @Expose({
        name: 'thread_id'
    })
    threadId: string

    @Expose()
    status: TChatConversationStatus

    @Expose({
        name: 'updated_at'
    })
    updatedAt?: Date

    @Expose({
        name: 'created_at'
    })
    createdAt?: Date

    @Transform(({ value }) => (value ? new UserPublicDTO(value) : null))
    @Expose({
        name: 'created_by'
    })
    createdBy?: IUser

    @Transform(({ value }) => (value ? new UserPublicDTO(value) : null))
    @Expose({
        name: 'updated_by'
    })
    updatedBy?: IUser

    @Expose()
    metadata: Record<string, unknown>

    @Expose()
    values: Record<string, unknown>

    @Expose()
    runControl?: PublicRunControl | null

    @Expose()
    controlView?: ThreadControlView

    /** Authorized metadata shared by ChatKit history consumers; no messages or checkpoints. */
    @Expose()
    conversation?: ConversationDTO

    @Expose()
    operation?: TSensitiveOperation | null

    constructor(
        conversation: ChatConversation,
        values?: Record<string, unknown>,
        thread?: ChatConversationThread,
        _includeDisplaySnapshot = true
    ) {
        Object.assign(this, conversation)
        if (thread) {
            this.operation = thread.operation ?? null
            this.runControl = publicRunControl(thread.runControl, thread)
            this.threadId = thread.threadId
            this.status = thread.status
            this.createdAt = thread.createdAt
            this.updatedAt = thread.updatedAt
            this.createdBy = thread.createdBy
            this.updatedBy = thread.updatedBy
        }

        const {
            [DISPLAY_PAUSE_KEY]: _snapshot,
            [RUN_OWNER_KEY]: _owner,
            editAdmission: _admission,
            ...publicMetadata
        } = thread?.metadata ?? {}
        this.metadata = {
            ...pick(conversation, 'id', 'title', 'fromEndUserId'),
            conversation_id: conversation.id,
            assistant_id: conversation.xpertId,
            ...publicMetadata,
            ...(thread?.metadata?.purpose === ChatThreadPurpose.SideChat ? { title: thread.metadata.title ?? '' } : {}),
            ...(thread?.parentThreadId ? { parent_thread_id: thread.parentThreadId } : {}),
            ...(thread?.forkedFromMessageId ? { forked_from_message_id: thread.forkedFromMessageId } : {})
        }
        this.values = values
    }
}
