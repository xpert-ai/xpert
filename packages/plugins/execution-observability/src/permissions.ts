import {
  ExecutionObservabilityRuntimeCapability,
  ViewMiddlewareRuntimeCapability,
  type Permissions
} from '@xpert-ai/plugin-sdk'

export const permissions = [
  { type: 'runtime', capability: ViewMiddlewareRuntimeCapability.id, operations: ['resolve'] },
  {
    type: 'runtime',
    capability: ExecutionObservabilityRuntimeCapability.id,
    operations: ['get', 'query', 'summary', 'overview', 'workspaces', 'conversations']
  }
] satisfies Permissions
