import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import WebSocket = require('ws')
import { hasWebSocketUpgradeRoute, registerWebSocketUpgradeRoutes } from '@xpert-ai/server-core'
import { SharedHttpIoAdapter } from './shared-http-io-adapter'

jest.mock(
  '@xpert-ai/server-core',
  () => jest.requireActual('../../../../packages/server/src/shared/http/websocket-upgrade-routes'),
  { virtual: true }
)

it('lets a raw gateway finish its handshake while Socket.IO serves its own path and closes unknown upgrades', async () => {
  const host = createServer()
  const rawGateway = new WebSocket.Server({ noServer: true })
  const path = '/test/raw-stream'
  const adapter = new SharedHttpIoAdapter(host)
  const io = adapter.createIOServer(0, { destroyUpgradeTimeout: 30 })
  const unregister = registerWebSocketUpgradeRoutes(host, [path], async (request, socket, head) => {
    if (request.url !== path) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    await delay(100)
    rawGateway.handleUpgrade(request, request.socket, head, (client) => client.send('raw stream ready'))
  })
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  const clients: WebSocket[] = []
  try {
    const address = host.address()
    if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
    const connect = (route: string) => {
      const ws = new WebSocket(`ws://127.0.0.1:${address.port}${route}`)
      clients.push(ws)
      return ws
    }
    const [frame] = await once(connect(path), 'message')
    expect(frame.toString()).toBe('raw stream ready')
    const [packet] = await once(connect('/socket.io/?EIO=4&transport=websocket'), 'message')
    expect(JSON.parse(packet.toString().slice(1))).toHaveProperty('sid')
    const [denied] = await once(connect(path + '?unexpected'), 'error')
    expect(denied.message).toMatch(/403/)
    const [unknown] = await once(connect(path + '/other'), 'error')
    expect(unknown.message).toMatch(/socket hang up/)
    unregister()
    const [released] = await once(connect(path), 'error')
    expect(released.message).toMatch(/socket hang up/)
  } finally {
    unregister()
    for (const ws of clients) ws.terminate()
    rawGateway.close()
    await io.close()
  }
})

it('keeps route ownership local to each server and rejects conflicting claims atomically', () => {
  const host = createServer()
  const otherHost = createServer()
  const release = registerWebSocketUpgradeRoutes(host, ['/a', '/b'], jest.fn())
  const releaseOther = registerWebSocketUpgradeRoutes(otherHost, ['/a'], jest.fn())
  expect(hasWebSocketUpgradeRoute(host, '/b')).toBe(true)
  expect(hasWebSocketUpgradeRoute(otherHost, '/b')).toBe(false)
  expect(() => registerWebSocketUpgradeRoutes(host, ['/c', '/b'], jest.fn())).toThrow('/b')
  expect(hasWebSocketUpgradeRoute(host, '/c')).toBe(false)
  release()
  const releaseNewOwner = registerWebSocketUpgradeRoutes(host, ['/a'], jest.fn())
  release()
  expect(hasWebSocketUpgradeRoute(host, '/a')).toBe(true)
  expect(hasWebSocketUpgradeRoute(host, '/b')).toBe(false)
  releaseNewOwner()
  expect(hasWebSocketUpgradeRoute(otherHost, '/a')).toBe(true)
  releaseOther()
})
