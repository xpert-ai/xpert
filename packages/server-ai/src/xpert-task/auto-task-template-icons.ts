// Built-in seed names and previously stored records share this compatibility map.
// Unknown names belong to callers and must remain unchanged.
export const AUTO_TASK_TEMPLATE_ICON_ALIASES: ReadonlyMap<string, string> = new Map([
    ['clipboard', 'huge-clipboard'],
    ['warning', 'huge-alert'],
    ['git-pull-request', 'huge-git-pull-request'],
    ['newspaper', 'huge-news'],
    ['notebook', 'huge-note'],
    ['check-square', 'huge-check-square'],
    ['scroll-text', 'huge-file-text'],
    ['activity', 'huge-activity'],
    ['inbox', 'huge-inbox'],
    ['siren', 'huge-alarm'],
    ['bug', 'huge-bug'],
    ['test-tube', 'huge-flask'],
    ['gauge', 'huge-speed'],
    ['package-search', 'huge-package-search'],
    ['package', 'huge-box'],
    ['book-open', 'huge-book-open'],
    ['sparkles', 'huge-sparkles'],
    ['zap', 'huge-energy']
])

export function builtinAutoTaskTemplateIcon(icon: string | null | undefined): string | null | undefined {
    return icon ? (AUTO_TASK_TEMPLATE_ICON_ALIASES.get(icon) ?? icon) : icon
}
