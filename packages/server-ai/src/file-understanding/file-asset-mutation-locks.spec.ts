import { ConflictException } from '@nestjs/common'
import { EventEmitter } from 'node:events'
import { Client } from 'pg'
import { DataSource } from 'typeorm'
import { FileAssetMutationLocks, FileAssetMutationUnavailableError } from './file-asset-mutation-locks'

jest.mock('pg', () => ({ Client: jest.fn() }))

function fixture() {
    const session = Object.assign(new EventEmitter(), {
        connect: jest.fn().mockResolvedValue(undefined),
        query: jest.fn().mockResolvedValue({ rows: [{ locked: true }] }),
        end: jest.fn().mockResolvedValue(undefined)
    })
    jest.mocked(Client).mockImplementation(() => session as unknown as Client)
    const database = new DataSource({ type: 'postgres', host: 'primary', extra: { application_name: 'file-tests' } })
    const locks = new FileAssetMutationLocks(database)
    return { session, database, locks }
}

afterEach(() => jest.clearAllMocks())

it('uses a dedicated primary session and releases it after success', async () => {
    const { locks, session, database } = fixture()
    const pool = jest.spyOn(database, 'createQueryRunner')
    await expect(
        locks.run('file-1', async (lease) => {
            await lease.assertActive()
            return 'finished'
        })
    ).resolves.toBe('finished')
    expect(Client).toHaveBeenCalledWith(expect.objectContaining({ host: 'primary', application_name: 'file-tests' }))
    expect(pool).not.toHaveBeenCalled()
    expect(session.end).toHaveBeenCalledTimes(1)
})

it('rejects a conflicting operation before running its action', async () => {
    const { locks, session } = fixture()
    session.query.mockResolvedValueOnce({ rows: [{ locked: false }] })
    const action = jest.fn()
    const result = locks.run('file-1', action)
    await expect(result).rejects.toBeInstanceOf(ConflictException)
    await expect(result).rejects.toMatchObject({ response: { code: 'file_understanding_mutation_busy' } })
    expect(action).not.toHaveBeenCalled()
    expect(session.end).toHaveBeenCalledTimes(1)
})

it('allows nested indexing only with a live lease for the same file', async () => {
    const { locks } = fixture()
    const lease = await locks.run('file-1', async (lease) => {
        await expect(locks.run('file-1', async () => 'nested', lease)).resolves.toBe('nested')
        await expect(locks.run('file-2', jest.fn(), lease)).rejects.toBeInstanceOf(FileAssetMutationUnavailableError)
        return lease
    })
    await expect(locks.run('file-1', jest.fn(), lease)).rejects.toBeInstanceOf(FileAssetMutationUnavailableError)
    await expect(locks.run('file-1', jest.fn(), { assertActive: async () => undefined })).rejects.toBeInstanceOf(
        FileAssetMutationUnavailableError
    )
    expect(Client).toHaveBeenCalledTimes(1)
})

it.each(['error', 'end', 'query'] as const)('invalidates the owner after session %s failure', async (kind) => {
    const { locks, session } = fixture()
    await expect(
        locks.run('file-1', async (lease) => {
            if (kind === 'query') session.query.mockRejectedValueOnce(new Error('connection lost'))
            else session.emit(kind, new Error('connection lost'))
            await lease.assertActive()
        })
    ).rejects.toBeInstanceOf(FileAssetMutationUnavailableError)
    expect(session.end).toHaveBeenCalledTimes(1)
})

it('releases the session when the operation fails', async () => {
    const { locks, session } = fixture()
    const failure = new Error('operation failed')
    await expect(
        locks.run('file-1', async () => {
            throw failure
        })
    ).rejects.toBe(failure)
    expect(session.end).toHaveBeenCalledTimes(1)
})

it('does not run an action when connection acquisition fails', async () => {
    const { locks, session } = fixture()
    session.connect.mockRejectedValueOnce(new Error('database unavailable'))
    const action = jest.fn()
    await expect(locks.run('file-1', action)).rejects.toBeInstanceOf(FileAssetMutationUnavailableError)
    expect(action).not.toHaveBeenCalled()
    expect(session.end).toHaveBeenCalledTimes(1)
})
