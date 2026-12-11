import { EnsureProjectPipelineTaskHandler } from './ensure-project-pipeline-task.handler'
import { CollectProjectPipelineTaskHandler } from './collect-project-pipeline-task.handler'
import { ControlProjectTaskExecutionHandler } from './control-project-task-execution.handler'
import { ConfigureProjectPipelineParticipantHandler } from './configure-project-pipeline-participant.handler'
import { EnsureProjectDeliveryHandler } from './ensure-project-delivery.handler'
import { AdoptManagedProjectSkillHandler } from './adopt-managed-project-skill.handler'
import { ResolveManagedProjectSkillsHandler } from './resolve-managed-project-skills.handler'
import { ReadManagedExecutionSkillsHandler } from './read-managed-execution-skills.handler'
import { ListProjectSkillsHandler, InstallProjectSkillHandler } from './project-skills.handler'
import { PrepareProjectSkillContextHandler } from './prepare-project-skill-context.handler'
import { ReadProjectTaskAcceptanceHandler } from './read-project-task-acceptance.handler'
import { ReadProjectTaskCandidateHandler } from './read-project-task-candidate.handler'
import { ResolveProjectTaskDurationHandler } from './resolve-project-task-duration.handler'
import { ResolveProjectTaskExecutionHandler } from './resolve-project-task-execution.handler'
import { ExportProjectHandler } from './export.handler'
import { EnsureXpertProjectHandler } from './ensure-project.handler'
import { EnsureXpertProjectMemberHandler } from './ensure-project-member.handler'

import { StartConversationPipelineHandler } from './start-conversation-pipeline.handler'

export const CommandHandlers = [
    StartConversationPipelineHandler,
    EnsureProjectPipelineTaskHandler,
    CollectProjectPipelineTaskHandler,
    ControlProjectTaskExecutionHandler,
    ConfigureProjectPipelineParticipantHandler,
    EnsureProjectDeliveryHandler,

    AdoptManagedProjectSkillHandler,
    ResolveManagedProjectSkillsHandler,
    ReadManagedExecutionSkillsHandler,

    ListProjectSkillsHandler,
    InstallProjectSkillHandler,
    PrepareProjectSkillContextHandler,
    ReadProjectTaskAcceptanceHandler,
    ReadProjectTaskCandidateHandler,
    ResolveProjectTaskDurationHandler,
    ResolveProjectTaskExecutionHandler,
    ExportProjectHandler,
    EnsureXpertProjectHandler,
    EnsureXpertProjectMemberHandler
]
