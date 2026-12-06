import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const { graphHash, stateHash, publishedGraphHash, publishedGraphMatches } = createRequire(import.meta.url)(
  '../../packages/server-ai/src/plugin-resource/application-update/engine/state.cjs'
)

function fixture() {
  const graph = {
    nodes: [
      {
        key: 'Existing',
        type: 'agent',
        entity: { copilotModel: { copilotId: 'existing', model: 'a', referencedId: null } }
      },
      { key: 'New', type: 'agent', entity: { prompt: 'original', copilotModel: { copilotId: 'new', model: 'b' } } }
    ],
    connections: [{ from: 'Existing', to: 'New', type: 'agent' }]
  }
  const live = structuredClone(graph)
  live.nodes[1].entity.copilotModel.referencedId = null
  return { graph, live }
}

test('publication comparison normalizes mixed nullable references without changing exact state hashes or inputs', () => {
  const { graph, live } = fixture()
  const before = structuredClone(graph)
  const after = structuredClone(live)
  assert.notEqual(graphHash(graph), graphHash(live))
  assert.notEqual(stateHash({ draft: graph }), stateHash({ draft: live }))
  assert.equal(publishedGraphMatches(live, graphHash(graph), publishedGraphHash(graph)), true)
  assert.deepEqual(graph, before)
  assert.deepEqual(live, after)
})

test('publication comparison rejects real model, prompt, connection, and workflow changes', () => {
  const { graph, live } = fixture()
  const changes = [
    (g) => {
      g.nodes[1].entity.copilotModel.copilotId = 'other'
    },
    (g) => {
      g.nodes[1].entity.copilotModel.model = 'other'
    },
    (g) => {
      g.nodes[1].entity.copilotModel.referencedId = 'real-reference'
    },
    (g) => {
      g.nodes[1].entity.copilotModel.options = { temperature: 0.5 }
    },
    (g) => {
      g.nodes[1].entity.prompt = 'changed'
    },
    (g) => {
      g.connections[0].to = 'other'
    },
    (g) => {
      g.nodes.push({ key: 'Workflow', type: 'workflow', entity: { referencedId: null } })
    }
  ]
  for (const change of changes) {
    const edited = structuredClone(live)
    change(edited)
    assert.equal(publishedGraphMatches(edited, graphHash(graph), publishedGraphHash(graph)), false)
  }
  assert.equal(publishedGraphMatches(live, graphHash(live), 'invalid'), false)
})

test('normalization does not erase real model references or arbitrary nullable fields', () => {
  const { graph } = fixture()
  const live = structuredClone(graph)
  graph.nodes.push({ key: 'Workflow', type: 'workflow', entity: {} })
  live.nodes.push({ key: 'Workflow', type: 'workflow', entity: { referencedId: null } })
  assert.notEqual(publishedGraphHash(graph), publishedGraphHash(live))
  const referenced = structuredClone(graph)
  referenced.nodes[1].entity.copilotModel.referencedId = 'real-reference'
  assert.notEqual(publishedGraphHash(graph), publishedGraphHash(referenced))
})

test('legacy checkpoints retain exact comparisons and the original uniform null recovery', () => {
  const { graph, live } = fixture()
  assert.equal(publishedGraphMatches(live, graphHash(live)), true)
  assert.equal(publishedGraphMatches(live, graphHash(graph)), false)
  delete graph.nodes[0].entity.copilotModel.referencedId
  assert.equal(publishedGraphMatches(live, graphHash(graph)), true)
  live.nodes[1].entity.prompt = 'external-edit'
  assert.equal(publishedGraphMatches(live, graphHash(graph)), false)
})
