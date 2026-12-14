import { type IXpertWorkspace, XpertTypeEnum } from '@xpert-ai/contracts'
import type { BlankXpertDialogData } from './blank-wizard-data'

export const BLANK_XPERT_WORKFLOW_MODE = 'workflow' as const

export type BlankXpertMode = XpertTypeEnum.Agent | XpertTypeEnum.Knowledge | typeof BLANK_XPERT_WORKFLOW_MODE
export type BlankXpertCompletionMode = 'create' | 'publish'

export function blankAssistantDialogConfig(workspace: IXpertWorkspace | null) {
  return {
    backdropClass: 'backdrop-blur-xs-black',
    panelClass: 'xp-overlay-pane-dialog',
    width: '600px',
    maxWidth: 'calc(100vw - 32px)',
    disableClose: true,
    data: { workspace, type: XpertTypeEnum.Agent, completionMode: 'create' } satisfies BlankXpertDialogData
  }
}

const DEFAULT_AVAILABLE_MODES: BlankXpertMode[] = [
  XpertTypeEnum.Agent,
  BLANK_XPERT_WORKFLOW_MODE,
  XpertTypeEnum.Knowledge
]

export function getBlankWizardAvailableModes(
  type?: XpertTypeEnum | null,
  allowedModes?: BlankXpertMode[] | null
): BlankXpertMode[] {
  if (!allowedModes?.length) {
    return type === XpertTypeEnum.Knowledge ? [...DEFAULT_AVAILABLE_MODES] : [XpertTypeEnum.Agent]
  }
  const allowed = new Set(allowedModes)
  return DEFAULT_AVAILABLE_MODES.filter((mode) => allowed.has(mode))
}

export function getBlankWizardDefaultMode(
  type?: XpertTypeEnum | null,
  allowedModes?: BlankXpertMode[] | null
): BlankXpertMode {
  const availableModes = getBlankWizardAvailableModes(type, allowedModes)
  if (type === XpertTypeEnum.Knowledge && availableModes.includes(XpertTypeEnum.Knowledge)) {
    return XpertTypeEnum.Knowledge
  }
  if (type === XpertTypeEnum.Agent && availableModes.includes(XpertTypeEnum.Agent)) {
    return XpertTypeEnum.Agent
  }

  return availableModes[0] ?? XpertTypeEnum.Agent
}

export function isBlankWizardModeDisabled(
  mode: BlankXpertMode,
  type?: XpertTypeEnum | null,
  allowedModes?: BlankXpertMode[] | null
): boolean {
  return !getBlankWizardAvailableModes(type, allowedModes).includes(mode)
}

export function getBlankWizardPersistedType(mode: BlankXpertMode): XpertTypeEnum {
  return mode === BLANK_XPERT_WORKFLOW_MODE ? XpertTypeEnum.Agent : mode
}

export function shouldHideBlankWizardPrimaryAgent(mode: BlankXpertMode): boolean {
  return mode !== XpertTypeEnum.Agent
}

export function shouldInitializeBlankWizardDraft(
  _mode: BlankXpertMode,
  _hasAgentAdvancedSelections: boolean,
  _completionMode: BlankXpertCompletionMode = 'create'
): boolean {
  // Keep blank-create entrypoints aligned with template/import flows by always
  // persisting an initial Studio draft before handing control back to the UI.
  return true
}
