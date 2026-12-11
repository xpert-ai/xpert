import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem
} from '@xpert-ai/shadcn-ui'
import { SlidersHorizontal } from '@/icons/hugeicons'
import { t } from '../i18n'
import type { ProjectDirectoryPreferences } from './project-directory-model'

export function ProjectDirectorySettings({
  value,
  disabled,
  onChange
}: {
  value: ProjectDirectoryPreferences
  disabled: boolean
  onChange: (value: ProjectDirectoryPreferences) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className="size-(--desktop-control-size) shrink-0"
          disabled={disabled}
          aria-label={t('Project list settings')}
          title={t('Project list settings')}
        >
          <SlidersHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>{t('Project display')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={value.display}
          onValueChange={(display) => {
            if (display === 'grouped' || display === 'merged') onChange({ ...value, display })
          }}
        >
          <DropdownMenuRadioItem value="grouped">{t('Group by project type')}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="merged">{t('Merged list')}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t('Project sort order')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={value.sort}
          onValueChange={(sort) => {
            if (sort === 'updated' || sort === 'manual') onChange({ ...value, sort })
          }}
        >
          <DropdownMenuRadioItem value="updated">{t('Recently updated')}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="manual">{t('Manual order')}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
