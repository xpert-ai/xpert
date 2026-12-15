import { inject } from '@angular/core'
import { toObservable, toSignal } from '@angular/core/rxjs-interop'
import { XpI18nPipe } from '@xpert-ai/headless-ui'
import { IUser, IXpertWorkspace, XpertToolsetCategoryEnum, XpertTypeEnum } from '@xpert-ai/contracts'
import { catchError, combineLatest, forkJoin, map, Observable, of, startWith, switchMap } from 'rxjs'
import {
  injectPromptWorkflowAPI,
  injectSkillPackageAPI,
  injectXpertTableAPI,
  KnowledgebaseService,
  XpertConnectorService
} from '../../../../@core'
import { XpertWorkspaceHomeComponent } from '../home/home.component'
import { sortByUpdated, WorkspaceResource } from './resources'

function common(item: { id?: string; createdBy?: IUser; createdById?: string; updatedAt?: Date; createdAt?: Date }) {
  return {
    id: item.id,
    creator: item.createdBy,
    creatorId: item.createdById ?? item.createdBy?.id,
    updatedAt: item.updatedAt ?? item.createdAt
  }
}

function batch<T>(request: Observable<T>, read: (data: T) => WorkspaceResource[]) {
  return request.pipe(
    map((data) => ({ rows: read(data), failed: false })),
    catchError(() => of({ rows: [] as WorkspaceResource[], failed: true }))
  )
}

const blank = { id: '', rows: [] as WorkspaceResource[], failed: false, loading: true }

export function injectCatalog() {
  const home = inject(XpertWorkspaceHomeComponent)
  const knowledge = inject(KnowledgebaseService)
  const skills = injectSkillPackageAPI()
  const prompts = injectPromptWorkflowAPI()
  const tables = injectXpertTableAPI()
  const connectors = inject(XpertConnectorService)
  const i18n = new XpI18nPipe()
  const load = (workspace: IXpertWorkspace) => {
    const id = workspace.id
    const sources = [
      batch(
        home.xpertService.getAllByWorkspace(id, {
          where: { type: XpertTypeEnum.Agent, latest: true },
          relations: ['createdBy', 'tags', 'knowledgebase']
        }),
        ({ items }) =>
          items
            .filter((x) => x.latest && x.active !== false)
            .map((x) => ({
              ...common(x),
              section: 'xperts',
              name: x.title || x.name,
              description: x.description,
              avatar: x.avatar,
              tags: x.tags?.map((tag) => tag.name),
              published: !!x.publishAt
            }))
      ),
      batch(knowledge.getAllByWorkspace(id, { relations: ['createdBy'] }), ({ items }) =>
        items.map((item) => ({
          ...common(item),
          section: 'knowledges',
          name: item.name,
          description: item.description,
          avatar: item.avatar
        }))
      ),
      batch(
        forkJoin([
          home.toolsetService.getAllByWorkspace(id, { relations: ['createdBy', 'tags'] }),
          home.toolsetService.getProviders().pipe(catchError(() => of([])))
        ]),
        ([{ items }, providers]) =>
          items.flatMap((item): WorkspaceResource[] => {
            const section =
              item.category === XpertToolsetCategoryEnum.API
                ? 'custom'
                : item.category === XpertToolsetCategoryEnum.MCP
                  ? 'mcp'
                  : item.category === XpertToolsetCategoryEnum.BUILTIN &&
                      providers.some((provider) => !provider.not_implemented && provider.name === item.type)
                    ? 'builtin'
                    : null
            return section
              ? [
                  {
                    ...common(item),
                    section,
                    name: item.name,
                    description: item.description,
                    avatar: item.avatar,
                    tags: item.tags?.map((tag) => tag.name)
                  }
                ]
              : []
          })
      ),
      batch(skills.getAllByWorkspace(id, { relations: ['skillIndex', 'skillIndex.repository'] }), ({ items }) =>
        items.map((item) => ({
          ...common(item),
          section: 'skills',
          name: i18n.transform(item.metadata?.displayName) || item.name,
          description: i18n.transform(item.metadata?.summary) || i18n.transform(item.metadata?.description),
          tags: item.metadata?.tags
        }))
      ),
      batch(prompts.getAllByWorkspace(id), ({ items }) =>
        items
          .filter((item) => !item.archivedAt)
          .map((item) => ({
            ...common(item),
            section: 'prompt-workflows',
            name: item.label || item.name,
            description: item.description,
            tags: item.organizationTags?.map((tag) => tag.name),
            associatedXpertIds: item.associatedXpertIds
          }))
      ),
      batch(tables.getAll({ where: { workspaceId: id } }), ({ items }) =>
        items.map((item) => ({
          ...common(item),
          section: 'database',
          name: item.name,
          description: item.description
        }))
      )
    ]
    if (home.workspaceService.canManage(workspace)) {
      sources.push(
        batch(connectors.listBindings('workspace', id), (items) =>
          items.map((item) => ({
            id: item.id,
            section: 'connectors',
            name: item.provider
          }))
        )
      )
    }
    return forkJoin(sources).pipe(
      map((results) => ({
        id,
        loading: false,
        failed: results.some((result) => result.failed),
        rows: sortByUpdated(results.flatMap((result) => result.rows).filter((row) => !!row.id))
      })),
      startWith({ ...blank, id })
    )
  }
  return toSignal(
    combineLatest([toObservable(home.workspace), home.refresh$, home.xpertService.onRefresh()]).pipe(
      switchMap(([workspace]) => (workspace?.id ? load(workspace) : of(blank)))
    ),
    { initialValue: blank }
  )
}
