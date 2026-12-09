import { t } from 'i18next'
import { BadRequestException } from '@nestjs/common'
import archiver from 'archiver'
import { Writable } from 'node:stream'
import { finished } from 'node:stream/promises'
import type { TVolumeSubtreeDownloadTarget } from '../shared/volume'
import { FILE_TRANSFER_LIMIT } from './model'

/** Bound both uncompressed input and bridge output; opened descriptors retain the volume boundary. */
export async function downloadFiles(target: TVolumeSubtreeDownloadTarget) {
    const tooLarge = () =>
        new BadRequestException(
            t('server-ai:Error.WorkspaceFilesTransferTooLarge', { defaultValue: 'File transfer exceeds 25 MB' })
        )
    let inputSize = 0
    const read = async (handle: import('node:fs/promises').FileHandle) => {
        if (inputSize + (await handle.stat()).size > FILE_TRANSFER_LIMIT) throw tooLarge()
        // Limit the read even if another process grows the file after stat.
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of handle.createReadStream({ autoClose: false, end: FILE_TRANSFER_LIMIT })) {
            size += chunk.length
            inputSize += chunk.length
            if (size > FILE_TRANSFER_LIMIT || inputSize > FILE_TRANSFER_LIMIT) throw tooLarge()
            chunks.push(Buffer.from(chunk))
        }
        return Buffer.concat(chunks)
    }
    let buffer: Buffer
    if (target.type === 'file') {
        try {
            buffer = await read(target.fileHandle)
        } finally {
            await target.fileHandle.close()
        }
    } else {
        const chunks: Buffer[] = []
        let size = 0
        const output = new Writable({
            write(chunk: Buffer, _encoding, next) {
                size += chunk.length
                if (size > FILE_TRANSFER_LIMIT) next(tooLarge())
                else {
                    chunks.push(Buffer.from(chunk))
                    next()
                }
            }
        })
        const archive = archiver('zip', { zlib: { level: 6 } })
        const completion = finished(output)
        // Observe immediately so a size failure while enumerating cannot become an unhandled rejection.
        void completion.catch(() => archive.abort())
        archive.on('error', (error) => output.destroy(error))
        archive.pipe(output)
        try {
            let count = 0
            for await (const entry of target.entries) {
                if (++count > 5000)
                    throw new BadRequestException(
                        t('server-ai:Error.WorkspaceFilesDirectoryTooLarge', {
                            defaultValue: 'Directory contains too many entries'
                        })
                    )
                if (entry.type === 'directory') archive.append('', { name: entry.archivePath })
                else archive.append(await read(entry.fileHandle), { name: entry.archivePath })
            }
            await archive.finalize()
            await completion
            buffer = Buffer.concat(chunks)
        } catch (error) {
            archive.abort()
            output.destroy()
            await completion.catch(() => undefined)
            throw error
        } finally {
            await target.entries.return(undefined)
            await target.directoryHandle.close().catch(() => undefined)
        }
    }
    return { name: target.fileName, mimeType: target.mimeType, base64: buffer.toString('base64'), size: buffer.length }
}
