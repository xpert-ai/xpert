import { Test, type TestingModule } from '@nestjs/testing'
import { AuthorizationModule, AuthorizationService } from '@xpert-ai/server-core'
import { ProjectPolicy } from './project.policy'

/** Exercise the registered project policy even for manually constructed services. */
export let projectAuthorization: AuthorizationService
let app: TestingModule
beforeAll(async () => {
    app = await Test.createTestingModule({ imports: [AuthorizationModule.forRoot([ProjectPolicy])] }).compile()
    projectAuthorization = app.get(AuthorizationService)
})
afterAll(async () => app?.close())
