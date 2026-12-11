import { ResourceSkillInstructionsQuery } from '../../agent-plugin/commands/resource-skill-instructions.query'
import type { RuntimeResourcesSelection } from '@xpert-ai/contracts'
import { HumanMessage } from '@langchain/core/messages'
import { _TFile, IStorageFile, IXpert, STATE_VARIABLE_SYS, TXpertAgentOptions } from '@xpert-ai/contracts'
import { FileStorage } from '@xpert-ai/server-core'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ForbiddenException } from '@nestjs/common'
import fs from 'fs'
import { get } from 'lodash'
import sharp from 'sharp'
import { t } from 'i18next'
import type { FileAsset } from '../../file-understanding/entities/file-asset.entity'
import { isZipFile } from '../../file-understanding/parsers/file-parser'
import { UnsupportedFileContentError } from '../../file-understanding/parsers/unsupported-file-content.error'
import type {
    AuthorizedFileAsset,
    FileAssetAuthority,
    FileAssetLocator
} from '../../file-understanding/file-asset-access.service'
import { GetFilePreviewQuery, type FilePreviewResult } from '../../file-understanding/queries/get-file-preview.query'
import { GetOwnedStorageFileQuery } from '../../file-understanding/queries/get-owned-storage-file.query'
import { ReadFileAssetSourceQuery } from '../../file-understanding/queries/read-file-asset-source.query'
import {
    ResolveAuthorizedFileAssetQuery,
    ResolveAttachmentWorkspacePathQuery
} from '../../file-understanding/queries/index'
import { LoadFileCommand } from '../commands'
import { AgentStateAnnotation } from './state'
import { getExecutionContext } from './execution-context'
import { buildReferencedPrompt, normalizeReferences } from './human-input'
import { isPromptWorkflowInvocationCandidate } from './prompt-workflow-invocation'
import { ResolvePromptWorkflowInvocationQuery } from './queries/resolve-prompt-workflow-invocation.query'
import { buildSelectedRuntimeSkillsPrompt } from './runtime-skills-prompt'

type ResolvedFile = Omit<_TFile, 'filePath'> & {
    filePath?: string
    id?: string
    fileId?: string
    fileAssetId?: string
    storageFileId?: string
    originalName?: string
    mimetype?: string
    size?: number
    workspacePath?: string
    workspacePromptPath?: string
    fileAsset?: FileAsset
    sourceData?: Buffer
}

type CreateHumanMessageOptions = {
    resourceSkillContext?: { selection: RuntimeResourcesSelection; projectId?: string }
    xpert?: Pick<IXpert, 'id' | 'workspaceId' | 'commandProfile' | 'graph' | 'agent'>
}

const MAX_FILE_PROMPT_SUMMARY_LENGTH = 700
const MAX_FILE_PROMPT_PAGE_IMAGES = 8

// StorageFile remains the object-storage lookup layer; FileAsset carries the
// agent-facing understanding state and workspace path.
function resolveStorageFile(storageFile: IStorageFile): ResolvedFile {
    const provider = new FileStorage().getProvider(storageFile.storageProvider)
    return {
        id: storageFile.id,
        storageFileId: storageFile.id,
        originalName: storageFile.originalName,
        size: storageFile.size,
        filePath: provider.path(storageFile.file),
        fileUrl: provider.url(storageFile.file),
        mimeType: storageFile.mimetype
    }
}

