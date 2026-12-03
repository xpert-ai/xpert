import type { TAvatar } from '@xpert-ai/contracts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Keep portraits inside the plugin package and portable when its templates are exported.
const portrait = (name: string) =>
  ({
    url: `data:image/png;base64,${readFileSync(join(__dirname, 'avatars', name)).toString('base64')}`,
    background: 'transparent'
  }) satisfies TAvatar

export const leadAvatar = portrait('skill-engineering-lead-v1.png')
export const dailyAvatar = portrait('skill-assisted-work-v1.png')
