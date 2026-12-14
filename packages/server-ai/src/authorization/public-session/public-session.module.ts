import { Module } from '@nestjs/common'
import { RedisModule, SecretTokenModule, UserModule } from '@xpert-ai/server-core'
import { PublicSessionRateLimitService } from './public-session-rate-limit.service'
import { PublicSessionService } from './public-session.service'

@Module({
    imports: [RedisModule, SecretTokenModule, UserModule],
    providers: [PublicSessionRateLimitService, PublicSessionService],
    exports: [PublicSessionService]
})
export class PublicSessionModule {}
