/** Protocol actions. Resource policies opt in to each operation independently. */
export const ViewOperations = {
	/** Internal host binding check. Never grants access to a View endpoint. */
	ReadHost: 'view.host.read',
	ListSlot: 'view.slot.list',
	/** Authenticated preview session for a published project. Never authorizes a download or action. */
	ReadPreview: 'view.preview.read',
	ReadData: 'view.data.read',
	ReadManifest: 'view.manifest.read',
	ReadEntry: 'view.entry.read',
	ReadLocalDraftBinding: 'view.localDraftBinding.read',
	ReadParameterOptions: 'view.parameterOptions.read',
	ExecuteAction: 'view.action.execute',
	ExecuteFileAction: 'view.fileAction.execute'
} as const

export class ViewHostTarget {
	constructor(
		readonly hostType: string,
		readonly hostId: string
	) {}
}
