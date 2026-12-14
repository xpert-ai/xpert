import type { TMCPServer } from '@xpert-ai/contracts'

const credentialParam =
  /^(?:x?apikey|(?:access|refresh|id|auth|api)?token|(?:client)?secret|password|auth|authorization)$/

export function hasMcpUrlCredentials(value?: string): boolean {
  if (!value) return false
  if (/^https?:\/\/[^/?#]*@/i.test(value.trim())) return true
  const query = value.indexOf('?')
  if (query < 0) return false
  const params = new URLSearchParams(value.slice(query + 1).split('#', 1)[0])
  return Array.from(params.keys()).some((key) => credentialParam.test(key.trim().toLowerCase().replace(/[-_]/g, '')))
}

// OAuth setup only accepts credentials from the authorization draft, never caller-supplied headers.
export function mcpSetupServer(server: TMCPServer, ignored?: string[]): TMCPServer {
  if (server.auth?.type !== 'oauth' || !server.headers) return server
  const { headers, ...config } = server
  for (const key of Object.keys(headers)) ignored?.push(`headers.${key}`)
  return config
}
