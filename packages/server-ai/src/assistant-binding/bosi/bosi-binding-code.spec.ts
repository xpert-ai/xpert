import { AssistantCode, isUserManagedAssistant } from '@xpert-ai/contracts'
import { bosiBindingCodeTransformer } from './bosi-binding-code'

describe('Bosi identity compatibility', () => {
    it('maps both clients to the same persisted unique binding key', () => {
        expect(bosiBindingCodeTransformer.to(AssistantCode.BOSI)).toBe('clawxpert')
        expect(bosiBindingCodeTransformer.to(AssistantCode.CLAWXPERT)).toBe('clawxpert')
        expect(bosiBindingCodeTransformer.from(AssistantCode.CLAWXPERT)).toBe(AssistantCode.BOSI)
        expect(isUserManagedAssistant(AssistantCode.CLAWXPERT)).toBe(true)
        expect(isUserManagedAssistant(AssistantCode.BOSI)).toBe(true)
    })
    it('preserves system binding identities', () => {
        expect(bosiBindingCodeTransformer.to(AssistantCode.XPERT_SHARED)).toBe(AssistantCode.XPERT_SHARED)
        expect(bosiBindingCodeTransformer.from(AssistantCode.CHAT_COMMON)).toBe(AssistantCode.CHAT_COMMON)
    })
})
