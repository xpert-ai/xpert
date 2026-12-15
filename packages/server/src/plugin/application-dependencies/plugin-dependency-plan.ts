import { dependencyMessage } from './dependency-errors'
// Resolve the entire reachable graph before activation. Existing versions are never silently replaced.
import { BadRequestException } from '@nestjs/common'
import type { PluginDependency, PluginLevel } from '@xpert-ai/contracts'
import { Range, satisfies, validRange } from 'semver'
import { z } from 'zod/v3'

export const pluginDependenciesSchema = z
	.array(
		z
			.object({
				pluginName: z.string().regex(/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/),
				version: z
					.string()
					.refine((value) => !!validRange(value), 'Expected a semantic version range')
					.optional()
			})
			.strict()
	)
	.max(64)

export function parsePluginDependencies(value: unknown): PluginDependency[] {
	return pluginDependenciesSchema.parse(value).map((item) => ({ pluginName: item.pluginName, version: item.version }))
}

export interface DependencyCandidate {
	pluginName: string
	version: string
	level: PluginLevel
	installed: boolean
	ready: boolean
	dependencies: PluginDependency[]
}

export function satisfiesPluginDependency(
	{ version, installed }: Pick<DependencyCandidate, 'version' | 'installed'>,
	range: string
) {
	// An unconstrained dependency can reuse an installed prerelease, never opt into a new one.
	return satisfies(version, range, { includePrerelease: installed && range === '*' })
}

export function dependencyRange(ranges: string[]) {
	let alternatives = ['']
	for (const range of ranges) {
		alternatives = alternatives.flatMap((left) =>
			new Range(range).set.map((set) => [left, ...set.map((part) => part.value)].filter(Boolean).join(' '))
		)
		if (alternatives.length > 128) throw new BadRequestException(dependencyMessage('Complex'))
	}
	// Semver also normalizes explicit stable-only ranges such as >=0.0.0 to an empty comparator.
	return alternatives.join(' || ') || ranges.find((range) => range.trim() !== '*') || '*'
}

export async function resolvePluginDependencyPlan(
	root: string,
	read: (name: string, range: string) => Promise<DependencyCandidate>
): Promise<DependencyCandidate[]> {
	let selected = new Map<string, DependencyCandidate>()
	for (let round = 0; round < 64; round++) {
		const constraints = new Map<string, string[]>([[root, ['*']]])
		const expanded = new Set<string>()
		const walk = (name: string, path: string[]) => {
			if (path.includes(name))
				throw new BadRequestException(dependencyMessage('Cycle', { path: [...path, name].join(' → ') }))
			if (expanded.has(name)) return
			expanded.add(name)
			for (const dependency of selected.get(name)?.dependencies ?? []) {
				const ranges = constraints.get(dependency.pluginName) ?? []
				ranges.push(dependency.version ?? '*')
				constraints.set(dependency.pluginName, ranges)
				if (constraints.size > 64) throw new BadRequestException(dependencyMessage('Limit'))
				walk(dependency.pluginName, [...path, name])
			}
		}
		walk(root, [])
		const next = new Map<string, DependencyCandidate>()
		for (const [name, ranges] of constraints) {
			const range = dependencyRange(ranges)
			const candidate = selected.get(name)
			const resolved =
				candidate && satisfiesPluginDependency(candidate, range) ? candidate : await read(name, range)
			if (!satisfiesPluginDependency(resolved, range)) {
				throw new BadRequestException(
					dependencyMessage('Conflict', { pluginName: name, version: resolved.version, range })
				)
			}
			next.set(name, resolved)
		}
		const stable = next.size === selected.size && [...next].every(([name, item]) => selected.get(name) === item)
		selected = next
		if (!stable) continue
		const ordered: DependencyCandidate[] = []
		const visited = new Set<string>()
		const order = (name: string) => {
			if (visited.has(name)) return
			visited.add(name)
			const item = selected.get(name)!
			for (const dependency of item.dependencies) order(dependency.pluginName)
			ordered.push(item)
		}
		order(root)
		return ordered
	}
	throw new BadRequestException(dependencyMessage('Unresolved'))
}
