import { RequestContext } from '@xpert-ai/plugin-sdk'
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { posix, relative, resolve, sep } from 'node:path'
import fs from 'node:fs/promises'
import {
    AIPermissionsEnum,
    type ISkillPackage,
    type ISkillRepository,
    type ISkillRepositoryIndex,
    type TFileDirectory
} from '@xpert-ai/contracts'
import type { PaginationParams } from '@xpert-ai/server-core'
import { SkillRepositoryIndexService } from '../skill-repository/repository-index/skill-repository-index.service'
import { getWorkspaceSkillsRoot } from '../skill-repository/types'
import { SkillPackage } from './skill-package.entity'
import { SkillPackageService } from './skill-package.service'
import { WorkspaceManagementTargetResolver } from '../xpert-workspace/workspace-management-target-resolver.service'
import type {
    WorkspaceSkillInstallPreviewInput,
    WorkspaceSkillInstallInput,
    WorkspaceSkillInspectInput,
    WorkspaceSkillReadFileInput,
    WorkspaceSkillRefInput,
    WorkspaceSkillsCatalogInput
} from './workspace-skills-management.schemas'

const MAX_CATALOG_PAGE_SIZE = 50
const MAX_INSPECT_FILE_COUNT = 200
const MAX_AGENT_TEXT_FILE_BYTES = 128 * 1024
const ALLOWED_FILE_PREFIXES = ['scripts/', 'references/', 'assets/']

type ManagementStatus = 'ok' | 'not_found' | 'ambiguous' | 'rejected' | 'conflict' | 'unavailable'

type ManagementResult = {
    status: ManagementStatus
    summary: string
    [key: string]: unknown
}

function textValue(value: unknown): string | undefined {
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
    for (const key of ['en_US', 'zh_Hans', 'zh_CN']) {
        const candidate = Reflect.get(value, key)
        if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
    }
    return undefined
}

function normalizePackagePath(value?: string | null) {
    return value?.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '') || undefined
}

function canonicalize(value: unknown): unknown {
    if (value instanceof Date) return value.toISOString()
    if (Array.isArray(value)) return value.map(canonicalize)
    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.keys(value)
                .sort()
                .map((key) => [key, canonicalize(Reflect.get(value, key))])
        )
    }
    return value
}

function digest(value: unknown) {
    return createHash('sha256')
        .update(JSON.stringify(canonicalize(value)))
        .digest('hex')
}

function safeRepository(repository: ISkillRepository | null | undefined) {
    if (!repository) return undefined
    return {
        id: repository.id,
        name: repository.name,
        provider: repository.provider
    }
}

function packageMetadata(skill: Partial<ISkillPackage>) {
    const metadata = skill.metadata
    const skillIndex = skill.skillIndex
    const displayName = textValue(metadata?.displayName) ?? skillIndex?.name ?? textValue(skill.name)
    const name = textValue(metadata?.name) ?? textValue(skill.name) ?? skillIndex?.skillId ?? undefined
    return {
        name,
        displayName,
        description: textValue(metadata?.description) ?? skillIndex?.description ?? undefined,
        version: textValue(metadata?.version) ?? skillIndex?.version ?? undefined,
        license: textValue(metadata?.license) ?? skillIndex?.license ?? undefined,
        tags: Array.isArray(metadata?.tags)
            ? metadata.tags.filter((tag): tag is string => typeof tag === 'string').slice(0, 50)
            : (skillIndex?.tags ?? []).slice(0, 50),
        visibility: skill.visibility,
        source: skillIndex?.repository?.provider ?? 'workspace',
        repository: safeRepository(skillIndex?.repository),
        skillId: skillIndex?.skillId,
        skillPath: normalizePackagePath(skillIndex?.skillPath)
    }
}

