import { Module } from '@nestjs/common'
import { ActorTokenModule } from './actor-token.module'
import { ActorTokenRuntimeService } from './actor-token-runtime.service'

@Module({
	imports: [ActorTokenModule],
	providers: [ActorTokenRuntimeService],
	exports: [ActorTokenRuntimeService]
})
export class ActorTokenRuntimeModule {}
