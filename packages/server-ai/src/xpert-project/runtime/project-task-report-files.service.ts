// Materialize pinned evidence outside Project transactions and before Runtime admission.
// Replays verify an existing file; they never overwrite changed evidence or launch on missing evidence.
import { Inject, Injectable } from '@nestjs/common'
import { DataSource } from 'typeorm'
import type { AgentInvocationScope } from '@xpert-ai/plugin-sdk'
import { AgentInvocationEntity } from '../../agent-invocation/invocation.entity'
import { invocationCanRelease } from '../../agent-invocation/invocation-control-evidence'
import { VOLUME_CLIENT, VolumeClient, VolumeHandle } from '../../shared/volume/volume'
import { XpertProject } from '../entities/project.entity'
import { projectTaskRuntimeError } from './project-task-runtime.errors'
import {
    ProjectTaskReportFile,
    projectTaskImplementationResult,
    projectTaskReportFile,
    projectTaskReportPath
} from './project-task-report-file'

@Injectable()
export class ProjectTaskReportFilesService {
    constructor(
        private readonly database: DataSource,
        @Inject(VOLUME_CLIENT) private readonly volumes: VolumeClient
    ) {}

    async prepare(scope: AgentInvocationScope, files: ProjectTaskReportFile[]): Promise<void> {
        if (!files.length) return
        const project = await this.database.getRepository(XpertProject).findOneBy({
            id: scope.projectId,
            tenantId: scope.tenantId,
            organizationId: scope.organizationId
        })
        if (!project || project.status === 'archived') throw projectTaskRuntimeError('Scope')
        const volume = this.volumes.resolve({
            catalog: 'projects',
            tenantId: project.tenantId,
            userId: project.ownerId,
            projectId: project.id
        })
        for (const file of files) {
            const path = projectTaskReportPath(file)
            const row = await this.database.getRepository(AgentInvocationEntity).findOneBy({
                id: file.invocationId,
                tenantId: scope.tenantId,
                organizationId: scope.organizationId,
                ownerId: scope.userId
            })
            const invocation = row?.invocation
            const task = invocation?.request.dispatch?.projectTask
            if (
                !invocation ||
                invocation.scope.projectId !== project.id ||
                task?.projectId !== project.id ||
                invocation.revision !== file.revision ||
                invocation.status !== 'succeeded' ||
                !invocationCanRelease(invocation) ||
                task.purpose.type !== (file.source === 'review_report' ? 'review' : 'implementation')
            )
                throw projectTaskRuntimeError('ReportFileChanged')
            const text =
                file.source === 'review_report'
                    ? invocation.result?.text
                    : projectTaskImplementationResult(invocation.result)
            if (text == null || !this.matches(file, text)) throw projectTaskRuntimeError('ReportFileChanged')
            await volume.writeFile(path, text, { createOnly: true, encoding: 'utf8' })
            const snapshot = await VolumeHandle.openFileSnapshot(volume.serverRoot, path, { followSymlink: false })
            try {
                if (
                    snapshot.volumeRelativePath !== path ||
                    snapshot.fileStat.nlink !== 1 ||
                    snapshot.fileStat.size !== file.bytes ||
                    !this.matches(file, await snapshot.fileHandle.readFile('utf8'))
                )
                    throw projectTaskRuntimeError('ReportFileChanged')
            } finally {
                await snapshot.fileHandle.close()
            }
        }
    }

    private matches(file: ProjectTaskReportFile, text: string): boolean {
        const actual = projectTaskReportFile(file.source, file.invocationId, file.revision, text)
        return actual.sha256 === file.sha256 && actual.bytes === file.bytes
    }
}
