import { Injectable } from '@nestjs/common'
import { z } from 'zod/v3'
import {
    skillGitSourceSchema,
    skillPackagePathSchema,
    type SkillGitSource,
    type GitChangeRequest
} from '@xpert-ai/contracts'
import { SkillRepositoryService } from '../../skill-repository/skill-repository.service'
import { SkillSourceVersionControlService } from '../../skill-repository/version-control/skill-source-version-control.service'
import type { GitRepositoryConnection } from '@xpert-ai/plugin-sdk'
import { assembleSkillPackage, SkillSnapshotError, type SkillPackageBytes } from './package-snapshot'

/** Skill packaging owns paths/dependencies; Git transport owns exact objects and review provenance.
 * Governance callers must authorize their action before invoking these host-only operations. */
@Injectable()
export class SkillGitSourceService {
    constructor(
        private readonly repositories: SkillRepositoryService,
        private readonly git: SkillSourceVersionControlService
    ) {}

    async snapshot(input: SkillGitSource, ancestors: readonly string[] = []): Promise<SkillPackageBytes> {
        const source = skillGitSourceSchema.parse(input)
        const key = `${source.repositoryId}/${source.commit}/${source.skillPath}`
        if (ancestors.length >= 8 || ancestors.includes(key))
            throw new SkillSnapshotError('skill_dependency_cycle_or_depth')
        const revision = await this.git.readRevision(await this.connection(source.repositoryId), source.commit)
        return assembleSkillPackage(
            source,
            async (path) => {
                const file = await revision.readFile(`${source.skillPath}/${path}`)
                const blob = { content: Buffer.from(file.content), executable: file.executable }
                if (blob.content.subarray(0, 100).toString().startsWith('version https://git-lfs.github.com/spec/v1'))
                    throw new SkillSnapshotError('skill_lfs_not_supported', path)
                return blob
            },
            (dependency) =>
                this.snapshot(
                    {
                        repositoryId: dependency.repositoryId,
                        commit: dependency.commit,
                        skillPath: dependency.skillPath
                    },
                    [...ancestors, key]
                )
        )
    }

    async candidate(input: SkillGitSource, requestId: string, files: Array<{ path: string; content: string | null }>) {
        const source = skillGitSourceSchema.parse(input)
        z.string().uuid().parse(requestId)
        const candidate = await this.git.prepareCandidate(await this.connection(source.repositoryId), {
            baseCommit: source.commit,
            branch: `evolution/skills/${requestId}`,
            message: `Skill candidate ${requestId}`,
            title: `Skill improvement ${requestId}`,
            description: `Xpert skill change ${requestId}. Publishing and Project adoption require separate Evolution receipts.`,
            files: files.map((file) => ({
                path: `${source.skillPath}/${skillPackagePathSchema.parse(file.path)}`,
                content: file.content
            }))
        })
        return {
            source: { ...source, commit: candidate.commit },
            branch: candidate.branch,
            changeRequest: candidate.changeRequest
        }
    }

    async mergedSource(input: SkillGitSource, changeRequest: GitChangeRequest) {
        const source = skillGitSourceSchema.parse(input)
        const commit = await this.git.resolveMergedRevision(
            await this.connection(source.repositoryId),
            changeRequest,
            source.commit
        )
        return { source: { ...source, commit }, changeRequest }
    }

    async publishedSource(input: SkillGitSource) {
        const source = skillGitSourceSchema.parse(input)
        await this.git.assertReachable(await this.connection(source.repositoryId), source.commit)
        return source
    }

    private async connection(repositoryId: string): Promise<GitRepositoryConnection> {
        const repository = await this.repositories.findOneInOrganizationOrTenant(repositoryId)
        return {
            id: repositoryId,
            provider: repository.provider,
            options: repository.options,
            credentials: repository.credentials
        }
    }
}
