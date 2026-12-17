import { notificationThreadIdSchema } from '@xpert-ai/contracts'
import { z } from 'zod/v3'

export const AGENT_OUTBOX = 'agent-outbox'
export const AGENT_OUTBOX_SOURCE = 'platform.agent-outbox'
export const agentReminder = {
    key: 'assistant.notification',
    label: { en_US: 'Assistant reminders', zh_Hans: '助手主动提醒' }
}

// A single result opens its conversation immediately in both clients. Keep the complete
// reminder (including the sender) within the existing 240-character output title.
const line = (max: number) =>
    z
        .string()
        .trim()
        .min(1)
        .max(max)
        .regex(/^[^\p{Cc}\u2028\u2029]+$/u)
export const sendNotificationInput = z
    .object({
        title: line(60).describe('A concise subject, up to 60 characters.'),
        message: line(140).describe(
            'One line with the actionable update, up to 140 characters. Omit sensitive details.'
        )
    })
    .strict()

// Activity metadata is for the tool timeline only. Never include it in a reminder or its idempotency check.
export const sendNotificationToolInput = sendNotificationInput.extend({
    changeSummary: line(200).optional().describe("Brief operation summary in the user's language.")
})

const uuid = z.string().uuid()
export const assistantSourceSchema = z
    .object({
        assistantId: uuid,
        conversationId: uuid,
        threadId: notificationThreadIdSchema,
        projectId: uuid.nullable()
    })
    .strict()
export const assistantOutputSchema = sendNotificationInput.merge(assistantSourceSchema)
export type AssistantOutput = Required<z.output<typeof assistantOutputSchema>>
