import { TestBed } from '@angular/core/testing'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import {
  FEEDBACK_LEARNING_STRATEGY,
  evidenceDrivenStrategy,
  type DatasetSnapshot,
  type EvaluationRun,
  type EvolutionCandidate,
  type EvolutionChange,
  type ReleasePackage,
  type EvolutionLifecycleRecord
} from '@xpert-ai/contracts'
import { of, Subject, throwError } from 'rxjs'
import english from '../../../assets/i18n/en.json'
import { AgentEvolutionApiService } from './agent-evolution-api.service'
import { AgentEvolutionFacade } from './agent-evolution.facade'

const mockToast = { error: jest.fn(), info: jest.fn() }
jest.mock('@cloud/app/@core', () => ({
  injectToastr: () => mockToast,
  getErrorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error))
}))

const change: EvolutionChange = {
  contractVersion: 3,
  changeId: 'change-auto',
  requestId: 'request-auto',
  targetId: 'model',
  strategy: {
    definition: evidenceDrivenStrategy({ version: '1', evidenceKinds: ['document'], requiredChecks: [] }),
    riskLevel: 'R1',
    hash: 'strategy',
    providerKey: 'model',
    providerVersion: '1'
  },
  sourceKind: 'business_evidence',
  learningEventIds: [],
  candidateInput: {},
  datasetSnapshotIds: {},
  stages: [],
  scope: { type: 'organization', key: 'org' },
  baseline: { resourceId: 'model', version: '1', hash: 'baseline' },
  evidence: [],
  evidenceHash: 'evidence',
  status: 'pending_approval',
  createdBy: 'reviewer',
  createdAt: '2026-09-01',
  updatedAt: '2026-09-01',
  candidate: {
    artifact: { uri: 'model://draft', hash: 'candidate', schemaVersion: '1' },
    baseline: { resourceId: 'model', version: '1', hash: 'baseline' },
    summary: 'Add automotive motor color',
    changes: [],
    warnings: []
  },
  evaluation: {
    runId: 'evaluation',
    candidateHash: 'candidate',
    baselineHash: 'baseline',
    evidenceHash: 'evidence',
    datasetVersion: '1',
    datasetHash: 'dataset',
    checks: [],
    readiness: [],
    passed: true,
    completedAt: '2026-09-01'
  }
}
const record = (status: string): EvolutionLifecycleRecord => ({
  id: change.changeId,
  targetId: change.targetId,
  title: 'Automotive model',
  scope: change.scope,
  baseline: change.baseline,
  phase: 'publication',
  status,
  strategy: change.strategy,
  stages: [],
  sourceKind: change.sourceKind,
  publicationStatus: status === 'published' ? 'published' : 'review',
  effectStatus: 'pending',
  approvals: [],
  createdAt: change.createdAt,
  updatedAt: change.updatedAt,
  capabilities: { stagedRollout: false, evaluate: false, decide: false, publish: status === 'approved' }
})

let facade: AgentEvolutionFacade
let api: {
  evaluateChange: jest.Mock
  decideChange: jest.Mock
  publishChange: jest.Mock
  listChanges: jest.Mock
  listLifecycleRecords: jest.Mock
  getJob: jest.Mock
}
beforeEach(() => {
  jest.clearAllMocks()
  api = {
    evaluateChange: jest.fn(),
    decideChange: jest.fn(() => of(record('approved'))),
    publishChange: jest.fn(() => of(record('published'))),
    listChanges: jest.fn(() => of([change])),
    listLifecycleRecords: jest.fn(() => of({ items: [record('pending_approval')], total: 1 })),
    getJob: jest.fn()
  }
  TestBed.configureTestingModule({
    imports: [TranslateModule.forRoot()],
    providers: [{ provide: AgentEvolutionApiService, useValue: api }]
  })
  const translate = TestBed.inject(TranslateService)
  translate.setTranslation('en', english)
  translate.use('en')
  facade = TestBed.inject(AgentEvolutionFacade)
  jest.spyOn(facade, 'load').mockResolvedValue(null)
})

