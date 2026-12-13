import { ResolveClientSecretPrincipalHandler } from './resolve-client-secret-principal.handler'
import { AssertUserXpertGrantHandler } from './assert-user-xpert-grant.handler'
import { FindThreadHandler } from './thread-find.handler'
import { SearchThreadsHandler } from './thread-search.handler'

export const QueryHandlers = [
    ResolveClientSecretPrincipalHandler,
    AssertUserXpertGrantHandler,
    FindThreadHandler,
    SearchThreadsHandler
]
