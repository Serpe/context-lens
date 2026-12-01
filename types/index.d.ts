/** Where a tracked source comes from. */
export type Layer =
  | 'managed'
  | 'user'
  | 'project'
  | 'local'
  | 'memory'
  | 'nested'
  | 'settings'
  | 'skill'
  | 'agent'
  | 'other'

/** loaded: in Claude's context; touched: read or written; present: on disk, never loaded. */
export type Status = 'loaded' | 'touched' | 'present'

export type LensFile = {
  id: string
  path?: string
  label: string
  layer: Layer
  status: Status
  parent?: string
  tokens?: number
  firstTurn: number
  lastTurn: number
}

export type LensEventKind =
  | 'load'
  | 'reload'
  | 'nested'
  | 'read'
  | 'write'
  | 'skill'
  | 'agent'
  | 'settings'

export type LensEvent = {
  turn: number
  kind: LensEventKind
  fileId: string
  note?: string
}

export type Tab = 'timeline' | 'grid' | 'tree'

export type CtxSize = { total: number; window: number }

declare module 'claude-code' {
  interface PluginState {
    'context-lens': {
      files: Shaped<Record<string, LensFile>>
      events: Shaped<LensEvent[]>
      turn: number
      tab: Tab
      selected: string | null
      ctx: CtxSize | null
    }
  }
}
