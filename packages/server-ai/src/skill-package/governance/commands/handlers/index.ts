import { AdoptSkillVersionHandler } from './adopt-skill-version.handler'
import { FreezeSkillEvaluationSuiteHandler } from './freeze-skill-evaluation-suite.handler'
import { SubmitSkillChangeHandler } from './submit-skill-change.handler'

export const CommandHandlers = [FreezeSkillEvaluationSuiteHandler, SubmitSkillChangeHandler, AdoptSkillVersionHandler]
