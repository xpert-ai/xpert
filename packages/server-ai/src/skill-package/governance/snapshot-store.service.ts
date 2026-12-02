// Snapshot paths are host-owned and scoped, never supplied by the caller. A cache
// hit is checked byte-for-byte and does not replace the owning domain's ACL.
import { Injectable, ConflictException } from '@nestjs/common'
import { getConfig } from '@xpert-ai/server-config'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { constants } from 'node:fs'
import { mkdir, open, rename, rm, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod/v3'
import { skillPackageSnapshotSchema } from '@xpert-ai/contracts'
import {
    SkillSnapshotError,
    skillBytesHash,
    validateSkillPackageBytes,
    type SkillPackageBytes
} from './package-snapshot'

const storedSchema = z
    .object({
        manifest: skillPackageSnapshotSchema,
        files: z.array(z.object({ path: z.string(), base64: z.string() }).strict()).max(10000)
    })
    .strict()

@Injectable()
export class SkillSnapshotStore {
    private root() {
        const tenant = z.string().uuid().parse(RequestContext.currentTenantId())
        const organization = z.string().uuid().parse(RequestContext.getOrganizationId())
        return join(getConfig().assetOptions.dataPath, 'managed-skills', tenant, organization, 'snapshots')
    }
    artifactHash(bundle: SkillPackageBytes) {
        validateSkillPackageBytes(bundle)
        return skillBytesHash(JSON.stringify(skillPackageSnapshotSchema.parse(bundle.manifest)))
    }
    async put(bundle: SkillPackageBytes) {
        const artifactHash = this.artifactHash(bundle)
        const root = this.root()
        await mkdir(root, { recursive: true, mode: 0o700 })
        const target = join(root, artifactHash)
        try {
            const existing = await this.get(artifactHash)
            if (this.artifactHash(existing) !== artifactHash) throw new ConflictException('skill_snapshot_conflict')
            return artifactHash
        } catch (error) {
            if (!(error instanceof SkillSnapshotError) || error.code !== 'skill_snapshot_missing') throw error
        }
        const staging = await mkdtemp(join(root, '.staging-'))
        try {
            const handle = await open(join(staging, 'bundle.json'), 'wx', 0o400)
            try {
                await handle.writeFile(
                    JSON.stringify({
                        manifest: bundle.manifest,
                        files: [...bundle.files].map(([path, bytes]) => ({ path, base64: bytes.toString('base64') }))
                    })
                )
                await handle.sync()
            } finally {
                await handle.close()
            }
            try {
                await rename(staging, target)
            } catch (error) {
                if (
                    !error ||
                    typeof error !== 'object' ||
                    !('code' in error) ||
                    !['ENOTEMPTY', 'EEXIST'].includes(String(error.code))
                )
                    throw error
            }
            await this.get(artifactHash)
            return artifactHash
        } finally {
            await rm(staging, { recursive: true, force: true })
        }
    }
    async get(artifactHash: string): Promise<SkillPackageBytes> {
        z.string()
            .regex(/^[a-f0-9]{64}$/)
            .parse(artifactHash)
        let handle: Awaited<ReturnType<typeof open>>
        try {
            handle = await open(
                join(this.root(), artifactHash, 'bundle.json'),
                constants.O_RDONLY | constants.O_NOFOLLOW
            )
        } catch (error) {
            if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
                throw new SkillSnapshotError('skill_snapshot_missing')
            throw new SkillSnapshotError('skill_snapshot_unavailable')
        }
        try {
            const stat = await handle.stat()
            if (!stat.isFile() || stat.nlink !== 1 || stat.size > 96 * 1024 * 1024)
                throw new SkillSnapshotError('skill_snapshot_invalid')
            const stored = storedSchema.parse(JSON.parse(await handle.readFile('utf8')))
            const bundle = {
                manifest: stored.manifest,
                files: new Map(stored.files.map((file) => [file.path, Buffer.from(file.base64, 'base64')]))
            }
            if (stored.files.length !== bundle.files.size || this.artifactHash(bundle) !== artifactHash)
                throw new SkillSnapshotError('skill_snapshot_digest_mismatch')
            return bundle
        } finally {
            await handle.close()
        }
    }
}
