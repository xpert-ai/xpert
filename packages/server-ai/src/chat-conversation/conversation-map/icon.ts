import { builtinIcon } from '../../shared/icons/builtin-icons'
import type { IconDefinition } from '@xpert-ai/contracts'

// Self-contained host identity: one conversation branching into two replies on the shared 256-unit tile grid.
// Fixed identity colors are intentional: host menus cannot consume the Remote View's theme tokens.
export const CONVERSATION_MAP_ICON = {
    type: 'svg',
    alt: 'Conversation Map',
    value: builtinIcon('map')
} satisfies IconDefinition
