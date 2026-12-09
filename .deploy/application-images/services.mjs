import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const api = require('../api/dependencies.cjs')
const web = require('../webapp/dependencies.cjs')
const pipelineInputs = [
  '.dockerignore',
  '.deploy/application-images/',
  '.github/workflows/docker-publish.yml',
  '.github/workflows/build-application-images.yml'
]
const nodeInputs = [
  ...pipelineInputs,
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'patches/',
  '.npmrc',
  '.eslintrc.json',
  '.nxignore',
  'nx.json',
  'tsconfig.base.json',
  'wait'
]
const nsjailRuntimeInputs = [
  'packages/sandbox-runtime/images/compute/',
  'packages/sandbox-runtime/images/document-node/',
  'packages/sandbox-runtime/images/document-java/',
  'packages/sandbox-runtime/scripts/install-document-dependencies.mjs',
  'packages/sandbox-runtime/scripts/install-document-ocr.mjs',
  'packages/sandbox-runtime/scripts/verify-document-runtime.mjs',
  'packages/sandbox-runtime/images/browser/runtime/runner-host.mjs',
  'packages/server-ai/src/sandbox/sandbox-job/runtime-definitions/compute-node-python-v1.json',
  'packages/server-ai/src/sandbox/sandbox-job/runtime-definitions/document-node-20-v1.json',
  'packages/server-ai/src/sandbox/sandbox-job/runtime-definitions/document-java-17-v1.json'
]

// The Docker dependency profiles own the list of shared source packages. Web
// also copies browser-safe plugin-sdk sources without installing the SDK.
export const services = [
  {
    name: '@xpert-ai/xpert-api',
    manifest: 'apps/api/package.json',
    image_name: 'xpert-api',
    dockerfile: '.deploy/api/Dockerfile',
    node_options: '--max-old-space-size=4096',
    health_check: '.deploy/api/check-image.cjs',
    inputs: [
      ...nodeInputs,
      '.deploy/api/',
      '.github/workflows/api-runtime-dependencies.yml',
      'apps/api/',
      'docker/.scripts/initdb.d/',
      'tools/remote-components/',
      'tools/release/',
      'tools/scripts/publish.mjs',
      'tools/scripts/build.mjs',
      'tools/scripts/update-pnpm-lock-if-needed.cjs',
      ...api.packages.map((directory) => `${directory}/`)
    ],
    shared: api.packages.map((directory) => `${directory}/package.json`)
  },
  {
    name: '@xpert-ai/xpert-ui',
    manifest: 'apps/cloud/package.json',
    image_name: 'xpert-webapp',
    dockerfile: '.deploy/webapp/Dockerfile',
    node_options: '--max-old-space-size=4096',
    health_check: '.deploy/webapp/check-image.cjs',
    inputs: [
      ...nodeInputs,
      '.deploy/webapp/',
      '.deploy/api/entrypoint.prod.sh',
      '.deploy/api/entrypoint.compose.sh',
      '.github/workflows/webapp-dependencies.yml',
      'tailwind-workspace-reference.css',
      'tailwind.workspace.config.js',
      'tailwind.theme.vars.js',
      ...web.packages.map((directory) => `${directory}/`),
      'libs/template-installation/',
      'libs/utils/',
      'packages/plugin-sdk/src/browser.ts',
      'packages/plugin-sdk/src/connector.ts',
      'packages/plugin-sdk/src/lib/connector/strategy.interface.ts',
      'packages/plugin-sdk/src/lib/connector/document-source.ts',
      'packages/plugin-sdk/src/lib/connector/integration.interface.ts'
    ],
    shared: [...web.packages.filter((directory) => directory !== 'apps/cloud'), 'packages/plugin-sdk'].map(
      (directory) => `${directory}/package.json`
    )
  },
  {
    name: '@xpert-ai/nsjail-runner',
    manifest: 'packages/nsjail-runner/package.json',
    image_name: 'xpert-nsjail-runner',
    dockerfile: '.deploy/nsjail-runner/Dockerfile',
    node_options: '',
    health_check: '.deploy/nsjail-runner/check-image.cjs',
    inputs: [...pipelineInputs, '.deploy/nsjail-runner/', 'packages/nsjail-runner/', ...nsjailRuntimeInputs],
    // Keep the former standalone probe triggers without publishing CI-only changes.
    validationInputs: [
      'package.json',
      '.github/workflows/nsjail-runner-validate.yml',
      '.github/tests/nsjail-checkout.test.mjs',
      '.github/tests/nsjail-disk.test.mjs',
      '.github/scripts/prepare-nsjail-disk.sh',
      /^packages\/sandbox-runtime\/scripts\/[^/]*document[^/]*$/
    ],
    requiredReleaseInputs: ['.deploy/nsjail-runner/', ...nsjailRuntimeInputs],
    shared: ['packages/sandbox-runtime/package.json']
  }
]

export function affectsImage(service, files) {
  return files.some(
    (file) =>
      !/(^|\/)(README|CHANGELOG|AGENTS)\.md$/.test(file) &&
      service.inputs.some((input) =>
        input instanceof RegExp ? input.test(file) : input.endsWith('/') ? file.startsWith(input) : file === input
      )
  )
}

export function requiresImageRelease(service, files) {
  return affectsImage(
    { inputs: service.requiredReleaseInputs ?? [] },
    files.filter((file) => !/(^|\/)test_[^/]+\.py$/.test(file))
  )
}
