import { type DynamicModule, Module, type ModuleMetadata, type Type } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { AuthorizationService, ResourcePolicyRegistry } from './authorization.service'
import type { ResourceAccessPolicy } from './model'
import { PolicySource } from './policy-source'

/** The host explicitly selects code providers. An optional source supplies data, never executable policies. */
@Module({})
export class AuthorizationModule {
	static forRoot(
		policies: Type<ResourceAccessPolicy>[],
		options: {
			imports?: ModuleMetadata['imports']
			source?: Type<PolicySource>
		} = {}
	): DynamicModule {
		return {
			module: AuthorizationModule,
			global: true,
			imports: options.imports,
			providers: [
				...policies,
				{
					provide: ResourcePolicyRegistry,
					inject: [Reflector, ...policies],
					useFactory: (reflector: Reflector, ...instances: ResourceAccessPolicy[]) =>
						new ResourcePolicyRegistry(reflector, instances)
				},
				...(options.source ? [{ provide: PolicySource, useClass: options.source }] : []),
				{
					provide: AuthorizationService,
					inject: options.source ? [ResourcePolicyRegistry, PolicySource] : [ResourcePolicyRegistry],
					useFactory: (registry: ResourcePolicyRegistry, source?: PolicySource) =>
						new AuthorizationService(registry, source)
				}
			],
			exports: [AuthorizationService]
		}
	}
}
