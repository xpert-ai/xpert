import { Injectable, inject, NgZone } from '@angular/core'
import { observeConversationUnread } from './conversation-unread-observer'
import type { IChatConversationUnreadSnapshot } from '@xpert-ai/contracts'
import type { ChatConversationEntry } from '@xpert-ai/contracts'
import {
  API_PREFIX,
  IChatConversation,
  IChatMessage,
  IChatConversationReadState,
  IChatConversationUnreadXpertSummary,
  TChatConversationSidebarState,
  WorkbenchAssistantConversationResolution,
  IStorageFile,
  OrganizationBaseCrudService,
  PaginationParams,
  TFileDirectory,
  toHttpParams
} from '@cloud/app/@core/state'
import { Subject, switchMap, take, tap, timeout, Observable } from 'rxjs'
import { TFile } from '../types'
import { appendOrganizationIdQueryParam, createOptionalQueryParams } from './query-params'

@Injectable({ providedIn: 'root' })
export class ChatConversationService extends OrganizationBaseCrudService<IChatConversation> {
  readonly #zone = inject(NgZone)
  readonly #unreadRefresh = new Subject<void>()
  readonly unreadRefresh$ = this.#unreadRefresh.asObservable()
  readonly #sidebarRefresh = new Subject<{ xpertId: string; conversationId: string; deleted: boolean }>()
  readonly sidebarRefresh$ = this.#sidebarRefresh.asObservable()

  constructor() {
    super(API_PREFIX + '/chat-conversation')
  }

  override getById(
    id: string,
    options?: Parameters<OrganizationBaseCrudService<IChatConversation>['getById']>[1],
    organizationId?: string
  ) {
    // Detail queries accept one relation source; the generic CRUD serializer also adds data.relations.
    return this.httpClient.get<IChatConversation>(this.apiBaseUrl + '/' + id, {
      params: createOptionalQueryParams({
        $relations: JSON.stringify(options?.relations),
        $select: JSON.stringify(options?.select),
        organizationId
      })
    })
  }

  override getOneById(id: string, options?: PaginationParams<IChatConversation>, organizationId?: string) {
    return this.selectOrganizationId().pipe(switchMap(() => this.getById(id, options, organizationId)))
  }

  getMyInOrg(options?: PaginationParams<IChatConversation>, search?: string) {
    let params = toHttpParams(options)
    if (search) {
      params = params.append('search', search)
    }
    return this.selectOrganizationId().pipe(
      switchMap(() =>
        this.httpClient.get<{ items: IChatConversation[]; total: number }>(this.apiBaseUrl + '/my', {
          params
        })
      )
    )
  }

  getSidebarConversations(xpertId: string, take = 10, skip = 0, archived = false, search = '') {
    return this.selectOrganizationId().pipe(
      switchMap(() =>
        this.httpClient.get<{ items: IChatConversation[]; total: number }>(this.apiBaseUrl + '/my/sidebar', {
          params: createOptionalQueryParams({ xpertId, take, skip, archived, search: search.trim() || undefined })
        })
      )
    )
  }

  updateSidebarState(conversation: IChatConversation, patch: Partial<TChatConversationSidebarState>) {
    return this.httpClient
      .patch<TChatConversationSidebarState>(this.apiBaseUrl + `/${conversation.id}/sidebar`, patch)
      .pipe(tap(() => this.refreshSidebar(conversation)))
  }

  refreshSidebar(conversation: IChatConversation, deleted = false) {
    this.#sidebarRefresh.next({ xpertId: conversation.xpertId, conversationId: conversation.id, deleted })
    this.refreshUnread()
  }

  findAllByXpert(xpertId: string, options: PaginationParams<IChatConversation>) {
    return this.httpClient.get<{ items: IChatConversation[] }>(this.apiBaseUrl + `/xpert/${xpertId}`, {
      params: toHttpParams(options)
    })
  }

  getThreadState(id: string, organizationId?: string) {
    return this.httpClient.get<unknown>(this.apiBaseUrl + `/${id}/state`, {
      params: appendOrganizationIdQueryParam(null, organizationId)
    })
  }

  getByThreadId(threadId: string, organizationId?: string) {
    return this.httpClient.get<IChatConversation>(this.apiBaseUrl + '/by-thread', {
      params: createOptionalQueryParams({
        threadId,
        organizationId
      })
    })
  }

  /** Resolve authorized entry metadata before choosing the private/group ChatKit adapter. */
  getEntryByThreadId(threadId: string, organizationId?: string) {
    return this.httpClient.get<ChatConversationEntry>(this.apiBaseUrl + '/entry-by-thread', {
      params: createOptionalQueryParams({ threadId, organizationId })
    })
  }

  resolveWorkbenchNavigation(
    conversationId: string,
    requesterXpertId: string,
    organizationId?: string,
    anchor?: { threadId?: string; messageId?: string; projectId?: string } | null
  ) {
    return this.httpClient.get<WorkbenchAssistantConversationResolution>(
      this.apiBaseUrl + `/${conversationId}/workbench-navigation`,
      {
        params: createOptionalQueryParams({
          requesterXpertId,
          projectId: anchor?.projectId,
          threadId: anchor?.threadId,
          messageId: anchor?.messageId,
          organizationId
        })
      }
    )
  }

