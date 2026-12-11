import {
  ModelAccessOwnershipScopeEnum,
  ModelAccessSourceEnum,
  ModelAccessUnavailableReasonEnum
} from '@xpert-ai/contracts'
import { groupPlanConnections } from './plan-connections'

import { planModel } from './plan-connections.fixture'

describe('plan-provided connection metadata', () => {
  it('includes only tenant models explicitly included in the plan, without merging distinct connections', () => {
    const rows = groupPlanConnections([
      planModel,
      planModel,
      { ...planModel, key: 'org', ownershipScope: ModelAccessOwnershipScopeEnum.Organization },
      { ...planModel, key: 'grant', planIncluded: false, accessSource: ModelAccessSourceEnum.Grant },
      { ...planModel, key: 'other', copilotId: 'another-connection' }
    ])
    expect(rows.map((row) => [row.id, row.models.length])).toEqual([
      ['tenant-connection', 1],
      ['another-connection', 1]
    ])
  })
  it('does not count quota exhaustion or disabled models as currently available', () => {
    const rows = groupPlanConnections([
      planModel,
      { ...planModel, key: 'quota', unavailableReason: ModelAccessUnavailableReasonEnum.QuotaExhausted },
      {
        ...planModel,
        key: 'disabled',
        allowed: false,
        unavailableReason: ModelAccessUnavailableReasonEnum.ModelDisabled
      }
    ])
    expect(rows[0].models).toHaveLength(3)
    expect(rows[0].availableCount).toBe(1)
  })
})
