import { Controller, type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ViewExtensionRoutes } from './view-extension.controller'
import { ViewExtensionService } from './view-extension.service'

@Controller('view-hosts')
class FileActionTestController extends ViewExtensionRoutes {
	constructor(service: ViewExtensionService) {
		super(service)
	}
}

describe('View file multipart transport', () => {
	let app: INestApplication
	let base: string
	const executeFileAction = jest.fn(async () => ({ success: true }))
	const listSlotViewDiscovery = jest.fn(async () => [
		{
			key: 'provider__view',
			view: {
				type: 'remote_component',
				runtime: 'react',
				protocolVersion: 1,
				component: { isolation: 'iframe', entry: 'view' },
				dataSource: { mode: 'platform' }
			}
		}
	])
	const endpoint = '/view-hosts/project/test-project/views/test__files/actions/upload/file'
	const discoveryEndpoint = '/view-hosts/agent/test-assistant/slots/agent.workbench/views/discovery'

	beforeAll(async () => {
		const module = await Test.createTestingModule({
			controllers: [FileActionTestController],
			providers: [{ provide: ViewExtensionService, useValue: { executeFileAction, listSlotViewDiscovery } }]
		}).compile()
		app = module.createNestApplication()
		await app.listen(0, '127.0.0.1')
		base = await app.getUrl()
	})
	afterAll(async () => app?.close())
	beforeEach(() => {
		executeFileAction.mockClear()
		listSlotViewDiscovery.mockClear()
	})

	it('returns only the ChatKit discovery projection', async () => {
		const response = await fetch(base + discoveryEndpoint)

		expect(response.status).toBe(200)
		expect(await response.json()).toEqual([
			{
				key: 'provider__view',
				view: {
					type: 'remote_component',
					runtime: 'react',
					protocolVersion: 1,
					component: { isolation: 'iframe', entry: 'view' },
					dataSource: { mode: 'platform' }
				}
			}
		])
		expect(listSlotViewDiscovery).toHaveBeenCalledWith('agent', 'test-assistant', 'agent.workbench', undefined)
	})

	it('accepts an explicitly supplied empty file and preserves multipart input', async () => {
		const body = new FormData()
		body.append('input', JSON.stringify({ path: 'notes' }))
		body.append('file', new Blob([], { type: 'text/markdown' }), 'empty.md')
		const response = await fetch(base + endpoint, { method: 'POST', body })
		expect(response.status).toBe(201)
		await response.json()
		expect(executeFileAction).toHaveBeenCalledWith(
			'project',
			'test-project',
			'test__files',
			'upload',
			expect.objectContaining({ input: { path: 'notes' } }),
			expect.objectContaining({ originalname: 'empty.md', buffer: Buffer.alloc(0), size: 0 })
		)
	})

	it('rejects a request with no file before executing the action', async () => {
		const body = new FormData()
		body.append('input', '{}')
		const response = await fetch(base + endpoint, { method: 'POST', body })
		expect(response.status).toBe(400)
		await response.json()
		expect(executeFileAction).not.toHaveBeenCalled()
	})
})
