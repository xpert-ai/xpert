import { Injectable, inject } from '@angular/core'
import { HttpClient } from '@angular/common/http'
import { firstValueFrom } from 'rxjs'
import type {
  AgentPipelineTemplateReference,
  PipelineTemplateVersion,
  PipelineTemplateProjects
} from '@xpert-ai/contracts'
import { API_PREFIX } from '../state/constants'

@Injectable({ providedIn: 'root' })
export class PipelineTemplateManagementService {
  private readonly http = inject(HttpClient)
  private readonly url = `${API_PREFIX}/agent-plugins/pipelines`
  list() {
    return firstValueFrom(this.http.get<PipelineTemplateVersion[]>(this.url))
  }
  projects() {
    return firstValueFrom(this.http.get<PipelineTemplateProjects>(`${this.url}/projects`))
  }
  file(reference: AgentPipelineTemplateReference, path: string) {
    return firstValueFrom(this.http.post<{ content: string; path: string }>(`${this.url}/file`, { reference, path }))
  }
  copy(input: { reference: AgentPipelineTemplateReference; projectId: string; xpertId: string; directory: string }) {
    return firstValueFrom(this.http.post<unknown>(`${this.url}/copy`, input))
  }
  action(
    action: 'validate' | 'publish' | 'publication',
    input: { projectId: string; xpertId: string; directory?: string; requestId?: string }
  ) {
    return firstValueFrom(this.http.post<unknown>(`${this.url}/${action}`, input))
  }
}