// Accepts both new AgentFile/FileAsset handles and legacy StorageFile handles,
// resolving them to a single runtime shape before prompt construction.
async function resolveAttachmentFile(
    queryBus: QueryBus,
    file: ResolvedFile,
    authority: FileAssetAuthority
): Promise<ResolvedFile | null> {
    const explicitAssetId = file.fileAssetId ?? file.fileId ?? file.fileAsset?.id
    const storageFileId = file.storageFileId ?? (explicitAssetId ? undefined : file.id)
    const locator: FileAssetLocator | null = explicitAssetId
        ? {
              fileAssetId: explicitAssetId,
              ...(storageFileId ? { storageFileId } : {})
          }
        : storageFileId
          ? { storageFileId }
          : null
    let fileAsset: FileAsset | undefined
    let workspacePromptPath: string | undefined
    let authorizedStorageFile: IStorageFile | undefined
    if (locator) {
        try {
            const authorized = await queryBus.execute(
                new ResolveAuthorizedFileAssetQuery({ locator, authority, operation: 'read' })
            )
            fileAsset = authorized.asset
            workspacePromptPath = await resolveAttachmentPromptPath(queryBus, authorized)
            authorizedStorageFile = authorized.storageFile
        } catch (error) {
            if (!(error instanceof ForbiddenException) || explicitAssetId || !storageFileId) {
                throw error
            }
            authorizedStorageFile = await queryBus.execute(new GetOwnedStorageFileQuery(storageFileId))
        }
    }
    const resolvedStorageFile = authorizedStorageFile ? resolveStorageFile(authorizedStorageFile) : null

    if (resolvedStorageFile && (resolvedStorageFile.filePath || resolvedStorageFile.fileUrl)) {
        return {
            ...file,
            ...resolvedStorageFile,
            id: resolvedStorageFile.id,
            storageFileId: resolvedStorageFile.storageFileId,
            fileId: fileAsset?.id,
            fileAssetId: fileAsset?.id,
            workspacePath: fileAsset?.workspacePath,
            workspacePromptPath,
            fileAsset
        }
    }

    if (fileAsset) {
        const workspacePath = fileAsset.workspacePath
        const mimeType = fileAsset.mimeType
        const sourceData = isInlineMediaType(mimeType)
            ? await queryBus.execute<ReadFileAssetSourceQuery, Buffer | null>(
                  new ReadFileAssetSourceQuery(fileAsset.id, authority)
              )
            : null
        return {
            id: fileAsset.id,
            fileId: fileAsset.id,
            fileAssetId: fileAsset.id,
            ...(fileAsset.storageFileId ? { storageFileId: fileAsset.storageFileId } : {}),
            mimeType,
            originalName: fileAsset.originalName,
            size: fileAsset.size,
            workspacePath,
            workspacePromptPath,
            fileAsset,
            ...(sourceData ? { sourceData } : {})
        }
    }

    if (file.fileUrl) {
        return {
            id: file.id,
            fileUrl: file.fileUrl,
            mimeType: file.mimeType,
            originalName: file.originalName,
            size: file.size
        }
    }

    return null
}

async function hydrateImageReferenceWorkspacePaths(
    queryBus: QueryBus,
    references: ReturnType<typeof normalizeReferences>,
    authority: FileAssetAuthority
) {
    return Promise.all(
        references.map(async (reference) => {
            if (reference.type !== 'image' || !reference.fileId) {
                return reference
            }

            try {
                const authorized = await queryBus.execute(
                    new ResolveAuthorizedFileAssetQuery({
                        locator: { storageFileId: reference.fileId },
                        authority,
                        operation: 'read'
                    })
                )
                return { ...reference, workspacePath: await resolveAttachmentPromptPath(queryBus, authorized) }
            } catch (error) {
                if (error instanceof ForbiddenException) {
                    return reference
                }
                throw error
            }
        })
    )
}

async function resolveAttachmentPromptPath(queryBus: QueryBus, file: AuthorizedFileAsset) {
    const workArea = getExecutionContext()?.workArea
    return workArea ? queryBus.execute(new ResolveAttachmentWorkspacePathQuery(file, workArea)) : undefined
}

async function toImageContentPart(
    file: ResolvedFile,
    attachment?: TXpertAgentOptions['attachment'] | TXpertAgentOptions['vision']
) {
    if (file.sourceData || file.filePath) {
        const sourceImageData = await readInlineMediaSource(file)
        const imageData =
            attachment?.resolution === 'low'
                ? await sharp(Buffer.from(sourceImageData)).resize(1024).toBuffer()
                : Buffer.from(sourceImageData)
        return {
            type: 'image_url',
            image_url: {
                url: `data:${file.mimeType};base64,${imageData.toString('base64')}`
            }
        }
    }

    if (!file.fileUrl) {
        throw new Error('Image file path or url is required')
    }

    return {
        type: 'image_url',
        image_url: {
            url: file.fileUrl
        }
    }
}