it('approves the displayed checked draft before publishing that same change', async () => {
  const result = await facade.approveAndPublishChange(change, ' Verified source ')
  expect(api.decideChange).toHaveBeenCalledWith('change-auto', {
    candidateHash: 'candidate',
    evaluationRunId: 'evaluation',
    decision: 'approved',
    reason: 'Verified source'
  })
  expect(api.publishChange).toHaveBeenCalledWith('change-auto')
  expect(api.decideChange.mock.invocationCallOrder[0]).toBeLessThan(api.publishChange.mock.invocationCallOrder[0])
  expect(result?.status).toBe('published')
  expect(facade.load).toHaveBeenCalledWith({ silent: true })
  expect(facade.mutating()).toBe(false)
})

it('does not publish when approval is rejected by the server', async () => {
  api.decideChange.mockReturnValue(throwError(() => new Error('tests_must_pass')))
  expect(await facade.approveAndPublishChange(change, 'Verified')).toBeNull()
  expect(api.publishChange).not.toHaveBeenCalled()
  expect(facade.error()).toContain('tests_must_pass')
})

it('waits for the remaining reviewers instead of bypassing the approval gate', async () => {
  api.decideChange.mockReturnValue(of(record('pending_approval')))
  expect((await facade.approveAndPublishChange(change, 'Verified'))?.status).toBe('pending_approval')
  expect(api.publishChange).not.toHaveBeenCalled()
  expect(mockToast.info).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'XP.AgentEvolution.ApprovalRecordedPending' })
  )
})

it('retains approval on publication failure and retries publication without another decision', async () => {
  api.publishChange.mockReturnValueOnce(throwError(() => new Error('reference_dataset_stale')))
  expect(await facade.approveAndPublishChange(change, 'Verified')).toBeNull()
  expect(facade.error()).toContain('Approval is recorded')
  expect(facade.error()).toContain('reference_dataset_stale')
  expect(facade.load).toHaveBeenCalled()
  expect((await facade.publishApprovedChange({ ...change, status: 'publishing' }))?.status).toBe('published')
  expect(api.decideChange).toHaveBeenCalledTimes(1)
  expect(api.publishChange).toHaveBeenCalledTimes(2)
})

it('prevents duplicate approval and publication while the operation is in progress', async () => {
  const response = new Subject<EvolutionLifecycleRecord>()
  api.decideChange.mockReturnValue(response)
  const first = facade.approveAndPublishChange(change, 'Verified')
  expect(facade.mutating()).toBe(true)
  expect(await facade.approveAndPublishChange(change, 'Verified')).toBeNull()
  expect(await facade.publishApprovedChange({ ...change, status: 'approved' })).toBeNull()
  expect(api.publishChange).not.toHaveBeenCalled()
  response.next(record('approved'))
  await first
  expect(api.decideChange).toHaveBeenCalledTimes(1)
  expect(api.publishChange).toHaveBeenCalledTimes(1)
})

it('does not publish into a changed organization context after approval returns', async () => {
  const response = new Subject<EvolutionLifecycleRecord>()
  api.decideChange.mockReturnValue(response)
  const pending = facade.approveAndPublishChange(change, 'Verified')
  facade.resetScopeContext()
  response.next(record('approved'))
  await pending
  expect(api.publishChange).not.toHaveBeenCalled()
})

it('does not combine staged rollout, incomplete drafts, failed checks or empty review reasons', async () => {
  for (const item of [
    { ...change, strategy: { ...change.strategy, definition: FEEDBACK_LEARNING_STRATEGY } },
    { ...change, candidate: undefined },
    { ...change, evaluation: { ...change.evaluation!, passed: false } },
    { ...change, status: 'test_failed' as const }
  ])
    expect(await facade.approveAndPublishChange(item, 'Verified')).toBeNull()
  expect(await facade.approveAndPublishChange(change, ' ')).toBeNull()
  expect(api.decideChange).not.toHaveBeenCalled()
  expect(api.publishChange).not.toHaveBeenCalled()
})

it('refreshes lifecycle selection and detail stages together with changes and the active job', async () => {
  const preparing = { ...change, status: 'preparing' as const, candidate: undefined, evaluation: undefined }
  const running = { ...record('preparing'), stages: [{ key: 'candidate' as const, status: 'running' as const }] }
  const added = { ...change, changeId: 'new-change' }
  const addedRecord = { ...record('pending_approval'), id: added.changeId }
  const job = { jobId: 'job', jobType: 'change_preparation' as const, status: 'running' as const, createdAt: '' }
  facade.changes.set([preparing])
  facade.lifecycleRecords.set([{ ...running, stages: [{ key: 'candidate', status: 'pending' }] }])
  facade.activeJob.set(job)
  api.listChanges.mockReturnValue(of([preparing, added]))
  api.listLifecycleRecords.mockReturnValue(of({ items: [running, addedRecord], total: 2 }))
  api.getJob.mockReturnValue(of({ ...job, status: 'completed' }))

  await facade.refreshChanges()

  expect(facade.contextLifecycleRecords()).toEqual([running, addedRecord])
  expect(facade.contextChanges()).toEqual([preparing, added])
  expect(facade.activeJob()?.status).toBe('completed')
})

