import type { TAvatar } from '@xpert-ai/contracts'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Keep portraits inside the plugin package and portable when its templates are exported.
const portrait = (name: string) =>
  ({
    url: `data:image/png;base64,${readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'avatars', name)).toString('base64')}`,
    background: 'transparent'
  }) satisfies TAvatar

export const leadAvatar = portrait('skill-engineering-lead-v1.png')
export const dailyAvatar = portrait('skill-assisted-work-v1.png')
