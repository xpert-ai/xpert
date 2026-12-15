import { HttpClient, HttpParams } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import type { IMcpConsumerOAuthStatus } from '@xpert-ai/contracts'
import { API_MCP_CONSUMER_OAUTH } from '../constants/app.constants'

@Injectable({ providedIn: 'root' })
export class McpConsumerOAuthClientService {
  private readonly http = inject(HttpClient)

  beginDraft(workspaceId: string, input: { url: string; binding: 'user' | 'organization'; scopes?: string[] }) {
    return this.http.post<IMcpConsumerOAuthStatus & { toolsetId: string }>(
      `${API_MCP_CONSUMER_OAUTH}/draft/${encodeURIComponent(workspaceId)}`,
      input
    )
  }
  draftState(workspaceId: string, id: string) {
    return this.http.get<IMcpConsumerOAuthStatus>(
      `${API_MCP_CONSUMER_OAUTH}/draft/${encodeURIComponent(workspaceId)}/${encodeURIComponent(id)}/state`
    )
  }
  discard(workspaceId: string, id: string) {
    return this.http.delete(
      `${API_MCP_CONSUMER_OAUTH}/draft/${encodeURIComponent(workspaceId)}/${encodeURIComponent(id)}/discard`
    )
  }
  statusMe(workspaceId: string, toolsetId: string, serverName: string) {
    return this.http.get<IMcpConsumerOAuthStatus>(
      `${API_MCP_CONSUMER_OAUTH}/me/${encodeURIComponent(workspaceId)}/${encodeURIComponent(toolsetId)}/status`,
      { params: { serverName } }
    )
  }
  authorizeMe(workspaceId: string, toolsetId: string, serverName: string) {
    return this.http.post<IMcpConsumerOAuthStatus>(
      `${API_MCP_CONSUMER_OAUTH}/me/${encodeURIComponent(workspaceId)}/${encodeURIComponent(toolsetId)}/authorize`,
      { serverName }
    )
  }
  disconnectMe(workspaceId: string, toolsetId: string, serverName: string) {
    return this.http.delete<IMcpConsumerOAuthStatus>(
      `${API_MCP_CONSUMER_OAUTH}/me/${encodeURIComponent(workspaceId)}/${encodeURIComponent(toolsetId)}/disconnect`,
      { params: { serverName } }
    )
  }

  authorize(workspaceId: string, toolsetId: string, serverName: string) {
    return this.http.post<IMcpConsumerOAuthStatus>(
      `${API_MCP_CONSUMER_OAUTH}/${encodeURIComponent(workspaceId)}/${encodeURIComponent(toolsetId)}/authorize`,
      { serverName }
    )
  }

  status(workspaceId: string, toolsetId: string, serverName: string) {
    return this.http.get<IMcpConsumerOAuthStatus>(
      `${API_MCP_CONSUMER_OAUTH}/${encodeURIComponent(workspaceId)}/${encodeURIComponent(toolsetId)}/status`,
      { params: new HttpParams().set('serverName', serverName) }
    )
  }

  disconnect(workspaceId: string, toolsetId: string, serverName: string) {
    return this.http.delete<IMcpConsumerOAuthStatus>(
      `${API_MCP_CONSUMER_OAUTH}/${encodeURIComponent(workspaceId)}/${encodeURIComponent(toolsetId)}`,
      { params: new HttpParams().set('serverName', serverName) }
    )
  }
}