function isInlineMediaType(mimeType?: string) {
    return Boolean(mimeType?.startsWith('image/') || mimeType?.startsWith('audio/') || mimeType?.startsWith('video/'))
}

async function readInlineMediaSource(file: Pick<ResolvedFile, 'filePath' | 'sourceData'>) {
    if (file.sourceData) {
        return file.sourceData
    }
    if (file.filePath) {
        return await fs.promises.readFile(file.filePath)
    }
    throw new Error('Inline media source is required')
}

async function toAudioContentPart(file: ResolvedFile) {
    if (!file.mimeType?.startsWith('audio/')) {
        throw new Error('Audio MIME type is required')
    }

    if (file.sourceData || file.filePath) {
        const audioData = await readInlineMediaSource(file)
        return {
            type: 'audio' as const,
            source_type: 'base64' as const,
            data: Buffer.from(audioData).toString('base64'),
            mime_type: file.mimeType
        }
    }

    if (file.fileUrl) {
        return {
            type: 'audio' as const,
            source_type: 'url' as const,
            url: file.fileUrl,
            mime_type: file.mimeType
        }
    }

    throw new Error('Audio file path or url is required')
}

function dedupeFiles(files: Array<ResolvedFile>) {
    const seen = new Set<string>()
    return files.filter((file) => {
        const key = file.fileAssetId ?? file.fileId ?? file.storageFileId ?? file.id ?? file.filePath ?? file.fileUrl
        if (!key) {
            return true
        }
        if (seen.has(key)) {
            return false
        }
        seen.add(key)
        return true
    })
}

/**
 * Create human message using input string and image (or othter types) files
 *
 * @param state
 * @returns
 */
