import { Injectable } from '@nestjs/common'
import { isDeepStrictEqual } from 'node:util'
import {
    AGENT_PROJECT_ADAPTERS,
    type ProjectPipelineJsonValue,
    type ProjectPipelineSubjectVersion
} from '@xpert-ai/contracts'
import { ProjectPipelineRuntimeAdapterProvider as Adapter, type ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { pipelineDigest } from '../../xpert-project/pipeline/persistence/pipeline-identity'

/** Input identity does not depend on the contents of referenced files. */
@Injectable()
@Adapter('subject', AGENT_PROJECT_ADAPTERS.subject)
export class AgentProjectSubject {
    readonly kind = 'subject' as const
    readonly ref = AGENT_PROJECT_ADAPTERS.subject
    constructor(private readonly access: ProjectAccessRuntimeService) {}

    async resolve(c: ProjectPipelineContext, input: ProjectPipelineJsonValue): Promise<ProjectPipelineSubjectVersion> {
        await this.access.assertEdit(c)
        return this.version(c, pipelineDigest(input))
    }

    async checkCurrent(c: ProjectPipelineContext, version: ProjectPipelineSubjectVersion) {
        await this.access.assertEdit(c)
        return isDeepStrictEqual(this.version(c, version.objectKey), version)
    }

    private version(c: ProjectPipelineContext, objectKey: string): ProjectPipelineSubjectVersion {
        return {
            resolverRef: this.ref,
            objectKey,
            version: '1',
            digest: pipelineDigest({
                tenantId: c.actor.tenantId,
                organizationId: c.actor.organizationId ?? null,
                projectId: c.projectId,
                objectKey
            })
        }
    }
}
