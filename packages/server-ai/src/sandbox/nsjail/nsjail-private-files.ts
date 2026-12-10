import type { SandboxPrivateFilesHandle, SandboxProcessPrivateFiles } from '@xpert-ai/plugin-sdk'
import { createHash } from 'node:crypto'
import { z } from 'zod/v3'
import { isNsjailRuntimeNotFoundError, NsjailRunnerRequestError, type NsjailRunnerClient } from './nsjail-runner.client'
import { getNsjailMessage } from './nsjail-i18n'

const processIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const privateFilesHandleSchema = z
    .object({
        version: z.literal(1),
        environmentId: z.string().min(1).max(200),
        processId: processIdSchema,
        generation: z.string().regex(/^[a-f0-9]{32}$/),
        attachmentId: z.string().regex(/^[a-f0-9]{32}$/),
        directory: z.literal('/run/xpert-private')
    })
    .strict()
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const limit = z
    .number()
    .int()
    .min(1)
    .max(4 * 1024 * 1024)
const pathSchema = z
    .string()
    .min(1)
    .max(1024)
    .refine((path) => !/[\\\0]/.test(path) && path.split('/').every((part) => part && part !== '.' && part !== '..'))

function parseHandle(value: unknown): SandboxPrivateFilesHandle {
    // Zod v3 infers optional keys with the host's non-strict-null TS settings; the schema requires every key.
    return privateFilesHandleSchema.parse(value) as SandboxPrivateFilesHandle
}

/** Direct RPC only: missing generations must never enter runtime recreation. */
export function nsjailPrivateFiles(
    client: NsjailRunnerClient,
    runtimeId: string,
    assertStorageAllowed: () => Promise<void>
): SandboxProcessPrivateFiles<string> {
    const checked = (handle: SandboxPrivateFilesHandle) => {
        const value = parseHandle(handle)
        if (value.environmentId !== `nsjail-${runtimeId}`)
            throw new Error(
                getNsjailMessage('NsJailPrivateAttachmentOwnershipMismatch', 'Private attachment ownership mismatch')
            )
        return value
    }
    return {
        async preparePrivateFiles(processId) {
            processIdSchema.parse(processId)
            await assertStorageAllowed()
            const handle = parseHandle(await client.privateFileRequest(runtimeId, 'prepare', { processId }))
            if (handle.processId !== processId)
                throw new Error(
                    getNsjailMessage(
                        'NsJailPrivateAttachmentOwnershipMismatch',
                        'Private attachment ownership mismatch'
                    )
                )
            return checked(handle)
        },
        async readPrivateFile(handle, path, maxBytes) {
            const result = z
                .object({ contentBase64: z.string().max(4 * Math.ceil(limit.parse(maxBytes) / 3)), sha256: hash })
                .strict()
                .parse(
                    await client.privateFileRequest(runtimeId, 'read', {
                        handle: checked(handle),
                        path: pathSchema.parse(path),
                        maxBytes
                    })
                )
            const buffer = Buffer.from(result.contentBase64, 'base64')
            if (
                buffer.length > maxBytes ||
                buffer.toString('base64') !== result.contentBase64 ||
                createHash('sha256').update(buffer).digest('hex') !== result.sha256
            )
                throw new Error(getNsjailMessage('NsJailPrivateFileResultInvalid', 'Invalid private file result'))
            return { buffer, sha256: result.sha256 }
        },
        async writePrivateFile(handle, path, content, expectedHash) {
            await assertStorageAllowed()
            limit.parse(content.byteLength || 1)
            const result = z
                .object({ sha256: hash })
                .strict()
                .parse(
                    await client.privateFileRequest(runtimeId, 'write', {
                        handle: checked(handle),
                        path: pathSchema.parse(path),
                        contentBase64: Buffer.from(content).toString('base64'),
                        expectedHash: hash.nullable().parse(expectedHash)
                    })
                )
            if (result.sha256 !== createHash('sha256').update(content).digest('hex'))
                throw new Error(getNsjailMessage('NsJailPrivateFileResultInvalid', 'Invalid private file result'))
            return { sha256: result.sha256 }
        },
        async releasePrivateFiles(handle) {
            const value = checked(handle)
            try {
                z.object({ released: z.literal(true) })
                    .strict()
                    .parse(await client.privateFileRequest(runtimeId, 'release', { handle: value }))
            } catch (error) {
                const absentAttachment =
                    error instanceof NsjailRunnerRequestError &&
                    error.status === 404 &&
                    error.code === 'private_attachment_unavailable'
                if (!absentAttachment && !isNsjailRuntimeNotFoundError(error)) throw error
            }
        }
    }
}