export async function createHumanMessage(
    commandBus: CommandBus,
    queryBus: QueryBus,
    state: Partial<typeof AgentStateAnnotation.State>,
    attachment?: TXpertAgentOptions['attachment'] | TXpertAgentOptions['vision'],
    options?: CreateHumanMessageOptions
) {
    const { human } = state
    const fileAssetAuthority = resolveFileAssetAuthority(state)
    const resourceSkillInstructions =
        options?.resourceSkillContext && options.xpert && human?.resourceSkills !== undefined
            ? await queryBus.execute(
                  new ResourceSkillInstructionsQuery(
                      options.xpert.id,
                      options.resourceSkillContext.selection,
                      human.resourceSkills,
                      options.resourceSkillContext.projectId
                  )
              )
            : null
    // A slash argument after a skill chip belongs to that skill, never the global command registry.
    const agentHuman = resourceSkillInstructions
        ? human
        : await resolvePromptWorkflowHumanInput(
              queryBus,
              human,
              options?.xpert,
              options?.resourceSkillContext?.projectId
          )
    const input = typeof agentHuman?.input === 'string' ? agentHuman.input : JSON.stringify(agentHuman?.input ?? '')
    const normalizedReferences = normalizeReferences(agentHuman?.references)
    const originalReferencePrompt = buildReferencedPrompt(normalizedReferences)
    const references = await hydrateImageReferenceWorkspacePaths(queryBus, normalizedReferences, fileAssetAuthority)
    const referencePrompt = buildReferencedPrompt(references)
    const selectedSkillsPrompt = await buildSelectedRuntimeSkillsPrompt(
        queryBus,
        state,
        human,
        agentHuman,
        options?.xpert
    )
    let finalTextWithoutSkills: string
    if (!input.trim().length) {
        finalTextWithoutSkills = referencePrompt
    } else if (!referencePrompt.trim().length || input.includes(referencePrompt)) {
        finalTextWithoutSkills = input
    } else if (originalReferencePrompt.trim().length && input.endsWith(originalReferencePrompt)) {
        finalTextWithoutSkills = `${input.slice(0, -originalReferencePrompt.length)}${referencePrompt}`
    } else {
        finalTextWithoutSkills = `${input.trimEnd()}\n\n${referencePrompt}`
    }
    const taskText = appendPromptSection(finalTextWithoutSkills, selectedSkillsPrompt)
    const finalText = resourceSkillInstructions
        ? `The following skill instructions were explicitly selected for this task:\n<selected_resource_skills>\n${resourceSkillInstructions}\n</selected_resource_skills>\n\nTask for the selected skill(s):\n${taskText || 'Use the selected skill.'}`
        : taskText
    const imageReferences = references.filter(
        (reference): reference is Extract<(typeof references)[number], { type: 'image' }> => reference.type === 'image'
    )

    const _files = [] as Array<ResolvedFile>
    if (attachment?.enabled && attachment.variable) {
        const variableFiles = get(state, attachment.variable, []) as Array<_TFile> | _TFile
        const runtimeFiles = Array.isArray(variableFiles) ? variableFiles : variableFiles ? [variableFiles] : []
        _files.push(...runtimeFiles)
    }
    if (agentHuman.files?.length) {
        _files.push(...(agentHuman.files as Array<ResolvedFile>))
    }
    const files: Array<ResolvedFile> = (
        await Promise.all(
            dedupeFiles(_files).map(async (file) => resolveAttachmentFile(queryBus, file, fileAssetAuthority))
        )
    ).filter((file): file is ResolvedFile => Boolean(file))

    const imageReferenceParts = (
        await Promise.all(
            imageReferences.map(async (reference) => {
                if (reference.fileId) {
                    const resolvedFile = await resolveAttachmentFile(
                        queryBus,
                        {
                            id: reference.fileId,
                            storageFileId: reference.fileId,
                            originalName: reference.name,
                            mimeType: reference.mimeType
                        },
                        fileAssetAuthority
                    )
                    if (
                        resolvedFile?.mimeType?.startsWith('image') &&
                        (resolvedFile.filePath || resolvedFile.fileUrl)
                    ) {
                        return await toImageContentPart(resolvedFile, attachment)
                    }
                    return null
                }

                if (reference.url?.trim()) {
                    return {
                        type: 'image_url',
                        image_url: {
                            url: reference.url.trim()
                        }
                    }
                }

                return null
            })
        )
    ).filter((part): part is { type: 'image_url'; image_url: { url: string } } => Boolean(part))

    if (files.length || imageReferenceParts.length) {
        const fileParts = await Promise.all(
            files.map(async (file) => {
                if (isZipFile({ ...file, filePath: file.filePath ?? file.workspacePath ?? '' })) {
                    return { type: 'text', text: buildFileReferencePrompt(file) }
                }
                if (file.mimeType?.startsWith('image')) {
                    if (!file.sourceData && !file.filePath && !file.fileUrl) {
                        return {
                            type: 'text',
                            text: buildFileUnderstandingPrompt(file, null)
                        }
                    }
                    return await toImageContentPart(file, attachment)
                }

                if (file.mimeType?.startsWith('video')) {
                    // Process video files
                    if (!file.sourceData && !file.filePath) {
                        throw new Error('Video file path is required')
                    }
                    const videoData = await readInlineMediaSource(file)
                    return {
                        type: 'video_url',
                        video_url: {
                            url: `data:${file.mimeType};base64,${videoData.toString('base64')}`
                        }
                    }
                }

                if (file.mimeType?.startsWith('audio')) {
                    return await toAudioContentPart(file)
                }

                if (file.fileAsset?.id && ['ready', 'partial'].includes(file.fileAsset.status)) {
                    const preview = await queryBus.execute(new GetFilePreviewQuery(file.fileAsset.id))
                    if (shouldBuildFileUnderstandingPrompt(preview)) {
                        return {
                            type: 'text',
                            text: buildFileUnderstandingPrompt(file, preview)
                        }
                    }
                }

                const loadFilePath = file.filePath ?? file.workspacePath
                if (file.fileAsset?.id && !loadFilePath) {
                    return {
                        type: 'text',
                        text: buildFileUnderstandingPrompt(file, null)
                    }
                }

                if (!loadFilePath) {
                    return {
                        type: 'text',
                        text: `Attachment File: ${formatAttachmentPath(file)}\n<file_content>\nNo local file path available.\n</file_content>`
                    }
                }

                // Only unsupported content becomes a reference; access and parser failures remain errors.
                try {
                    const docs = await commandBus.execute(new LoadFileCommand({ ...file, filePath: loadFilePath }))
                    return {
                        type: 'text',
                        text: `Attachment File: ${formatAttachmentPath(file)}\n<file_content>\n${docs?.map((doc) => doc.pageContent).join('\n') || 'No text recognized!'}\n</file_content>`
                    }
                } catch (error) {
                    if (!(error instanceof UnsupportedFileContentError)) throw error
                    return { type: 'text', text: buildFileReferencePrompt(file) }
                }
            })
        )

        return new HumanMessage({
            content: [
                ...imageReferenceParts,
                ...fileParts,
                // Vision bytes alone do not expose a scoped locator for document tools.
                ...files
                    .filter((file) => file.mimeType?.startsWith('image') && file.fileAsset?.id)
                    .map((file) => ({
                        type: 'text' as const,
                        text: buildFileUnderstandingPrompt(file, null)
                    })),
                {
                    type: 'text',
                    text: finalText
                }
            ]
        })
    }

    return new HumanMessage(finalText)
}

