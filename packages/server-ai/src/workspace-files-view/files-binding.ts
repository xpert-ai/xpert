import { t } from 'i18next'
import { ForbiddenException } from '@nestjs/common'
import type { TFile, TFileDirectory } from '@xpert-ai/contracts'
import { VolumeSubtreeClient, type TVolumeSubtreeDownloadTarget, type VolumeHandle } from '../shared/volume'
import type { FilesCapabilities, FilesDescriptor } from './model'

export interface WorkspaceFilesBinding {
    describe(): Promise<FilesDescriptor>
    list(path: string): Promise<TFileDirectory[]>
    read(path: string): Promise<TFile>
    download(path: string): Promise<TVolumeSubtreeDownloadTarget>
    save(path: string, content: string): Promise<TFile>
    uploadToFolder(path: string, file: { originalname: string; buffer: Buffer; mimetype?: string }): Promise<TFile>
    delete(path: string): Promise<void>
}

/** A domain supplies a freshly authorized handle; the browser never supplies a storage identity. */
export function bindVolumeFiles(
    descriptor: Pick<FilesDescriptor, 'catalog' | 'key'>,
    authorize: () => Promise<{ volume: VolumeHandle; capabilities: FilesCapabilities }>,
    beforeUpload: (size: number) => Promise<void>
): WorkspaceFilesBinding {
    const client = async (permission: keyof FilesCapabilities) => {
        const { volume, capabilities } = await authorize()
        if (!capabilities[permission])
            throw new ForbiddenException(
                t('server-ai:Error.WorkspaceFilesAccessDenied', { defaultValue: 'Workspace file access was denied' })
            )
        return new VolumeSubtreeClient(volume, {
            allowRootWorkspace: true,
            beforeMutation: async () => {
                if (!(await authorize()).capabilities[permission])
                    throw new ForbiddenException(
                        t('server-ai:Error.WorkspaceFilesAccessDenied', {
                            defaultValue: 'Workspace file access was denied'
                        })
                    )
            }
        })
    }
    return {
        describe: async () => ({ ...descriptor, capabilities: (await authorize()).capabilities }),
        list: async (path) => (await client('canList')).list('', { path }),
        read: async (path) => (await client('canRead')).readFile('', path, { metadataOnly: true }),
        download: async (path) => (await client('canRead')).getDownloadTarget('', path),
        save: async (path, content) => (await client('canWrite')).saveFile('', path, content),
        uploadToFolder: async (path, file) => {
            await beforeUpload(file.buffer.length)
            return (await client('canWrite')).uploadFile('', path, file)
        },
        delete: async (path) => (await client('canDelete')).deleteFile('', path)
    }
}
