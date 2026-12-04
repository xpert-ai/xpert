import { ReadConversationTreeHandler } from './conversation-tree.handler'
import { FindChatConversationHandler } from './conversation-find.handler'
import { ReadProjectConversationsHandler } from './project-conversations.handler'
import { GetChatConversationHandler } from './conversation-get.handler'
import { StatisticsDailyConvHandler } from './statistics-daily-conv.handler'
import { StatisticsDailyEndUsersHandler } from './statistics-daily-end-users.handler'
import { StatisticsAverageSessionInteractionsHandler } from './statistics-average-session-interactions.handler'
import { StatisticsDailyMessagesHandler } from './statistics-daily-messages.handler'
import { ChatConversationLogsHandler } from './conversation-logs.handler'
import { StatisticsTokensPerSecondHandler } from './statistics-tokens-per-second.handler'
import { StatisticsTokenCostQueryHandler } from './statistics-token-cost.handler'
import { StatisticsUserSatisfactionRateHandler } from './statistics-user-satisfaction-rate.handler'
import { StatisticsModelsHandler } from './statistics-models.handler'
import { AssertChatConversationAccessHandler } from './conversation-assert-access.handler'

export const QueryHandlers = [
    ReadConversationTreeHandler,
    ReadProjectConversationsHandler,
    AssertChatConversationAccessHandler,
    GetChatConversationHandler,
    FindChatConversationHandler,
    StatisticsDailyConvHandler,
    StatisticsDailyEndUsersHandler,
    StatisticsAverageSessionInteractionsHandler,
    StatisticsDailyMessagesHandler,
    StatisticsTokensPerSecondHandler,
    StatisticsTokenCostQueryHandler,
    StatisticsUserSatisfactionRateHandler,
    StatisticsModelsHandler,
    ChatConversationLogsHandler
]
