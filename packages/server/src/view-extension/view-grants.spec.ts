import type { XpertResolvedViewHostContext, XpertExtensionViewManifest } from '@xpert-ai/contracts'
import type { ViewGrants } from './host-definition.interface'
import { bindHostPermissions, hostPermissions } from './view-host-permissions'
import { restrictManifest, checkPage, forView } from './view-grants'

const context: XpertResolvedViewHostContext = {
	tenantId: 'tenant',
	organizationId: 'org',
	userId: 'account',
	hostId: 'host',
	hostType: 'example',
	slots: []
}
const page = { pageKey: 'report', projection: 'summary', actions: [{ actionKey: 'open', operations: ['read'] }] }
const view = { viewKey: 'desk__report', pages: [page] }
const manifest: XpertExtensionViewManifest = {
	key: view.viewKey,
	title: { en_US: 'Report' },
	hostType: 'example',
	slot: 'main',
	source: { provider: 'desk' },
	view: { type: 'raw_json' },
	dataSource: { mode: 'platform' },
	fileAccess: { purposes: ['preview'] },
	actions: [
		{ key: 'open', actionType: 'invoke', label: { en_US: 'Open' } },
		{ key: 'edit', actionType: 'invoke', label: { en_US: 'Edit' } }
	]
}

const scope: ViewGrants = new Map([
	[view.viewKey, { appName: 'reports', roleKey: 'reviewer', pages: [page], landingPage: 'report' }],
	['desk__other', { appName: 'reports', roleKey: 'reviewer', pages: [{ ...page, pageKey: 'other' }] }]
])
describe('Managed View access', () => {
	it('projects one View at a time and preserves the human permission policy', () => {
		bindHostPermissions(context, { levels: ['read'] })
		const first = forView(context, scope, manifest.key)
		expect(first.appAccess).toEqual({
			appName: 'reports',
			roleKey: 'reviewer',
			landingPage: 'report',
			pages: [page]
		})
		expect(hostPermissions(first)).toBe(hostPermissions(context))
		expect(context.appAccess).toBeUndefined()
		const other = forView(context, scope, 'desk__other')
		expect(other.appAccess?.pages.map((p) => p.pageKey)).toEqual(['other'])
		expect(other.appAccess?.landingPage).toBeUndefined()
		expect(forView(context, scope, 'desk__plain')).toBe(context)
	})
	it('filters actions and files and requires the selected page for any action', () => {
		const ctx = forView(context, scope, manifest.key)
		const visible = restrictManifest(manifest, scope)
		expect(visible?.actions?.map((a) => a.key)).toEqual(['open'])
		expect(visible?.fileAccess).toBeUndefined()
		expect(() => checkPage(ctx, undefined)).not.toThrow()
		expect(() => checkPage(ctx, 'report', 'open')).not.toThrow()
		expect(() => checkPage(ctx, undefined, 'open')).toThrow('APP_PAGE_FORBIDDEN')
		expect(() => checkPage(ctx, 'other')).toThrow('APP_PAGE_FORBIDDEN')
		expect(() => checkPage(ctx, 'report', 'edit')).toThrow('APP_PAGE_FORBIDDEN')
	})

	it('keeps a denied View out of discovery and rejects a direct request', () => {
		const denied: ViewGrants = new Map([[manifest.key, null]])
		expect(restrictManifest(manifest, denied)).toBeNull()
		expect(() => forView(context, denied, manifest.key)).toThrow('APP_VIEW_FORBIDDEN')
	})
})