function resolveFileAssetAuthority(state: Partial<typeof AgentStateAnnotation.State>): FileAssetAuthority {
    const threadId = state[STATE_VARIABLE_SYS]?.thread_id?.trim()
    return threadId ? { kind: 'conversation', threadId } : { kind: 'current-owner' }
}

function formatAttachmentPath(file: ResolvedFile) {
    return (
        file.workspacePromptPath ??
        file.originalName ??
        file.filePath ??
        file.fileAssetId ??
        file.fileId ??
        'attachment'
    )
}

function buildFileReferencePrompt(file: ResolvedFile) {
    const asset = file.fileAsset
    const workspacePath = file.workspacePromptPath
    return [
        `Attachment File: ${file.originalName ?? asset?.originalName ?? formatAttachmentPath(file)}`,
        '<file_reference>',
        `fileId: ${asset?.id ?? file.fileId ?? file.fileAssetId ?? ''}`,
        file.storageFileId ? `storageFileId: ${file.storageFileId}` : '',
        `mimeType: ${asset?.mimeType ?? file.mimeType ?? 'application/octet-stream'}`,
        `size: ${asset?.size ?? file.size ?? 'unknown'}`,
        `status: ${asset?.status ?? 'unknown'}`,
        workspacePath ? `workspacePath: ${workspacePath}` : '',
        !file.workspacePath && file.filePath ? `filePath: ${file.filePath}` : '',
        t('server-ai:File.ReferenceOnlyPrompt', {
            defaultValue:
                'File contents are not included. Direct text reading is unsupported. Use an available tool that supports this format; for ZIP files, list or extract entries and process the needed child files. This reference does not change file access permissions.'
        }),
        '</file_reference>'
    ]
        .filter(Boolean)
        .join('\n')
}

/**
 * Builds the compact file card sent to the LLM. It exposes identifiers,
 * capabilities, anchors, and an optional workspacePath, but intentionally avoids
 * embedding chunk/page content in the prompt.
 */
