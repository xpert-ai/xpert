import { MODULE_METADATA } from '@nestjs/common/constants'
import type { Provider } from '@nestjs/common'
import { ManagedQueueModule } from './managed-queue.module'
import { AdmittedManagedQueueProcessor, AdmittedBrowserManagedQueueProcessor } from './admitted-queue.processor'
import { managedQueuePoolAutorun } from './managed-queue.processor'

describe('controlled queue consumer registration', () => {
	it('registers admitted workers only for active execution pools', () => {
		const providers: Provider[] = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, ManagedQueueModule)
		expect(providers.includes(AdmittedManagedQueueProcessor)).toBe(managedQueuePoolAutorun('default'))
		expect(providers.includes(AdmittedBrowserManagedQueueProcessor)).toBe(
			managedQueuePoolAutorun('sandbox-browser')
		)
	})
})
