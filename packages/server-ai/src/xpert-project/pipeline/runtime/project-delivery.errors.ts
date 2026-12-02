import { ConflictException } from '@nestjs/common'
import { t } from 'i18next'
const messages = {
    project_delivery_work_inactive:
        'The Assistant delivery task is no longer active or does not match this invocation.',
    project_delivery_binding_required: 'Configure a compatible delivery pipeline in this Project first.',
    project_delivery_binding_ambiguous: 'Multiple delivery configurations match; select a binding explicitly.',
    project_delivery_reconciliation_conflict: 'The delivery advanced concurrently. Refresh and retry.'
} as const
export function projectDeliveryError(code: keyof typeof messages) {
    return new ConflictException({ code, message: t(`server-ai:Error.${code}`, { defaultValue: messages[code] }) })
}
