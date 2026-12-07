jest.mock('@xpert-ai/server-core', () => ({
    User: class {},
    CustomSmtp: class {},
    IntegrationService: class {},
    ResolveExecutionIdentityCommand: class {}
}))
jest.mock('../notification-delivery.utils', () => ({ digest: (value: unknown) => JSON.stringify(value) }))
import { createServer, type Server } from 'node:net'
import { randomUUID } from 'node:crypto'
import { CustomSmtp, User } from '@xpert-ai/server-core'
import { SmtpNotificationChannel } from './smtp-notification.channel'

it('delivers through a real local SMTP exchange using the verified user email and a stable Message-ID', async () => {
    const messages: string[] = []
    let server: Server
    server = createServer((socket) => {
        socket.write('220 localhost ESMTP\r\n')
        let pending = '',
            body = '',
            inData = false
        socket.on('data', (chunk) => {
            pending += chunk.toString()
            let end: number
            while ((end = pending.indexOf('\r\n')) >= 0) {
                const line = pending.slice(0, end)
                pending = pending.slice(end + 2)
                if (inData) {
                    if (line === '.') {
                        messages.push(body)
                        body = ''
                        inData = false
                        socket.write('250 queued\r\n')
                    } else body += line + '\r\n'
                } else if (line.startsWith('EHLO')) socket.write('250-localhost\r\n250 PIPELINING\r\n')
                else if (line === 'DATA') {
                    inData = true
                    socket.write('354 send data\r\n')
                } else if (line === 'QUIT') socket.end('221 bye\r\n')
                else socket.write('250 OK\r\n')
            }
        })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
        const address = server.address()
        if (!address || typeof address === 'string') throw new Error('missing SMTP listener')
        const user = { id: randomUUID(), email: 'reviewer@example.invalid', emailVerified: true }
        const smtp = {
            id: randomUUID(),
            updatedAt: new Date(),
            getSmtpTransporter: () => ({
                host: '127.0.0.1',
                port: address.port,
                secure: false,
                fromAddress: 'xpert@example.invalid'
            })
        }
        const findSmtp = jest.fn().mockResolvedValue(smtp)
        const db = {
            getRepository: (entity: unknown) => ({
                findOneBy: async () => (entity === User ? user : null),
                findOne: findSmtp
            })
        }
        const channels = new SmtpNotificationChannel(db as never)
        const scope = { tenantId: randomUUID(), organizationId: randomUUID(), userId: user.id }
        const target = await channels.resolve({ recipient: scope } as never, { smtpId: smtp.id })
        expect(target).not.toBeNull()
        const attempt = randomUUID()
        expect(
            (
                await target!.send(
                    { title: '视频方案审批', url: 'https://host.example/chat?notification=notice' },
                    attempt
                )
            ).status
        ).toBe('accepted')
        expect(messages).toHaveLength(1)
        expect(messages[0]).toContain('To: reviewer@example.invalid')
        expect(messages[0]).toContain(`Message-ID: <${attempt}@xpert-notifications>`)
        expect(messages[0]).toContain('https://host.example/chat?notification=3Dnotice')
        expect(findSmtp.mock.calls[0][0].where[0]).toMatchObject({
            tenantId: scope.tenantId,
            organizationId: scope.organizationId,
            id: smtp.id
        })
        user.emailVerified = false
        expect(await channels.resolve({ recipient: scope } as never, { smtpId: smtp.id })).toBeNull()
    } finally {
        await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
    }
})
