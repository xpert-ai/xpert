import { AdoptSkillVersionHandler } from './adopt-skill-version.handler'
import { FreezeSkillEvaluationSuiteHandler } from './freeze-skill-evaluation-suite.handler'
import { SubmitSkillChangeHandler } from './submit-skill-change.handler'
import { StartSkillDeliveryHandler } from './start-skill-delivery.handler'

export const CommandHandlers = [
    FreezeSkillEvaluationSuiteHandler,
    SubmitSkillChangeHandler,
    AdoptSkillVersionHandler,
    StartSkillDeliveryHandler
]
