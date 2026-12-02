import { Injectable } from '@nestjs/common'
import { ISkillRepository, ISkillRepositoryIndex, TSkillSourceMeta, gitRepositoryPathSchema } from '@xpert-ai/contracts'
import { ISkillSourceProvider, SkillSourceProviderStrategy, type GitRepositoryConnection } from '@xpert-ai/plugin-sdk'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod/v3'
import { GiteaGitClient } from '../../../shared/git/gitea-git.client'
import { GitProviderError } from '../../../shared/git/git-provider.error'

const metadataSchema = z.object({
    name: z.string().optional(),
    description: z.string().optional(),
    license: z.string().optional(),
    version: z.string().optional()
})

@Injectable()
@SkillSourceProviderStrategy('gitea')
export class GiteaSkillSourceProvider implements ISkillSourceProvider {
    readonly type = 'git'
    readonly meta: TSkillSourceMeta = {
        name: 'gitea',
        label: { en_US: 'Gitea', zh_Hans: 'Gitea' },
        configSchema: {
            type: 'object',
            required: ['url'],
            properties: {
                url: {
                    type: 'string',
                    title: { en_US: 'Repository URL', zh_Hans: '仓库地址' },
                    description: {
                        en_US: 'HTTP(S) repository URL, including any server subpath. Example: http://localhost:3300/team/skills',
                        zh_Hans: 'HTTP(S) 仓库地址，支持自建服务子路径，例如 http://localhost:3300/team/skills。'
                    }
                },
                branch: {
                    type: 'string',
                    title: { en_US: 'Branch', zh_Hans: '分支' },
                    description: {
                        en_US: 'Omit to use the repository default branch.',
                        zh_Hans: '留空使用仓库默认分支。'
                    }
                },
                path: {
                    type: 'string',
                    title: { en_US: 'Skills Path', zh_Hans: '技能路径' },
                    description: {
                        en_US: 'Repository-relative directory; omit for root.',
                        zh_Hans: '仓库内的相对目录，留空使用根目录。'
                    }
                }
            }
        },
        credentialSchema: {
            type: 'object',
            properties: {
                token: {
                    type: 'string',
                    title: { en_US: 'Personal Access Token', zh_Hans: '个人访问令牌' },
                    'x-ui': { component: 'password' }
                }
            },
            required: []
        }
    }

    constructor(readonly versionControl: GiteaGitClient) {}

    canHandle(sourceType: string) {
        return sourceType === 'gitea'
    }

    /** Index skills from a single resolved commit, without downloading or executing an archive. */
    async listSkills(repository: ISkillRepository): Promise<ISkillRepositoryIndex[]> {
        const { api, commit, entries } = await this.versionControl.inspect(this.connection(repository))
        const prefix = api.path ? `${api.path}/` : ''
        const skills: ISkillRepositoryIndex[] = []
        for (const entry of entries) {
            if (!entry.path.startsWith(prefix) || basename(entry.path) !== 'SKILL.md') continue
            const content = (await api.blob(entry)).content.toString('utf8')
            const front = /^---\s*\n([\s\S]*?)\n---(?:\s|$)/.exec(content)
            let metadata: z.output<typeof metadataSchema> = {}
            if (front) {
                try {
                    const result = metadataSchema.safeParse(parseYaml(front[1], { maxAliasCount: 0 }))
                    if (result.success) metadata = result.data
                } catch {
                    /* A missing or malformed optional front matter does not hide the skill. */
                }
            }
            const path = entry.path.slice(prefix.length).replace(/(?:^|\/)SKILL\.md$/, '')
            skills.push({
                repositoryId: repository.id,
                skillPath: path,
                skillId: `${api.repository}/${[api.path, path].filter(Boolean).join('/')}`,
                name: metadata.name || basename(path || api.repository),
                description: metadata.description,
                license: metadata.license,
                version: metadata.version,
                link: `${api.url}/src/commit/${commit}/${entry.path.split('/').map(encodeURIComponent).join('/')}`,
                publisher: { handle: api.repository.split('/')[0], displayName: api.repository.split('/')[0] }
            })
        }
        return skills
    }

    /** Install only ordinary blobs into a fresh directory; never follow repository symlinks. */
    async installSkillPackage(index: ISkillRepositoryIndex, installDir: string): Promise<string> {
        if (
            !index.repository ||
            index.repository.id !== index.repositoryId ||
            (index.skillPath !== '' && !gitRepositoryPathSchema.safeParse(index.skillPath).success)
        )
            throw new GitProviderError('git_repository_invalid')
        const { api, entries } = await this.versionControl.inspect(this.connection(index.repository))
        const root = [api.path, index.skillPath].filter(Boolean).join('/')
        const prefix = root ? `${root}/` : ''
        const files = entries.filter((entry) => entry.path.startsWith(prefix) && entry.type !== 'tree')
        if (!files.some((entry) => entry.path === `${prefix}SKILL.md`))
            throw new GitProviderError('git_regular_blob_required')
        if (files.length > 1000 || files.reduce((sum, file) => sum + (file.size ?? 0), 0) > 64 * 1024 * 1024)
            throw new GitProviderError('git_file_limit')
        await mkdir(installDir, { recursive: true })
        const installRoot = await realpath(installDir)
        const destination = await mkdtemp(join(installRoot, 'gitea-skill-'))
        try {
            let total = 0
            for (const entry of files) {
                const { content, executable } = await api.blob(entry)
                total += content.length
                if (total > 64 * 1024 * 1024) throw new GitProviderError('git_file_limit')
                const target = join(destination, entry.path.slice(prefix.length))
                await mkdir(dirname(target), { recursive: true })
                await writeFile(target, content, { flag: 'wx', mode: executable ? 0o755 : 0o644 })
            }
            return relative(installRoot, destination)
        } catch (error) {
            await rm(destination, { recursive: true, force: true })
            throw error
        }
    }

    async uninstallSkillPackage(path: string) {
        if (path) await rm(path, { recursive: true, force: true })
    }

    private connection(repository: ISkillRepository): GitRepositoryConnection {
        if (!repository.id) throw new GitProviderError('git_repository_invalid')
        return {
            id: repository.id,
            provider: repository.provider,
            options: repository.options,
            credentials: repository.credentials
        }
    }
}
