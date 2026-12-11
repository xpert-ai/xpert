import { HttpContextToken } from '@angular/common/http'

/** Request tenant scope without changing the active organization in the UI. */
export const TENANT_SCOPE_REQUEST = new HttpContextToken<boolean>(() => false)

/** Keep the current access token; let the caller handle authentication failure without refresh or retry. */
export const SKIP_AUTH_REFRESH = new HttpContextToken<boolean>(() => false)
