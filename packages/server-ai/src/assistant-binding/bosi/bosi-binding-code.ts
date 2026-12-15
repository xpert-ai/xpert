// Keep one persisted identity during rolling upgrades. Old and new clients resolve
// the same unique binding, preferences and bootstrap checkpoint without recreating it.
import { AssistantCode } from '@xpert-ai/contracts'

export const bosiBindingCodeTransformer = {
    to(code: AssistantCode): AssistantCode {
        return code === AssistantCode.BOSI ? AssistantCode.CLAWXPERT : code
    },
    from(code: AssistantCode): AssistantCode {
        return code === AssistantCode.CLAWXPERT ? AssistantCode.BOSI : code
    }
}
