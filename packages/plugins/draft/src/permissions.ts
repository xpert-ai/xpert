import {
  ExecutionReviewRuntimeCapability,
  ViewMiddlewareRuntimeCapability,
  type Permissions
} from '@xpert-ai/plugin-sdk'

export const permissions = [
  { type: 'runtime', capability: ViewMiddlewareRuntimeCapability.id, operations: ['resolve'] },
  { type: 'runtime', capability: ExecutionReviewRuntimeCapability.id, operations: ['list', 'get', 'submit'] }
] satisfies Permissions
