export interface UpdateState {
  status:
    | 'disabled'
    | 'idle'
    | 'checking'
    | 'available'
    | 'manual'
    | 'downloading'
    | 'downloaded'
    | 'installing'
    | 'error'
  macMigration?: boolean
  promptMigration?: boolean
  currentVersion: string
  version: string | null
  percent: number
  operation: 'check' | 'download' | 'manual' | 'install' | null
  revision: number
}

export interface UpdateBridge {
  getState: () => Promise<UpdateState>
  check: () => Promise<UpdateState>
  download: () => Promise<UpdateState>
  install: () => Promise<UpdateState>
  onState: (listener: (state: UpdateState) => void) => () => void
}
