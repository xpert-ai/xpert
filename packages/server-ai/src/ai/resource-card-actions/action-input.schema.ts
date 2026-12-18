import { z } from 'zod/v3'
import Ajv from 'ajv'
import {
    resourceCardActionId,
    type ResourceCardActionOperation,
    type ResourceCardActionRequest
} from '@xpert-ai/contracts'
import type { IResourceCardActionHandler } from '@xpert-ai/plugin-sdk'
import type { ActionSource } from './source.service'
import { digest } from './action-result'

const empty = z.object({}).strict()
const review = empty.extend({ recipientId: z.string().uuid() })
const confirmation = review.extend({ ticket: z.string().min(1).max(512), confirmed: z.literal(true) })
const standard: ResourceCardActionOperation[] = ['refresh', 'quote', 'review', 'confirm']

export function actionInput(
    request: ResourceCardActionRequest,
    source: ActionSource,
    handler: IResourceCardActionHandler
) {
    const operation = standard.find((op) => request.actionId === resourceCardActionId(source.plugin, op))
    if ((operation === 'confirm') !== (source.live.confirmation === 'human')) return null
    const parsed =
        operation === 'confirm'
            ? confirmation.safeParse(request.input)
            : operation === 'review'
              ? review.safeParse(request.input)
              : operation || !handler.inputSchema
                ? empty.safeParse(request.input)
                : { success: true, data: request.input }
    if (!parsed.success) return null
    const recipientId = operation === 'review' || operation === 'confirm' ? request.input.recipientId : undefined
    const ticket = operation === 'confirm' ? request.input.ticket : undefined
    const { ticket: _ticket, ...input } = request.input
    // Compile only the trusted handler schema. Message authors cannot supply a validator or relax its constraints.
    for (const declaration of [source.offer, source.live]) {
        if (declaration.inputSchema && digest(declaration.inputSchema) !== digest(handler.inputSchema)) return null
    }
    if (handler.inputSchema) {
        try {
            const validate = new Ajv({ ownProperties: true }).compile(handler.inputSchema)
            if ('$async' in validate || !validate(input)) return null
        } catch {
            // A broken provider schema cannot authorize a call or expose its compiler diagnostics.
            return null
        }
    }
    return {
        operation,
        recipientId: typeof recipientId === 'string' ? recipientId : undefined,
        ticket: typeof ticket === 'string' ? ticket : undefined,
        input
    }
}
