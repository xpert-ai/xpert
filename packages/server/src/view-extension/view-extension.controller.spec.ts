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
	const endpoint = '/view-hosts/project/test-project/views/test__files/actions/upload/file'

	beforeAll(async () => {
		const module = await Test.createTestingModule({
			controllers: [FileActionTestController],
			providers: [{ provide: ViewExtensionService, useValue: { executeFileAction } }]
		}).compile()
		app = module.createNestApplication()
		await app.listen(0, '127.0.0.1')
		base = await app.getUrl()
	})
	afterAll(async () => app?.close())
	beforeEach(() => executeFileAction.mockClear())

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
