import { CopilotModelGetChatModelHandler } from './get-chat-model.handler'
import { GetCopilotModelContextSizeHandler } from './get-context-size.handler'
import { CopilotModelGetEmbeddingsHandler } from './get-embeddings.handler'
import { CopilotModelGetRerankHandler } from './get-rerank.handler'

export const QueryHandlers = [
    CopilotModelGetChatModelHandler,
    GetCopilotModelContextSizeHandler,
    CopilotModelGetEmbeddingsHandler,
    CopilotModelGetRerankHandler
]
