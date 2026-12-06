// Invariants: every destructive file-understanding writer uses this per-file lock.
// A dedicated PostgreSQL session avoids starving the ORM pool during model calls.
// Nested indexing must carry a live, host-issued lease; HTTP input cannot issue one.
import { ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common'
import { t } from 'i18next'
import { Client } from 'pg'
import { DataSource } from 'typeorm'

export interface FileAssetMutationLease {
    assertActive(): Promise<void>
}

export class FileAssetMutationUnavailableError extends ServiceUnavailableException {
    constructor() {
        super({
            code: 'file_understanding_mutation_unavailable',
            message: t('server-ai:Error.FileUnderstandingMutationUnavailable')
        })
    }
}

@Injectable()
export class FileAssetMutationLocks {
    private readonly owners = new WeakMap<FileAssetMutationLease, string>()

    constructor(private readonly database: DataSource) {}

    async run<T>(
        fileAssetId: string,
        action: (lease: FileAssetMutationLease) => Promise<T>,
        inherited?: FileAssetMutationLease
    ): Promise<T> {
        if (inherited) {
            if (this.owners.get(inherited) !== fileAssetId) throw this.unavailable()
            await inherited.assertActive()
            return action(inherited)
        }
        const options = this.database.options
        if (options.type !== 'postgres') throw this.unavailable()
        const primary = options.replication?.master ?? options
        const connection = new Client({
            connectionString: primary.url,
            host: primary.host,
            port: primary.port,
            user: primary.username,
            password: primary.password,
            database: primary.database,
            ssl: primary.ssl,
            connectionTimeoutMillis: options.connectTimeoutMS,
            application_name: options.applicationName ?? primary.applicationName,
            ...options.extra
        })
        let active = false
        connection.on('error', () => {
            active = false
        })
        connection.on('end', () => {
            active = false
        })
        const lease: FileAssetMutationLease = {
            assertActive: async () => {
                if (!active) throw this.unavailable()
                try {
                    await connection.query('SELECT 1')
                } catch {
                    active = false
                }
                if (!active) throw this.unavailable()
            }
        }
        try {
            let locked = false
            try {
                await connection.connect()
                const result = await connection.query<{ locked: boolean }>(
                    'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked',
                    [`file-understanding-mutation:${fileAssetId}`]
                )
                locked = result.rows[0]?.locked === true
            } catch {
                throw this.unavailable()
            }
            if (!locked)
                throw new ConflictException({
                    code: 'file_understanding_mutation_busy',
                    message: t('server-ai:Error.FileUnderstandingMutationBusy')
                })
            active = true
            this.owners.set(lease, fileAssetId)
            const resultValue = await action(lease)
            await lease.assertActive()
            return resultValue
        } finally {
            active = false
            this.owners.delete(lease)
            // Closing this non-pooled session releases its locks, including on operation failure.
            await connection.end()
        }
    }

    private unavailable() {
        return new FileAssetMutationUnavailableError()
    }
}
