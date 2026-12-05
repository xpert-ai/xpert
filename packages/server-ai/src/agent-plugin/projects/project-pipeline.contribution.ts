import { Injectable } from '@nestjs/common'
import { ProjectPipelineContributor, type ProjectPipelineContribution } from '@xpert-ai/plugin-sdk'
import { agentProjectDescriptors } from './project-app-descriptors'

@Injectable()
@ProjectPipelineContributor('platform.agent-project')
export class AgentProjectPipelineContribution implements ProjectPipelineContribution {
    readonly key = 'platform.agent-project'
    readonly configurations = []
    readonly descriptors = agentProjectDescriptors
}
