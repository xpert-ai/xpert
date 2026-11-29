import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'

type UpgradeHandler = (request: IncomingMessage, socket: Duplex, head: Buffer) => void

// A path belongs to a raw gateway only while its listener is attached to this HTTP server.
// Match the path exactly and leave the original URL (including the query) for gateway authorization.
const routesByServer = new WeakMap<Server, Map<string, UpgradeHandler>>()

function requestPath(url = '') {
	return url.split('?', 1)[0]
}

export function hasWebSocketUpgradeRoute(server: Server, url?: string): boolean {
	return routesByServer.get(server)?.has(requestPath(url)) ?? false
}

/** Claims exact paths for a gateway and returns a function to release this registration. */
export function registerWebSocketUpgradeRoutes(server: Server, paths: readonly string[], handle: UpgradeHandler) {
	const routes = routesByServer.get(server) ?? new Map<string, UpgradeHandler>()
	const ownedPaths = [...paths]
	for (const path of ownedPaths) {
		if (routes.has(path)) throw new Error(`WebSocket upgrade route already registered: ${path}`)
	}
	const listener: UpgradeHandler = (request, socket, head) => {
		if (routes.get(requestPath(request.url)) === listener) handle(request, socket, head)
	}
	for (const path of ownedPaths) routes.set(path, listener)
	routesByServer.set(server, routes)
	server.on('upgrade', listener)

	return () => {
		server.off('upgrade', listener)
		for (const path of ownedPaths) {
			if (routes.get(path) === listener) routes.delete(path)
		}
	}
}
