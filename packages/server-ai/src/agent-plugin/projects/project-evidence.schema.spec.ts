import { randomUUID } from 'node:crypto'
import { projectStageArtifactSchema } from './project-evidence.schema'

describe('stage Artifact metadata', () => {
    it.each([0, 64 * 1024 * 1024])('defers file-size policy to the Artifact service: %i bytes', (size) => {
        const file = {
            artifactId: randomUUID(),
            versionId: randomUUID(),
            fileName: 'video.mp4',
            sha256: 'd'.repeat(64),
            size,
            mimeType: 'video/mp4'
        }
        expect(projectStageArtifactSchema.parse(file)).toEqual(file)
    })
    it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])('rejects invalid byte counts: %s', (size) => {
        expect(() =>
            projectStageArtifactSchema.parse({
                artifactId: randomUUID(),
                versionId: randomUUID(),
                fileName: 'video.mp4',
                sha256: 'd'.repeat(64),
                size,
                mimeType: 'video/mp4'
            })
        ).toThrow()
    })
})