function flattenFiles(files: TFileDirectory[] | null | undefined, parent = '') {
    const output: Array<{ path: string; size: number; updatedAt?: string }> = []
    for (const file of files ?? []) {
        const path = [parent, file.filePath].filter(Boolean).join('/').replace(/\\/g, '/')
        if (file.fileType === 'directory' || file.hasChildren) {
            output.push(...flattenFiles(file.children, path))
            continue
        }
        output.push({
            path,
            size: typeof file.size === 'number' ? file.size : 0,
            updatedAt: file.updatedAt instanceof Date ? file.updatedAt.toISOString() : undefined
        })
    }
    return output.sort((left, right) => left.path.localeCompare(right.path))
}

function safeFileTree(files: TFileDirectory[] | null | undefined): Array<Record<string, unknown>> {
    return (files ?? []).slice(0, MAX_INSPECT_FILE_COUNT).map((file) => ({
        path: file.filePath,
        type: file.fileType === 'directory' || file.hasChildren ? 'directory' : 'file',
        size: typeof file.size === 'number' ? file.size : 0,
        updatedAt: file.updatedAt instanceof Date ? file.updatedAt.toISOString() : undefined,
        children: file.children ? safeFileTree(file.children) : undefined
    }))
}

function refMatches(skill: ISkillPackage, ref: WorkspaceSkillRefInput) {
    const metadata = packageMetadata(skill)
    const values: Record<string, string | undefined> = {
        id: skill.id,
        skillIndexId: skill.skillIndexId,
        name: metadata.name,
        displayName: metadata.displayName,
        packagePath: normalizePackagePath(skill.packagePath)
    }
    return Object.entries(ref).every(([key, expected]) => {
        if (!expected) return true
        const actual = values[key]
        return key === 'packagePath' ? normalizePackagePath(expected) === actual : actual === expected
    })
}

function minimalSkill(skill: ISkillPackage) {
    const metadata = packageMetadata(skill)
    return {
        id: skill.id,
        skillIndexId: skill.skillIndexId ?? undefined,
        ...metadata,
        packagePath: normalizePackagePath(skill.packagePath)
    }
}

@Injectable()
export class WorkspaceSkillsManagementService {
    constructor(
        private readonly skillPackageService: SkillPackageService,
        private readonly skillIndexService: SkillRepositoryIndexService,
        private readonly targetResolver: WorkspaceManagementTargetResolver
    ) {}

    async catalog(projectId: string | undefined, input: WorkspaceSkillsCatalogInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        const workspaceId = target.target.workspaceId
        const context = this.requireRequestContext()
        const page = input.page ?? 1
        const pageSize = Math.min(input.pageSize ?? 20, MAX_CATALOG_PAGE_SIZE)
        const search = input.search?.trim().toLocaleLowerCase()
        const skip = (page - 1) * pageSize
        const options: PaginationParams<SkillPackage> = {
            skip: search ? 0 : skip,
            take: search ? 500 : pageSize,
            where: {},
            withDeleted: false,
            relations: ['skillIndex', 'skillIndex.repository'],
            order: { updatedAt: 'DESC' }
        }
        const result = await this.skillPackageService.getAllByWorkspace(workspaceId, options, false, context.user)
        const installedItems = await Promise.all(
            (result.items ?? []).map((item) => this.catalogSkill(workspaceId, item))
        )
        const filteredInstalledItems = installedItems.filter((item) => {
            if (!search) return true
            return [item.name, item.displayName, item.description, item.skillId, item.packagePath]
                .filter(Boolean)
                .some((value) => String(value).toLocaleLowerCase().includes(search))
        })
        const pagedInstalledItems = search
            ? filteredInstalledItems.slice(skip, skip + pageSize)
            : filteredInstalledItems

        const marketplace = await this.skillIndexService.findMarketplace(
            { skip, take: pageSize, order: { updatedAt: 'DESC' } },
            input.search
        )
        const installedKeys = new Set(
            (result.items ?? []).map((item) => {
                const skill = item as ISkillPackage
                return skill.skillIndexId ?? `${skill.skillIndex?.repositoryId}:${skill.skillIndex?.skillId}`
            })
        )
        const available = await Promise.all(
            marketplace.items.map(async (index) => {
                const item = this.marketplaceItem(index, installedKeys)
                if (!item.installed) item.installed = Boolean(await this.findInstalledForIndex(workspaceId, index))
                return item
            })
        )
        return {
            status: 'ok',
            summary: `Found ${filteredInstalledItems.length} installed workspace skills and ${available.length} catalog entries.`,
            page,
            pageSize,
            installed: {
                items: pagedInstalledItems,
                total: search ? filteredInstalledItems.length : (result.total ?? pagedInstalledItems.length)
            },
            available: { items: available, total: marketplace.total ?? available.length }
        }
    }