  getAttachments(id: string, organizationId?: string) {
    return this.httpClient.get<IStorageFile[]>(this.apiBaseUrl + `/${id}/attachments`, {
      params: appendOrganizationIdQueryParam(null, organizationId)
    })
  }

  getMessages(id: string, organizationId?: string) {
    return this.httpClient.get<{ items: IChatMessage[]; total: number }>(
      API_PREFIX + `/ai/conversations/${id}/messages`,
      {
        params: appendOrganizationIdQueryParam(null, organizationId)
      }
    )
  }

  searchMessages(
    id: string,
    options?: { threadId?: string; limit?: number; offset?: number },
    organizationId?: string
  ) {
    const threadId = options?.threadId?.trim()
    return this.httpClient.post<{ items: IChatMessage[]; total: number }>(
      API_PREFIX + `/ai/conversations/${id}/messages/search`,
      {
        ...(threadId ? { where: { threadId } } : {}),
        order: { createdAt: 'ASC' },
        ...(options?.limit != null ? { limit: options.limit } : {}),
        ...(options?.offset != null ? { offset: options.offset } : {})
      },
      {
        params: appendOrganizationIdQueryParam(null, organizationId)
      }
    )
  }

  cancelConversation(id: string, organizationId?: string) {
    return this.httpClient.post<{ canceledExecutionIds: string[] }>(
      this.apiBaseUrl + `/${id}/cancel`,
      {},
      {
        params: appendOrganizationIdQueryParam(null, organizationId)
      }
    )
  }

  getUnreadByXperts(xpertIds: string[], organizationId?: string) {
    return this.selectOrganizationId().pipe(
      // Poll callers need a finite request; the organization store itself never completes.
      take(1),
      switchMap(() =>
        this.httpClient.post<IChatConversationUnreadXpertSummary[]>(
          this.apiBaseUrl + '/unread/xperts',
          {
            xpertIds
          },
          {
            params: appendOrganizationIdQueryParam(null, organizationId)
          }
        )
      ),
      timeout(15_000)
    )
  }

  watchUnreadByXperts(xpertIds: string[]) {
    return this.selectOrganizationId().pipe(
      switchMap(
        () =>
          new Observable<IChatConversationUnreadXpertSummary[]>((subscriber) =>
            this.#zone.runOutsideAngular(() =>
              observeConversationUnread(
                (version) =>
                  this.httpClient
                    .post<IChatConversationUnreadSnapshot | null>(this.apiBaseUrl + '/unread/xperts/sync', {
                      xpertIds,
                      ...(version ? { version } : {})
                    })
                    .pipe(timeout(15_000)),
                this.unreadRefresh$
              ).subscribe(subscriber)
            )
          )
      )
    )
  }

  markRead(id: string, lastReadMessageId?: string | null, organizationId?: string) {
    return this.httpClient
      .post<IChatConversationReadState>(
        this.apiBaseUrl + `/${id}/read-state`,
        {
          ...(lastReadMessageId ? { lastReadMessageId } : {})
        },
        {
          params: appendOrganizationIdQueryParam(null, organizationId)
        }
      )
      .pipe(tap(() => this.#unreadRefresh.next()))
  }

  refreshUnread() {
    this.#unreadRefresh.next()
  }

  // Files

  getFiles(id: string, path = '', organizationId?: string) {
    return this.httpClient.get<TFileDirectory[]>(this.apiBaseUrl + `/${id}/files`, {
      params: createOptionalQueryParams({
        path,
        organizationId
      })
    })
  }

  getFile(id: string, path: string, organizationId?: string, fileAssetId?: string, metadataOnly?: boolean) {
    return this.httpClient.get<TFile>(this.apiBaseUrl + `/${id}/file`, {
      params: createOptionalQueryParams({
        path,
        organizationId,
        fileAssetId,
        metadataOnly
      })
    })
  }

  downloadFile(id: string, path: string, organizationId?: string) {
    return this.httpClient.get(this.apiBaseUrl + `/${id}/file/download`, {
      params: createOptionalQueryParams({
        path,
        organizationId
      }),
      responseType: 'blob'
    })
  }

  saveFile(id: string, path: string, content: string, organizationId?: string) {
    return this.httpClient.put<TFile>(
      this.apiBaseUrl + `/${id}/file`,
      {
        path,
        content
      },
      {
        params: appendOrganizationIdQueryParam(null, organizationId)
      }
    )
  }

  uploadFile(id: string, file: File, path = '', organizationId?: string) {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('path', path)
    return this.httpClient.post<TFile>(this.apiBaseUrl + `/${id}/file/upload`, formData, {
      params: appendOrganizationIdQueryParam(null, organizationId)
    })
  }

  saveBinaryFile(id: string, path: string, file: Blob, organizationId?: string) {
    const separator = path.lastIndexOf('/')
    const name = path.slice(separator + 1)
    const folder = separator < 0 ? '' : path.slice(0, separator)
    return this.uploadFile(id, new File([file], name, { type: file.type }), folder, organizationId)
  }

  deleteFile(id: string, filePath: string, organizationId?: string) {
    return this.httpClient.delete<void>(this.apiBaseUrl + `/${id}/file`, {
      params: createOptionalQueryParams({
        path: filePath,
        organizationId
      })
    })
  }
}
