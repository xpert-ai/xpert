import { IoAdapter } from '@nestjs/platform-socket.io'
import { hasWebSocketUpgradeRoute } from '@xpert-ai/server-core'
import { IncomingMessage, Server as HttpServer } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Server, ServerOptions } from 'socket.io'

type UpgradeListener = (request: IncomingMessage, socket: Duplex, head: Buffer) => void

/**
 * Shares Nest's HTTP server between Socket.IO and gateways that handle their own WebSocket upgrades.
 * Registered gateways authorize and complete or reject their own handshakes.
 * Engine.IO handles all other upgrade requests as usual.
 */
export class SharedHttpIoAdapter extends IoAdapter {
  constructor(private readonly host: HttpServer) {
    super(host)
  }

  override createIOServer(port: number, options?: Partial<ServerOptions>): Server {
    if (port !== 0) return super.createIOServer(port, options)
    const existing = new Set(this.host.rawListeners('upgrade'))
    const server = super.createIOServer(port, options)
    // Wrap only listeners installed by Engine.IO so its cleanup timer cannot close a socket
    // while the gateway that owns the route is still authorizing the request.
    for (const listener of this.host.rawListeners('upgrade') as UpgradeListener[]) {
      if (existing.has(listener)) continue
      this.host.off('upgrade', listener)
      this.host.on('upgrade', (request, socket, head) => {
        if (!hasWebSocketUpgradeRoute(this.host, request.url)) listener.call(this.host, request, socket, head)
      })
    }
    return server
  }
}
