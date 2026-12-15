import { ConflictException } from '@nestjs/common'
import { t } from 'i18next'
import type { IXpertToolset } from '@xpert-ai/contracts'
import type { McpConsumerTool } from '../tools/mcp-consumer-tool-schema'
import { fingerprint, targetFingerprint, toolFingerprint } from './fingerprint'

export type Observation = { name: string; server: string; tool: McpConsumerTool }
type ToolVersion = { hash: string | null; explicit: boolean }
export type Snapshot = {
    target: string
    tools: Record<string, ToolVersion>
    upgradedAt?: string
    upgradedById?: string
}

export function upgradeConflict() {
    return new ConflictException(
        t('server-ai:Error.McpUpgradeChanged', {
            defaultValue: 'MCP tools changed. Refresh the service and try again.'
        })
    )
}

export function compareCapabilities(item: IXpertToolset, saved: Snapshot | undefined, observations: Observation[]) {
    const target = targetFingerprint(item)
    const previous = new Map(Object.entries(saved?.tools ?? {}))
    const known = new Map((item.tools ?? []).map((tool) => [tool.name, tool]))
    // Existing bindings keep their original scope. New tools always require explicit selection.
    const requiresExplicit = (name: string) => previous.get(name)?.explicit ?? (!!saved || !known.has(name))
    const versions = new Map<string, ToolVersion>()
    const changes: Array<{
        name: string
        kind: 'added' | 'changed' | 'missing'
        explicit: boolean
        before?: object
        after?: object
        description?: string
        readOnly?: boolean
    }> = []
    const updates: Observation[] = []
    for (const observation of observations) {
        const { name, server, tool } = observation
        if (versions.has(name)) throw upgradeConflict()
        const hash = fingerprint([target, toolFingerprint(server, tool)])
        const old = known.get(name)
        const explicit = requiresExplicit(name)
        versions.set(name, { hash, explicit })
        if (
            old &&
            (saved
                ? previous.get(name)?.hash === hash
                : old.schema &&
                  fingerprint(old.schema) === fingerprint(tool.inputSchema) &&
                  (old.description ?? '') === (tool.description ?? ''))
        )
            continue
        const added = !previous.has(name) && explicit
        updates.push(observation)
        changes.push({
            name,
            explicit,
            kind: added ? 'added' : 'changed',
            before: added ? undefined : old?.schema,
            after: tool.inputSchema,
            description: tool.description,
            readOnly: tool.annotations?.readOnlyHint === true && !tool.annotations.destructiveHint
        })
    }
    // Keep local rows and their settings so a returning service can restore the same bindings.
    for (const name of new Set([...known.keys(), ...previous.keys()])) {
        if (versions.has(name)) continue
        const explicit = requiresExplicit(name)
        versions.set(name, { hash: null, explicit })
        if (previous.get(name)?.hash !== null)
            changes.push({ name, kind: 'missing', explicit, before: known.get(name)?.schema })
    }
    const snapshot: Snapshot = { target, tools: Object.fromEntries(versions) }
    return { snapshot, changes, updates }
}

export function matchesToolVersion(snapshot: Snapshot, name: string, target: string, digest: unknown) {
    return (
        typeof digest === 'string' &&
        target === snapshot.target &&
        Object.prototype.hasOwnProperty.call(snapshot.tools, name) &&
        snapshot.tools[name].hash === fingerprint([target, digest])
    )
}
