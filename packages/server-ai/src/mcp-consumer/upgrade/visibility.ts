export function normalizeMcpConsumerToolVisibility(tool: object): Array<'model' | 'app'> {
    const meta = Reflect.get(tool, '_meta')
    const ui = typeof meta === 'object' && meta !== null && !Array.isArray(meta) ? Reflect.get(meta, 'ui') : undefined
    const visibility =
        typeof ui === 'object' && ui !== null && !Array.isArray(ui) ? Reflect.get(ui, 'visibility') : undefined
    if (!Array.isArray(visibility)) return ['model', 'app']
    const normalized = visibility.filter((item): item is 'model' | 'app' => item === 'model' || item === 'app')
    return normalized.length ? [...new Set(normalized)] : ['model', 'app']
}
