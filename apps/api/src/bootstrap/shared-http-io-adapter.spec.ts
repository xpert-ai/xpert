import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import WebSocket = require('ws')
import { SharedHttpIoAdapter } from './shared-http-io-adapter'

it('lets a raw gateway finish its handshake while Socket.IO serves its own path and closes unknown upgrades', async () => {
  const host = createServer()
  const rawGateway = new WebSocket.Server({ noServer: true })
  const path = '/test/raw-stream'
  const adapter = new SharedHttpIoAdapter(host, (url) => url === path)
  const io = adapter.createIOServer(0, { destroyUpgradeTimeout: 30 })
  host.on('upgrade', async (request, _socket, head) => {
    if (request.url !== path) return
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
    await once(connect('/unregistered'), 'error')
  } finally {
    for (const ws of clients) ws.terminate()
    rawGateway.close()
    await io.close()
  }
})
