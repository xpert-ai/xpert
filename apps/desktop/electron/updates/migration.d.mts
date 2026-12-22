import type { UpdateState } from '../../src/update-types'
import type { t } from '../../src/i18n'

export function migrationPrompt(
  state: UpdateState | null,
  translate: typeof t
): { title: string; detail: string; button: string } | null
