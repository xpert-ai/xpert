jest.mock('i18next', () => ({ t: (key: string) => key }))

import { resourceCardRecordLabel, resourceCardRefreshLabel } from './resource-card-i18n'

describe('resource card i18n fallbacks', () => {
    it('uses English safe text when a server translation is unavailable', () => {
        expect(resourceCardRecordLabel()).toBe('Record')
        expect(resourceCardRefreshLabel('forbidden')).toBe('You do not have access to this resource')
        expect(resourceCardRefreshLabel('not_found')).toBe('Resource deleted or not found')
        expect(resourceCardRefreshLabel('refresh_failed')).toBe(
            'Resource temporarily unavailable; status could not be refreshed'
        )
    })
})
