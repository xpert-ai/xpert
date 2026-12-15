import {
  ModelAccessChannelEnum,
  ModelAccessOwnershipScopeEnum,
  ModelAccessSourceEnum,
  ModelAccessUnavailableReasonEnum
} from '@xpert-ai/contracts'
import { groupReadOnlyConnections } from './plan-connections'

import { planModel } from './plan-connections.fixture'

describe('plan-provided connection metadata', () => {
  it('keeps plan and granted models for editors without duplicating editable connections', () => {
    const rows = groupReadOnlyConnections(
      [
        planModel,
        planModel,
        { ...planModel, key: 'org', ownershipScope: ModelAccessOwnershipScopeEnum.Organization },
        { ...planModel, key: 'grant', planIncluded: false, accessSource: ModelAccessSourceEnum.Grant },
        { ...planModel, key: 'other', copilotId: 'another-connection' }
      ],
      true
    )
    expect(rows.map((row) => [row.id, row.models.length])).toEqual([
      ['tenant-connection', 2],
      ['another-connection', 1]
    ])
  })
  it('limits read-only organization rows to accessible Xpert models and excludes private and external entries', () => {
    const shared = {
      ...planModel,
      ownershipScope: ModelAccessOwnershipScopeEnum.Organization,
      planIncluded: false,
      accessSource: ModelAccessSourceEnum.Direct
    }
    const connections = groupReadOnlyConnections(
      [
        shared,
        { ...shared, key: 'request', allowed: false, requestable: true },
        { ...shared, key: 'external', channel: ModelAccessChannelEnum.ExternalApi }
      ],
      false
    )
    expect(connections.flatMap((row) => row.models)).toEqual([shared])
  })
  it('does not count quota exhaustion or disabled models as currently available', () => {
    const rows = groupReadOnlyConnections(
      [
        planModel,
        { ...planModel, key: 'quota', unavailableReason: ModelAccessUnavailableReasonEnum.QuotaExhausted },
        {
          ...planModel,
          key: 'disabled',
          allowed: false,
          unavailableReason: ModelAccessUnavailableReasonEnum.ModelDisabled
        }
      ],
      true
    )
    expect(rows[0].models).toHaveLength(3)
    expect(rows[0].availableCount).toBe(1)
  })
})
