import type { PipelineTemplateProjects } from '@xpert-ai/contracts'
import type { ProjectAccessActor } from '@xpert-ai/plugin-sdk'
export type { PipelineTemplateProjects }

/** Reads template usage and copy destinations within the actor's current project membership. */
export class PipelineTemplateProjectsQuery {
    constructor(readonly actor: ProjectAccessActor) {}
}