    async inspect(projectId: string | undefined, input: WorkspaceSkillInspectInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        const workspaceId = target.target.workspaceId
        const resolved = await this.resolveSkill(workspaceId, input.skillRef)
        if (resolved.status !== 'ok') return resolved
        const skill = resolved.skill
        const files = await this.skillPackageService.getSkillPackageFiles(workspaceId, skill.id, undefined, 8)
        const revision = await this.packageRevision(skill, files, workspaceId)
        if (input.expectedRevision && input.expectedRevision !== revision) {
            return this.revisionConflict(input.expectedRevision, revision)
        }
        return {
            status: 'ok',
            summary: `Inspected workspace skill ${skill.id}.`,
            skill: { ...minimalSkill(skill), revision },
            files: safeFileTree(files),
            fileCount: flattenFiles(files).length,
            revision
        }
    }

    async readFile(projectId: string | undefined, input: WorkspaceSkillReadFileInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        const workspaceId = target.target.workspaceId
        const path = this.validateAgentPath(input.path)
        if (!path)
            return {
                status: 'rejected',
                summary: 'Only SKILL.md, agents/openai.yaml, scripts/, references/, and assets/ files can be read.'
            }
        const resolved = await this.resolveSkill(workspaceId, input.skillRef)
        if (resolved.status !== 'ok') return resolved
        const files = await this.skillPackageService.getSkillPackageFiles(workspaceId, resolved.skill.id, undefined, 32)
        const flattened = flattenFiles(files)
        const file = flattened.find((item) => item.path === path)
        const revision = await this.packageRevision(resolved.skill, files, workspaceId)
        if (input.expectedRevision && input.expectedRevision !== revision) {
            return this.revisionConflict(input.expectedRevision, revision)
        }
        if (!file) return { status: 'not_found', summary: `Skill file '${path}' was not found.`, revision }
        if (file.size > MAX_AGENT_TEXT_FILE_BYTES) {
            return {
                status: 'rejected',
                summary: `Skill file '${path}' exceeds the 128 KiB agent read limit.`,
                revision
            }
        }
        if (!(await this.isRegularFileInsidePackage(workspaceId, resolved.skill, path))) {
            return {
                status: 'rejected',
                summary: `Skill file '${path}' is not a regular file inside the skill package.`,
                revision
            }
        }
        const content = await this.readBoundedTextFile(workspaceId, resolved.skill, path)
        if (!content)
            return {
                status: 'rejected',
                summary: `Skill file '${path}' is binary and cannot be returned to the agent.`,
                revision
            }
        return {
            status: 'ok',
            summary: `Read skill file '${path}'.`,
            skillId: resolved.skill.id,
            path,
            mimeType: content.mimeType,
            size: content.size,
            contents: content.contents,
            revision
        }
    }

