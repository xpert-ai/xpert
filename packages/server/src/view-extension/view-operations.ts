/** Protocol actions. Resource policies opt in to each operation independently. */
export const ViewOperations = {
	ListSlot: 'view.slot.list',
	ReadData: 'view.data.read',
	ReadManifest: 'view.manifest.read',
	ReadEntry: 'view.entry.read',
	ReadLocalDraftBinding: 'view.localDraftBinding.read',
	ReadParameterOptions: 'view.parameterOptions.read',
	ExecuteAction: 'view.action.execute',
	ExecuteFileAction: 'view.fileAction.execute'
} as const
