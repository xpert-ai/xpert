import { ICopilot, ICopilotProvider } from '@xpert-ai/contracts'

/** List responses never contain credential material; credential editing has its own endpoint. */
export function publicConnectionProvider<T extends ICopilotProvider>(provider: T): T {
    return {
        ...provider,
        credentials: undefined,
        models: undefined,
        copilot: undefined
    }
}

export function publicConnection<T extends ICopilot>(connection: T): T {
    return {
        ...connection,
        modelProvider: connection.modelProvider
            ? publicConnectionProvider(connection.modelProvider)
            : connection.modelProvider
    }
}
