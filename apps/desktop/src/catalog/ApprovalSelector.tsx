import { Button } from '@xpert-ai/shadcn-ui'
import { X } from '@/icons/hugeicons'
import { approvalChoices, approvalChoiceKeys, approvalFromChoices, type ApprovalRule } from '@xpert-ai/contracts'
import { CatalogCombobox } from '../CatalogCombobox'
import type { OrganizationSettingsForm, OrganizationSetupField } from '../catalog-types'
import { t } from '../i18n'

export function ApprovalSelector({
  field,
  form,
  value,
  disabled,
  onChange
}: {
  field: Extract<OrganizationSetupField, { kind: 'approvers' }>
  form: OrganizationSettingsForm
  value?: ApprovalRule
  disabled: boolean
  onChange: (rule: ApprovalRule) => void
}) {
  const keys = approvalChoiceKeys(value)
  const types = {
    userIds: t('Organization members'),
    groupIds: t('Organization groups'),
    projectRoles: t('Project roles')
  }
  const roles: Record<string, string> = {
    owner: t('Project owner'),
    manager: t('Project manager'),
    editor: t('Project editor')
  }
  const options = approvalChoices(form.users, form.groups ?? [], field.projectRoles).map((choice) => ({
    id: choice.key,
    name: types[choice.kind] + ' · ' + (choice.kind === 'projectRoles' ? roles[choice.label] : choice.label)
  }))
  const selected = new Map(options.map((option) => [option.id, option.name]))
  const available = options.filter((option) => !keys.includes(option.id))
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{field.label}</legend>
      <CatalogCombobox
        label={t('Select approvers')}
        searchLabel={t('Search members, groups or roles')}
        value=""
        items={available}
        disabled={disabled || !available.length}
        onChange={(id) => onChange(approvalFromChoices([...keys, id]))}
      />
      <div className="flex flex-wrap gap-1">
        {keys.map((key) => (
          <Button
            key={key}
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={() => onChange(approvalFromChoices(keys.filter((id) => id !== key)))}
          >
            {selected.get(key) ?? t('Unavailable selection')}
            <X aria-hidden="true" className="size-3" />
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {keys.length
          ? t('Group members and project roles are resolved when approval is due.')
          : t('Select an approver for this node.')}
      </p>
    </fieldset>
  )
}
