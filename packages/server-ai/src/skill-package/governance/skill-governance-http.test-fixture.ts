import type { INestApplication } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { PassportStrategy } from '@nestjs/passport'
import { AuthGuard, PluginScopeGuard } from '@xpert-ai/server-core'
import type { IncomingMessage } from 'node:http'
import { Strategy } from 'passport'

/** Exercise the real global guards with deterministic credentials; never override a controller guard. */
export function installGovernanceTestAuthentication(app: INestApplication) {
    const attempts: string[] = []
    class FixtureStrategy extends Strategy {
        constructor(private readonly family: 'jwt' | 'basic') {
            super()
        }
        authenticate(request: IncomingMessage) {
            attempts.push(this.family)
            const expected = this.family === 'jwt' ? 'Bearer fixture' : 'Basic fixture'
            if (request.headers.authorization === expected) this.success({ id: 'fixture-user' })
            else this.fail(401)
        }
    }
    for (const family of ['jwt', 'basic'] as const) {
        class RegisteredStrategy extends PassportStrategy(FixtureStrategy, family) {
            validate() {
                return { id: 'fixture-user' }
            }
        }
        new RegisteredStrategy(family)
    }
    const reflector = app.get(Reflector)
    app.useGlobalGuards(new AuthGuard(reflector), new PluginScopeGuard(reflector))
    return attempts
}
