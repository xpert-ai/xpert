import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'

const { outputFiles } = buildSync({
  entryPoints: [fileURLToPath(new URL('../src/components/schema-form/model.ts', import.meta.url))],
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false
})
const { resolveSchemaForm, dependencies, visible, change } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)

test('defaults resolve before dependent fields, including defaults in nested array objects', () => {
  const schema = {
    properties: {
      limit: { type: 'integer', default: 10, 'x-ui': { visibleWhen: { name: 'enabled', value: true } } },
      enabled: { type: 'boolean', default: true },
      rules: {
        type: 'array',
        default: [{}],
        items: { type: 'object', properties: { strict: { type: 'boolean', default: false } } }
      },
      nested: { type: 'object', properties: { size: { type: 'number', default: 0 } } }
    }
  }
  const draft = { other: 'unchanged' }
  const state = resolveSchemaForm(schema, draft)
  assert.equal(state.valid, true)
  assert.deepEqual(state.values, {
    other: 'unchanged',
    limit: 10,
    enabled: true,
    rules: [{ strict: false }],
    nested: { size: 0 }
  })
  assert.deepEqual(draft, { other: 'unchanged' })
  assert.deepEqual(schema.properties.rules.default, [{}])
  assert.equal(Object.hasOwn(resolveSchemaForm(schema, { enabled: false }).values, 'limit'), false)
})

test('dependency aliases preserve false, zero and the explicit context scope', () => {
  const field = {
    'x-ui': {
      depends: ['count', { name: 'enabled', alias: 'flag' }, { name: 'scope', source: 'context', alias: 'workspace' }],
      visibleWhen: [
        { name: 'count', exists: true },
        { name: 'scope', source: 'context', values: ['test'] },
        { name: 'enabled', value: true, not: true }
      ]
    }
  }
  const model = { count: 0, enabled: false, scope: 'untrusted' }
  assert.deepEqual(dependencies(field, model, { scope: 'test' }), { count: 0, flag: false, workspace: 'test' })
  assert.equal(visible(field, model, { scope: 'test' }), true)
  const schema = { properties: { connection: field }, required: ['connection'] }
  assert.equal(resolveSchemaForm(schema, model, { scope: 'test' }).valid, false)
  assert.equal(resolveSchemaForm(schema, model, { scope: 'hidden' }).valid, true)
})

test('nested issues have unambiguous paths and clearing optional values removes their key', () => {
  const schema = {
    properties: {
      rules: {
        type: 'array',
        minItems: 1,
        maxItems: 2,
        items: {
          type: 'object',
          properties: {
            'name/a~b': { type: 'string' },
            count: { type: 'integer', minimum: 1, maximum: 5 },
            data: { type: 'string', 'x-ui': { component: 'code-editor', inputs: { language: 'json' } } }
          },
          required: ['name/a~b']
        }
      }
    },
    required: ['rules']
  }
  assert.equal(resolveSchemaForm(schema, {}).valid, false)
  assert.equal(resolveSchemaForm(schema, { rules: [] }).valid, false)
  const { errors } = resolveSchemaForm(schema, { rules: [{ count: 6, data: '{' }, { count: 1.5 }] })
  assert.equal(errors.get('/rules/0/name~1a~0b').code, 'required')
  assert.equal(errors.get('/rules/0/count').code, 'maximum')
  assert.equal(errors.get('/rules/1/count').code, 'integer')
  assert.equal(errors.get('/rules/0/data').code, 'json')
  assert.equal(resolveSchemaForm(schema, { rules: [{ 'name/a~b': 'A', count: 3, data: '{}' }] }).valid, true)
  assert.deepEqual(change({ opt: 1, keep: false }, 'opt', undefined), { keep: false })
})

test('only explicit const discriminators select a union branch', () => {
  const schema = {
    properties: {
      target: {
        anyOf: [
          { type: 'object', properties: { kind: { const: 'file' }, file: { type: 'string' } }, required: ['file'] },
          { type: 'object', properties: { kind: { const: 'link' }, url: { type: 'string', default: 'local' } } }
        ]
      }
    }
  }
  assert.equal(resolveSchemaForm(schema, { target: { file: 'x' } }).valid, false)
  assert.equal(resolveSchemaForm(schema, { target: { kind: 'file' } }).valid, false)
  assert.deepEqual(resolveSchemaForm(schema, { target: { kind: 'link' } }).values, {
    target: { kind: 'link', url: 'local' }
  })
})

test('typed enums, numeric bounds and array limits are checked without coercion', () => {
  const schema = {
    properties: {
      mode: { enum: [false, 0, 'yes'] },
      rate: { type: 'number', 'x-ui': { component: 'slider', inputs: { min: 0, max: 100 } } },
      list: { type: 'array', maxItems: 1, items: { type: 'number' } }
    }
  }
  assert.equal(resolveSchemaForm(schema, { mode: false, rate: 0, list: [] }).valid, true)
  assert.equal(resolveSchemaForm(schema, { mode: 'false', rate: 101, list: [1, 2] }).errors.size, 3)
})

test('stored secrets remain absent until changed, cancellation omits them and forced replacement cannot be skipped', () => {
  const field = {
    type: 'string',
    writeOnly: true,
    default: 'never-use',
    maxLength: 8,
    'x-ui': { storedSecret: 'keep' }
  }
  const schema = { properties: { token: field }, required: ['token'] }
  const retained = resolveSchemaForm(schema, { token: undefined })
  assert.equal(retained.valid, true)
  assert.deepEqual(retained.values, {})
  assert.equal(resolveSchemaForm(schema, { token: '' }).valid, false)
  assert.equal(resolveSchemaForm(schema, { token: 'too-many-characters' }).valid, false)
  const next = resolveSchemaForm(schema, { token: 'new' })
  assert.equal(next.valid, true)
  assert.deepEqual(next.values, { token: 'new' })
  assert.deepEqual(resolveSchemaForm(schema, change(next.values, 'token', undefined)).values, {})
  schema.required = []
  assert.equal(resolveSchemaForm(schema, { token: '  ' }).valid, false)
  field['x-ui'].storedSecret = 'replace'
  assert.equal(resolveSchemaForm(schema, {}).valid, false)
  assert.equal(resolveSchemaForm(schema, { token: 'new' }).valid, true)
})
