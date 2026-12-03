import { AgentMiddlewareTemplatePolicy } from '@xpert-ai/plugin-sdk'

export const skillsTemplatePolicy: AgentMiddlewareTemplatePolicy = {
    kind: 'dependencies',
    validateDependencies(dependencies) {
        if (!dependencies?.skills?.length) throw new Error('Declared skill dependencies required')
    }
}
