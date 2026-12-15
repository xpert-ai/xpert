import { QueryHandlers as WorkerHandlers } from '../../dynamic-subagents/queries/handlers/index'
import { CompleteToolCallsHandler } from './complete-tool-calls.handler'
import { XpertAgentVariableSchemaHandler } from './get-variable-schema.handler'
import { XpertAgentVariablesHandler } from './get-variables.handler'
import { ListWorkspaceSkillsHandler } from './list-workspace-skills.handler'

export const QueryHandlers = [
    ...WorkerHandlers,
    CompleteToolCallsHandler,
    XpertAgentVariablesHandler,
    XpertAgentVariableSchemaHandler,
    ListWorkspaceSkillsHandler
]
