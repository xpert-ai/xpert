// Invariants: use the same installation-before-connector lock order as application setup.
// Only the binding being deleted loses its references. Audit and personal account history survive.
import { IsNull, type EntityManager } from 'typeorm'
import { PluginApplicationInstallation } from '../plugin-resource/plugin-application-installation.entity'
import { bindingChanged, connectorIdentity } from './connector-binding-identity'
import { ConnectorOAuthSession } from './connector-oauth-session.entity'
import { ConnectorPersonalGrant } from './connector-personal-grant.entity'
import { Connector } from './connector.entity'

export async function deleteBindingRecords(
    manager: EntityManager,
    snapshot: Connector,
    revoke: (current: Connector) => Promise<void>
) {
    const { id, tenantId, workspaceId } = snapshot
    const installations = manager.getRepository(PluginApplicationInstallation)
    const affected = workspaceId
        ? await installations.find({
              where: { tenantId, organizationId: snapshot.organizationId ?? IsNull(), workspaceId },
              order: { id: 'ASC' },
              lock: { mode: 'pessimistic_write' }
          })
        : []
    const connectors = manager.getRepository(Connector)
    const current = await connectors.findOne({
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' }
    })
    if (
        !current ||
        current.credentialCiphertext !== snapshot.credentialCiphertext ||
        connectorIdentity(current).connectorVersion !== connectorIdentity(snapshot).connectorVersion
    ) {
        throw bindingChanged()
    }

    await revoke(current)
    for (const installation of affected) {
        const refs = Object.entries(installation.resourceRefs ?? {})
        const retained = refs.filter(([key, value]) => !key.startsWith('connector:') || value !== id)
        if (refs.length !== retained.length) {
            const result = await installations.update(
                { id: installation.id, tenantId },
                { resourceRefs: Object.fromEntries(retained) }
            )
            if (result.affected !== 1) throw bindingChanged()
        }
    }
    await manager.getRepository(ConnectorOAuthSession).delete({ tenantId, connectorId: id })
    await manager.getRepository(ConnectorPersonalGrant).delete({ tenantId, connectorId: id })
    if ((await connectors.delete({ id, tenantId })).affected !== 1) throw bindingChanged()
}