function buildFileUnderstandingPrompt(file: ResolvedFile, preview: FilePreviewResult | null | undefined) {
    const workspacePath = file.workspacePromptPath
    const asset = {
        ...(file.fileAsset ?? {}),
        ...(preview?.file ?? {})
    } as Partial<FileAsset>
    const chunks = Array.isArray(preview?.chunks) ? preview.chunks : []
    const pageImages = formatPageImageArtifacts(preview)
    const anchors = chunks
        .map((chunk) => {
            const anchor = chunk.anchor
            return anchor?.page != null
                ? `page ${anchor.page}`
                : anchor?.sheet
                  ? `sheet ${anchor.sheet}`
                  : anchor?.slide != null
                    ? `slide ${anchor.slide}`
                    : anchor?.path
                      ? anchor.path
                      : `chunk ${chunk.orderNo}`
        })
        .filter(Boolean)
        .slice(0, 8)
    return [
        `Attachment File: ${file.originalName ?? file.filePath ?? asset?.originalName ?? asset?.id}`,
        '<file_understanding>',
        `fileId: ${asset?.id ?? file.fileId ?? file.fileAssetId ?? ''}`,
        `storageFileId: ${file.storageFileId ?? file.id ?? ''}`,
        `status: ${asset?.status ?? 'unknown'}`,
        `capabilities: ${(asset?.capabilities ?? []).join(', ') || 'preview, read'}`,
        workspacePath ? `workspacePath: ${workspacePath}` : '',
        asset?.summary ? `summary: ${truncatePromptText(asset.summary, MAX_FILE_PROMPT_SUMMARY_LENGTH)}` : '',
        anchors.length ? `availableAnchors: ${anchors.join(', ')}` : '',
        pageImages.length ? `pageImages:\n${pageImages.map((image) => `- ${image}`).join('\n')}` : '',
        'Do not assume the summary is exhaustive. Use parsed_file_search/parsed_file_read when the user asks about parsed file contents. If workspacePath is present and sandbox_read_file is available, pass workspacePath unchanged as the workspace-relative file_path to read the original file; use sandbox_shell only when command execution is necessary. If pageImages are present, use parsed_file_page_images for the complete or page-specific image list, then use a view-image tool on the listed image path or URL when visual layout, charts, screenshots, tables, or OCR are needed. Cite page/sheet/slide/path anchors when available.',
        '</file_understanding>'
    ]
        .filter(Boolean)
        .join('\n')
}

function shouldBuildFileUnderstandingPrompt(preview: FilePreviewResult | null | undefined) {
    return Boolean(preview?.chunks?.length || preview?.file?.summary || preview?.artifacts?.length)
}

function formatPageImageArtifacts(preview: FilePreviewResult | null | undefined) {
    const artifacts = Array.isArray(preview?.artifacts) ? preview.artifacts : []
    return artifacts
        .flatMap((artifact) => {
            if (artifact.kind !== 'page_image') {
                return []
            }
            const imagePath = artifact.file?.workspacePath ?? artifact.file?.url
            if (!imagePath) {
                return []
            }
            const page = artifact.anchor?.page
            const label =
                typeof page === 'number'
                    ? `page ${page}`
                    : (artifact.file?.fileName ?? artifact.anchor?.path ?? 'page image')
            return [`${label}: ${imagePath}`]
        })
        .slice(0, MAX_FILE_PROMPT_PAGE_IMAGES)
}

function truncatePromptText(text: string, maxLength: number) {
    const normalized = text.replace(/\s+/g, ' ').trim()
    return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}...` : normalized
}

function appendPromptSection(text: string, section: string | null) {
    if (!section) {
        return text
    }
    return text.trim().length ? `${text.trimEnd()}\n\n${section}` : section
}

async function resolvePromptWorkflowHumanInput(
    queryBus: QueryBus,
    human: Partial<typeof AgentStateAnnotation.State>['human'],
    xpert?: CreateHumanMessageOptions['xpert'],
    projectId?: string
) {
    if (!xpert || !human?.input || !isPromptWorkflowInvocationCandidate(human.input)) {
        return human
    }

    const resolution = await queryBus.execute(new ResolvePromptWorkflowInvocationQuery(xpert, human, projectId))
    return resolution?.input ?? human
}