it('keeps the previous change and lifecycle snapshot if a refresh request fails', async () => {
  facade.changes.set([change])
  facade.lifecycleRecords.set([record('pending_approval')])
  api.listChanges.mockReturnValue(of([{ ...change, status: 'published' }]))
  api.listLifecycleRecords.mockReturnValue(throwError(() => new Error('lifecycle unavailable')))
  await facade.refreshChanges()
  expect(facade.changes()).toEqual([change])
  expect(facade.lifecycleRecords()).toEqual([record('pending_approval')])
  expect(facade.providerError()).toBe('lifecycle unavailable')
})

it('discards both refresh responses when the organization changes', async () => {
  const response = new Subject<{ items: EvolutionLifecycleRecord[]; total: number }>()
  api.listLifecycleRecords.mockReturnValue(response)
  const pending = facade.refreshChanges()
  facade.resetScopeContext()
  response.next({ items: [record('pending_approval')], total: 1 })
  await pending
  expect(facade.changes()).toEqual([])
  expect(facade.lifecycleRecords()).toEqual([])
})

describe('isolated replay submission', () => {
  const candidate = {
    candidateId: change.changeId,
    targetId: change.targetId,
    targetScope: change.scope,
    status: 'ready',
    strategy: { definition: { evaluations: [{ key: 'replay', kind: 'golden_replay' }] } }
  } as EvolutionCandidate
  const dataset = { snapshotId: 'chosen', targetId: change.targetId, scope: change.scope } as DatasetSnapshot
  const run = (runId: string, snapshotId: string) =>
    ({ runId, datasetSnapshotId: snapshotId, candidateId: candidate.candidateId }) as EvaluationRun
  beforeEach(() => {
    facade.changes.set([{ ...change, evaluation: undefined, datasetSnapshotIds: { other: 'preserved' } }])
    facade.dashboard.update((d) => ({ ...d, evaluations: [run('unrelated', 'chosen'), run('returned', 'chosen')] }))
    api.evaluateChange.mockReturnValue(
      of({
        ...record('pending_approval'),
        evaluation: {
          ...change.evaluation,
          checks: [{ evidenceRefs: ['returned'] }]
        }
      })
    )
  })
  it('pins the selected snapshot and opens only the replay cited by this assessment', async () => {
    expect((await facade.evaluateCandidate(candidate, dataset))?.runId).toBe('returned')
    expect(api.evaluateChange).toHaveBeenCalledWith(candidate.candidateId, { other: 'preserved', replay: 'chosen' })
    expect(facade.pendingReplay()).toBeNull()
  })
  it('never substitutes another run when the cited run uses a different snapshot', async () => {
    facade.dashboard.update((d) => ({ ...d, evaluations: [run('unrelated', 'chosen'), run('returned', 'other')] }))
    expect(await facade.evaluateCandidate(candidate, dataset)).toBeNull()
    expect(facade.selectedEvaluationRunId()).toBeNull()
    expect(facade.pendingReplay()).toBeNull()
  })
  it('prevents duplicate submission and clears pending state on failure', async () => {
    const response = new Subject<EvolutionLifecycleRecord>()
    api.evaluateChange.mockReturnValue(response)
    const pending = facade.evaluateCandidate(candidate, dataset)
    expect(facade.pendingReplay()).toEqual({ candidateId: candidate.candidateId, snapshotId: 'chosen' })
    expect(await facade.evaluateCandidate(candidate, dataset)).toBeNull()
    expect(api.evaluateChange).toHaveBeenCalledTimes(1)
    response.error(new Error('replay failed'))
    expect(await pending).toBeNull()
    expect(facade.pendingReplay()).toBeNull()
    expect(facade.error()).toBe('replay failed')
  })
})

