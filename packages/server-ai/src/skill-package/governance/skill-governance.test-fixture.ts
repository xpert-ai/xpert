import { randomUUID } from 'node:crypto'
import { DataSource, Entity, PrimaryColumn, EntitySchema } from 'typeorm'
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions'
import { SKILL_GOVERNANCE_ENTITIES } from './skill-governance.entities'

class GovernanceDataSource extends DataSource {
    buildMetadata() {
        return this.buildMetadatas()
    }
}

@Entity('tenant')
class Tenant {
    @PrimaryColumn('uuid') id: string
}
@Entity('organization')
class Organization {
    @PrimaryColumn('uuid') id: string
}
@Entity('user')
class User {
    @PrimaryColumn('uuid') id: string
}

/** Use the real governance decorators; only unrelated base relation targets are reduced to IDs. */
export function governanceDataSource(
    connection: Partial<PostgresConnectionOptions> = {},
    additionalEntities: Array<Function | EntitySchema> = []
) {
    return new GovernanceDataSource({
        ...connection,
        type: 'postgres',
        database: 'postgres',
        synchronize: false,
        logging: false,
        entities: [Tenant, Organization, User, ...SKILL_GOVERNANCE_ENTITIES, ...additionalEntities]
    })
}

export const skillRecord = (scope: { tenantId: string; organizationId: string }) => {
    const repositoryId = randomUUID()
    return {
        ...scope,
        engineeringProjectId: randomUUID(),
        repositoryId,
        skillPath: 'skills/converter',
        name: 'Length converter',
        description: 'Synthetic persistence fixture',
        maintainerId: randomUUID(),
        reviewerIds: [randomUUID()],
        source: { repositoryId, skillPath: 'skills/converter', commit: 'a'.repeat(40) },
        revision: 1
    }
}
