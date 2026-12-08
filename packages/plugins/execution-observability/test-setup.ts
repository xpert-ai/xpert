import { TextDecoder, TextEncoder } from 'node:util'

// jsdom omits the encoding APIs used by the shared contracts dependencies.
Object.assign(globalThis, { TextDecoder, TextEncoder })