it('submits one canary expansion to the selected package while its job is outstanding', async () => {
  const queue = new Subject<{ jobId: string; resourceId: string; status: string }>()
  const startCanary = jest.fn(() => queue)
  Object.assign(api, { startCanary })
  const pack = { releasePackageId: 'selected-release' } as ReleasePackage
  const pending = facade.runReleaseAction(pack, 'canary25')
  expect(await facade.runReleaseAction(pack, 'canary50')).toBeNull()
  expect(startCanary).toHaveBeenCalledTimes(1)
  expect(startCanary).toHaveBeenCalledWith('selected-release', { canaryPercent: 25 })
  api.getJob.mockReturnValue(of({ jobId: 'job-25', resourceId: 'selected-release', status: 'completed' }))
  queue.next({ jobId: 'job-25', resourceId: 'selected-release', status: 'queued' })
  expect(await pending).toBe(true)
  expect(facade.activeJob()?.status).toBe('completed')
  expect(facade.load).toHaveBeenCalledWith({ silent: true })
})

it('does not surface a release job after the organization changes', async () => {
  const install = new Subject<{ jobId: string; resourceId: string; status: string }>()
  Object.assign(api, { installRelease: () => install })
  const work = facade.runReleaseAction({ releasePackageId: 'old-selection' } as ReleasePackage, 'install')
  facade.resetScopeContext()
  install.next({ jobId: 'old-job', resourceId: 'old-selection', status: 'queued' })
  expect(await work).toBeNull()
  expect(facade.activeJob()).toBeNull()
  expect(api.getJob).not.toHaveBeenCalled()
})

it('records a separate approval without publishing until the reviewer explicitly publishes', async () => {
  const separate: EvolutionChange = {
    ...change,
    presentation: { title: 'Git skill', resourceLabel: 'Package', publication: { approvalAction: 'separate' } }
  }
  await facade.decideChange(separate, 'approved', 'Verified immutable candidate')
  expect(api.decideChange).toHaveBeenCalledTimes(1)
  expect(api.publishChange).not.toHaveBeenCalled()
  await facade.publishApprovedChange({ ...separate, status: 'approved' })
  expect(api.publishChange).toHaveBeenCalledWith(separate.changeId)
})

it('does not expose combined approval for a change that requires separate publication', async () => {
  const separate = {
    ...change,
    presentation: { title: 'Change', resourceLabel: 'Resource', publication: { approvalAction: 'separate' as const } }
  }
  expect(await facade.approveAndPublishChange(separate, 'Reviewed')).toBeNull()
  expect(api.decideChange).not.toHaveBeenCalled()
  expect(api.publishChange).not.toHaveBeenCalled()
})

it('keeps separate publication retryable without approving again', async () => {
  const separate = {
    ...change,
    presentation: { title: 'Change', resourceLabel: 'Resource', publication: { approvalAction: 'separate' as const } }
  }
  await facade.decideChange(separate, 'approved', 'Reviewed')
  api.publishChange.mockReturnValueOnce(throwError(() => new Error('merge_required')))
  expect(await facade.publishApprovedChange({ ...separate, status: 'approved' })).toBeNull()
  expect(facade.error()).toContain('Approval is recorded')
  expect((await facade.publishApprovedChange({ ...separate, status: 'publishing' }))?.status).toBe('published')
  expect(api.decideChange).toHaveBeenCalledTimes(1)
  expect(api.publishChange).toHaveBeenCalledTimes(2)
})

it('does not promise automatic publication while waiting for separate approvals', async () => {
  api.decideChange.mockReturnValue(of(record('pending_approval')))
  await facade.decideChange(
    {
      ...change,
      presentation: { title: 'Change', resourceLabel: 'Resource', publication: { approvalAction: 'separate' } }
    },
    'approved',
    'Reviewed'
  )
  expect(mockToast.info).toHaveBeenCalledWith(expect.objectContaining({ code: 'XP.AgentEvolution.Approval.Waiting' }))
  expect(api.publishChange).not.toHaveBeenCalled()
})

it('records approval without automatically publishing when the provider presentation could not be loaded', async () => {
  await facade.decideChange({ ...change, presentationUnavailable: true }, 'approved', 'Reviewed evidence')
  expect(api.decideChange).toHaveBeenCalledTimes(1)
  expect(api.publishChange).not.toHaveBeenCalled()
})