    async installPreview(
        projectId: string | undefined,
        input: WorkspaceSkillInstallPreviewInput
    ): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        const workspaceId = target.target.workspaceId
        await this.loadWorkspaceSkills(workspaceId, 1)
        let index: ISkillRepositoryIndex
        try {
            index = await this.skillIndexService.findOneInOrganizationOrTenant(input.indexId, {
                relations: ['repository']
            })
        } catch (error) {
            if (error instanceof NotFoundException) {
                return { status: 'not_found', summary: `Skill catalog entry '${input.indexId}' was not found.` }
            }
            throw error
        }
        if (!index) return { status: 'not_found', summary: `Skill catalog entry '${input.indexId}' was not found.` }
        const previewRevision = this.marketplaceRevision(index)
        if (input.expectedRevision && input.expectedRevision !== previewRevision) {
            return this.revisionConflict(input.expectedRevision, previewRevision)
        }
        const installed = await this.findInstalledForIndex(workspaceId, index)
        return {
            status: 'ok',
            summary: installed
                ? 'Skill is already installed in this workspace.'
                : 'Skill installation is available for preview.',
            indexId: index.id,
            previewRevision,
            alreadyInstalled: Boolean(installed),
            source: index.repository?.provider,
            repository: safeRepository(index.repository),
            skill: this.marketplaceMetadata(index),
            expectedEffect: installed
                ? 'reuse_or_refresh_existing_package'
                : 'install_package_and_create_workspace_record'
        }
    }

    async install(projectId: string | undefined, input: WorkspaceSkillInstallInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireSkillWrite()

        const preview = await this.installPreview(projectId, {
            indexId: input.indexId,
            expectedRevision: input.expectedRevision
        })
        if (preview.status !== 'ok') return preview
        if (input.confirmed !== true) {
            return {
                status: 'rejected',
                summary: 'Skill installation requires explicit confirmation after reviewing the installation preview.',
                code: 'confirmation_required',
                indexId: input.indexId,
                previewRevision: preview.previewRevision
            }
        }

        try {
            const installed = await this.skillPackageService.installSkillPackage(
                target.target.workspaceId,
                input.indexId
            )
            const skill = installed as ISkillPackage
            const files = await this.skillPackageService.getSkillPackageFiles(
                target.target.workspaceId,
                skill.id,
                undefined,
                8
            )
            const revision = await this.packageRevision(skill, files, target.target.workspaceId)
            return {
                status: 'ok',
                summary: preview.alreadyInstalled
                    ? 'Skill installation was applied. The existing package was reused or refreshed.'
                    : 'Skill was installed in the workspace.',
                projectId: target.target.projectId,
                workspaceId: target.target.workspaceId,
                indexId: input.indexId,
                applied: true,
                outcome: 'applied',
                skill: { ...minimalSkill(skill), revision },
                revision,
                previewRevision: preview.previewRevision
            }
        } catch {
            // Installation can replace files before the database write completes. Do not replay it automatically.
            return {
                status: 'unavailable',
                summary:
                    'Skill installation did not return a completion result. Inspect the workspace skill before retrying.',
                code: 'install_unknown_outcome',
                outcome: 'unknown',
                verificationRequired: true,
                projectId: target.target.projectId,
                workspaceId: target.target.workspaceId,
                indexId: input.indexId,
                previewRevision: preview.previewRevision
            }
        }
    }

    private marketplaceMetadata(index: ISkillRepositoryIndex) {
        return {
            skillId: index.skillId,
            name: index.name,
            description: index.description,
            version: index.version,
            license: index.license,
            tags: index.tags ?? [],
            skillPath: normalizePackagePath(index.skillPath),
            publisher: index.publisher?.displayName ?? index.publisher?.name ?? index.publisher?.handle
        }
    }

    private marketplaceItem(index: ISkillRepositoryIndex, installedKeys: Set<string>) {
        const metadata = this.marketplaceMetadata(index)
        return {
            id: index.id,
            ...metadata,
            repository: safeRepository(index.repository),
            installed: installedKeys.has(index.id) || installedKeys.has(`${index.repositoryId}:${index.skillId}`),
            revision: this.marketplaceRevision(index)
        }
    }

    private marketplaceRevisionInput(index: ISkillRepositoryIndex) {
        return {
            id: index.id,
            repositoryId: index.repositoryId,
            skillId: index.skillId,
            skillPath: index.skillPath,
            version: index.version,
            updatedAt: index.updatedAt,
            metadata: this.marketplaceMetadata(index)
        }
    }

    private marketplaceRevision(index: ISkillRepositoryIndex) {
        return digest(this.marketplaceRevisionInput(index))
    }

    private async resolveSkill(
        workspaceId: string,
        ref: WorkspaceSkillRefInput
    ): Promise<ManagementResult & { skill?: ISkillPackage }> {
        const queryField = ref.id
            ? { id: ref.id }
            : ref.skillIndexId
              ? { skillIndexId: ref.skillIndexId }
              : ref.packagePath
                ? { packagePath: normalizePackagePath(ref.packagePath) }
                : ref.name
                  ? { name: ref.name }
                  : {}
        const skills = await this.loadWorkspaceSkills(
            workspaceId,
            Object.keys(queryField).length ? 50 : 500,
            queryField
        )
        const matched = skills.filter((skill) => refMatches(skill, ref))
        if (!matched.length)
            return { status: 'not_found', summary: 'No workspace skill package matched the provided skill reference.' }
        if (matched.length > 1) {
            return {
                status: 'ambiguous',
                summary: `Found ${matched.length} workspace skill packages matching the provided reference.`,
                candidates: matched.map(minimalSkill)
            }
        }
        return { status: 'ok', summary: 'Resolved one workspace skill package.', skill: matched[0] }
    }

    private async loadWorkspaceSkills(workspaceId: string, take = 50, where: Record<string, unknown> = {}) {
        const context = this.requireRequestContext()
        const options: PaginationParams<SkillPackage> = {
            skip: 0,
            take,
            where,
            withDeleted: false,
            relations: ['skillIndex', 'skillIndex.repository'],
            order: { updatedAt: 'DESC' }
        }
        const result = await this.skillPackageService.getAllByWorkspace(workspaceId, options, false, context.user)
        return (result.items ?? []) as ISkillPackage[]
    }

    private async findInstalledForIndex(workspaceId: string, index: ISkillRepositoryIndex) {
        const context = this.requireRequestContext()
        const options: PaginationParams<SkillPackage> = {
            skip: 0,
            take: 2,
            where: { skillIndexId: index.id },
            order: {},
            withDeleted: false,
            relations: ['skillIndex', 'skillIndex.repository']
        }
        const result = await this.skillPackageService.getAllByWorkspace(workspaceId, options, false, context.user)
        const direct = (result.items ?? [])[0] as ISkillPackage | undefined
        if (direct) return direct
        const fallback: PaginationParams<SkillPackage> = {
            skip: 0,
            take: 50,
            where: { skillIndex: { repositoryId: index.repositoryId, skillId: index.skillId } },
            order: { updatedAt: 'DESC' },
            withDeleted: false,
            relations: ['skillIndex', 'skillIndex.repository']
        }
        return ((await this.skillPackageService.getAllByWorkspace(workspaceId, fallback, false, context.user)).items ??
            [])[0] as ISkillPackage | undefined
    }

    private async catalogSkill(workspaceId: string, skill: ISkillPackage) {
        const files = await this.skillPackageService.getSkillPackageFiles(workspaceId, skill.id, undefined, 8)
        return { ...minimalSkill(skill), revision: await this.packageRevision(skill, files, workspaceId) }
    }

    private async packageRevision(
        skill: ISkillPackage,
        files: TFileDirectory[] | null | undefined,
        workspaceId: string
    ) {
        return digest({
            id: skill.id,
            updatedAt: skill.updatedAt,
            packagePath: normalizePackagePath(skill.packagePath),
            metadata: packageMetadata(skill),
            files: await this.fileRevisionEntries(skill, flattenFiles(files), workspaceId)
        })
    }

    private validateAgentPath(value: string) {
        const path = value.trim().replace(/\\/g, '/')
        if (!path || path.startsWith('/') || path.includes('\0')) return null
        const parts = path.split('/')
        if (parts.some((part) => !part || part === '.' || part === '..')) return null
        if (path === 'SKILL.md' || path === 'agents/openai.yaml') return path
        return ALLOWED_FILE_PREFIXES.some((prefix) => path.startsWith(prefix)) ? posix.normalize(path) : null
    }

    private async isRegularFileInsidePackage(workspaceId: string, skill: ISkillPackage, path: string) {
        const tenantId = RequestContext.currentTenantId()
        const packagePath = normalizePackagePath(skill.packagePath)
        if (!tenantId || !packagePath) return false
        const root = resolve(getWorkspaceSkillsRoot(tenantId, workspaceId), packagePath)
        const candidate = resolve(root, path)
        const lexical = relative(root, candidate)
        if (lexical.startsWith('..') || lexical === '' || resolve(lexical) === resolve('')) return false
        try {
            const [realRoot, realCandidate] = await Promise.all([fs.realpath(root), fs.realpath(candidate)])
            const realRelative = relative(realRoot, realCandidate)
            if (realRelative.startsWith('..') || realRelative.includes('..' + sep)) return false
            return (await fs.stat(realCandidate)).isFile()
        } catch {
            return false
        }
    }

    private async readBoundedTextFile(workspaceId: string, skill: ISkillPackage, path: string) {
        const tenantId = RequestContext.currentTenantId()
        const packagePath = normalizePackagePath(skill.packagePath)
        if (!tenantId || !packagePath) return null
        const root = resolve(getWorkspaceSkillsRoot(tenantId, workspaceId), packagePath)
        const candidate = resolve(root, path)
        try {
            const [realRoot, realCandidate] = await Promise.all([fs.realpath(root), fs.realpath(candidate)])
            const realRelative = relative(realRoot, realCandidate)
            if (realRelative.startsWith('..') || realRelative.includes('..' + sep)) return null
            const handle = await fs.open(realCandidate, 'r')
            try {
                const buffer = Buffer.alloc(MAX_AGENT_TEXT_FILE_BYTES + 1)
                const result = await handle.read(buffer, 0, buffer.length, 0)
                if (result.bytesRead > MAX_AGENT_TEXT_FILE_BYTES) return null
                const data = buffer.subarray(0, result.bytesRead)
                if (data.includes(0)) return null
                return {
                    contents: data.toString('utf8'),
                    size: result.bytesRead,
                    mimeType: path.endsWith('.md') ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8'
                }
            } finally {
                await handle.close()
            }
        } catch {
            return null
        }
    }

    private async fileRevisionEntries(
        skill: ISkillPackage,
        files: Array<{ path: string; size: number; updatedAt?: string }>,
        workspaceId: string
    ) {
        const tenantId = RequestContext.currentTenantId()
        const packagePath = normalizePackagePath(skill.packagePath)
        if (!tenantId || !packagePath) return files
        const root = resolve(getWorkspaceSkillsRoot(tenantId, workspaceId), packagePath)
        return Promise.all(
            files.map(async (file) => {
                if (
                    file.size > 1024 * 1024 ||
                    !this.validateAgentPath(file.path) ||
                    !(await this.isRegularFileInsidePackage(workspaceId, skill, file.path))
                )
                    return file
                try {
                    const bytes = await fs.readFile(resolve(root, file.path))
                    return { ...file, sha256: createHash('sha256').update(bytes).digest('hex') }
                } catch {
                    return file
                }
            })
        )
    }

    private requireRequestContext() {
        const user = RequestContext.currentUser()
        if (!user?.id)
            throw new BadRequestException('Authenticated request context is required for workspace skill management.')
        return { user }
    }

    private requireSkillWrite() {
        this.requireRequestContext()
        RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT, true)
    }

    private async resolveTarget(projectId: string | undefined) {
        return this.targetResolver.resolve(projectId)
    }

    private revisionConflict(expectedRevision: string, currentRevision: string): ManagementResult {
        return {
            status: 'conflict',
            summary:
                'The skill changed after it was inspected. Refresh the catalog or inspect result before continuing.',
            code: 'revision_conflict',
            expectedRevision,
            currentRevision
        }
    }
}
