import type {
  ProjectSetupAssistant,
  ProjectSetupCreateInput,
  ProjectSetupPreview,
  XpertProjectTypeRef,
  XpertProjectTypeSummary
} from '@xpert-ai/contracts'
import { localizedText } from '../../electron/i18n/index.mjs'
import { getLocale } from '../i18n'

export type ProjectPreset = XpertProjectTypeRef & { sopKey: string }
export type ProjectChoice = Pick<
  XpertProjectTypeSummary,
  'applicationKey' | 'projectTypeKey' | 'title' | 'applicationTitle'
> & { general: boolean }
export type CreationDetails = {
  organizationId: string
  name: string
  description: string
  managementMode: 'simple' | 'advanced'
}
export type SetupOptions = {
  declared: boolean
  installations: {
    scope: 'personal' | 'organization'
    scenarios: {
      sopKey: string
      title: Record<string, string>
      entries: ProjectSetupAssistant[]
      targets: {
        contributionKey: string
        templateRef: string
        title: string | Record<string, string>
        version: string
      }[]
    }[]
  }[]
}
export const label = (value: unknown) => localizedText(value, getLocale())
export const typeKey = (type: XpertProjectTypeRef) => JSON.stringify([type.applicationKey, type.projectTypeKey])
export function confirmation(
  preview: ProjectSetupPreview | undefined,
  choice: ProjectSetupCreateInput['choice'] | undefined
) {
  if (
    !choice ||
    !preview?.previewDigest ||
    preview.issues.length ||
    !preview.launchAssistant ||
    !preview.initialPipeline?.expectedConfigurationDigest ||
    preview.initialPipeline.form.templateRef !== choice.templateRef ||
    preview.slots.some(
      (slot) => !slot.candidates.some((item) => item.appointmentId === preview.appointmentIds[slot.slot])
    )
  )
    return
  return {
    choice,
    appointmentIds: preview.appointmentIds,
    previewDigest: preview.previewDigest,
    initialSettings: preview.initialPipeline.settings
  }
}
