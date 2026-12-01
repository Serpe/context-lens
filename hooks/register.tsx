import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import type { CtxSize, Layer, LensEvent, LensEventKind, LensFile, Tab } from '../types'

const PANE = 'context-lens'
/** Righe chieste quando il pannello sta in basso, sopra il prompt. */
const INLINE_ROWS = 12
/** In basso la timeline mostra solo gli ultimi turni. */
const INLINE_TURNS = 2
const TITLE = 'Context Lens'

const files = atom({ plugin: 'context-lens', key: 'files' } as const, {}, { shape: 'files-1' })
const events = atom({ plugin: 'context-lens', key: 'events' } as const, [], { shape: 'events-1' })
const turnAtom = atom({ plugin: 'context-lens', key: 'turn' } as const, 0)
const tabAtom = atom({ plugin: 'context-lens', key: 'tab' } as const, 'timeline' as Tab)
const selectedAtom = atom({ plugin: 'context-lens', key: 'selected' } as const, null as string | null)
const ctxAtom = atom({ plugin: 'context-lens', key: 'ctx' } as const, null as CtxSize | null)

// ---------- labels ----------

const LAYERS: { layer: Layer; name: string }[] = [
  { layer: 'managed', name: 'POLICY' },
  { layer: 'user', name: 'UTENTE' },
  { layer: 'project', name: 'PROGETTO' },
  { layer: 'local', name: 'LOCALE' },
  { layer: 'memory', name: 'MEMORIA' },
  { layer: 'nested', name: 'ANNIDATI' },
  { layer: 'settings', name: 'SETTINGS' },
  { layer: 'skill', name: 'SKILL' },
  { layer: 'agent', name: 'SUBAGENTI' },
  { layer: 'other', name: 'ALTRA CONFIG' },
]

const KIND: Record<LensEventKind, { icon: string; text: string }> = {
  load: { icon: '●', text: 'caricato nel contesto' },
  reload: { icon: '↻', text: 'ricaricato (compattazione)' },
  nested: { icon: '◆', text: 'caricato (annidato)' },
  read: { icon: '○', text: 'letto' },
  write: { icon: '■', text: 'scritto' },
  skill: { icon: '★', text: 'skill caricata' },
  agent: { icon: '▲', text: 'subagente avviato' },
  settings: { icon: '◎', text: 'letto all’avvio' },
}

const STATUS_ICON = { loaded: '●', touched: '◐', present: '○' } as const

// ---------- paths ----------

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
const idOf = (p: string) => norm(p).toLowerCase()
const base = (p: string) => norm(p).split('/').pop() ?? p

let homeCache: string | null = null
let cwdCache: string | null = null

async function home($: Engine): Promise<string> {
  if (homeCache === null) {
    homeCache = norm((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '')
  }
  return homeCache
}

async function cwd($: Engine): Promise<string> {
  if (cwdCache === null) cwdCache = norm(await $.session.cwd())
  return cwdCache
}

function shortPath(p: string, homeDir: string, cwdDir: string): string {
  const n = norm(p)
  const lower = n.toLowerCase()
  if (cwdDir && lower.startsWith(cwdDir.toLowerCase() + '/')) return './' + n.slice(cwdDir.length + 1)
  if (homeDir && lower.startsWith(homeDir.toLowerCase() + '/')) return '~/' + n.slice(homeDir.length + 1)
  return n
}

/** Which layer a path belongs to, or null when it is not a config/memory source. */
function classify(p: string, homeDir: string, cwdDir: string): Layer | null {
  const n = norm(p)
  const lower = n.toLowerCase()
  const name = base(lower)
  const userClaude = (homeDir + '/.claude').toLowerCase()
  if (/\/\.claude\/projects\/[^/]+\/memory\//.test(lower)) return 'memory'
  if (name === 'claude.local.md') return 'local'
  if (name === 'claude.md' || name === 'agents.md') {
    if (lower.startsWith(userClaude + '/')) return 'user'
    const dir = lower.slice(0, lower.length - name.length - 1)
    const root = cwdDir.toLowerCase()
    if (dir === root || dir === root + '/.claude') return 'project'
    return 'nested'
  }
  if (/\/\.claude\/settings(\.local)?\.json$/.test(lower)) return 'settings'
  if (/\/\.claude\/(rules|agents|skills|commands|output-styles)\//.test(lower)) return 'other'
  if (/\/\.mcp\.json$/.test(lower) || /\/\.claude\.json$/.test(lower)) return 'settings'
  return null
}

// ---------- recording ----------

type Seen = { path?: string; id?: string; label: string; layer: Layer; status: LensFile['status']; parent?: string; tokens?: number }

async function record($: Engine, seen: Seen, kind: LensEventKind | null, note?: string) {
  const turn = await read($, turnAtom)
  const id = seen.id ?? idOf(seen.path ?? seen.label)
  await update($, files, all => {
    const old = all[id]
    const rank = { present: 0, touched: 1, loaded: 2 } as const
    const status = old && rank[old.status] > rank[seen.status] ? old.status : seen.status
    const next: LensFile = {
      id,
      path: seen.path ?? old?.path,
      label: seen.label,
      layer: old && old.layer !== 'other' ? old.layer : seen.layer,
      status,
      parent: seen.parent ?? old?.parent,
      tokens: seen.tokens ?? old?.tokens,
      firstTurn: old?.firstTurn ?? turn,
      lastTurn: kind ? turn : (old?.lastTurn ?? turn),
    }
    return { ...all, [id]: next }
  })
  if (kind) {
    const ev: LensEvent = { turn, kind, fileId: id, ...(note ? { note } : {}) }
    await update($, events, list => [...list, ev].slice(-500))
  }
}

async function trackPath($: Engine, path: string, kind: LensEventKind, note?: string) {
  const [h, c] = [await home($), await cwd($)]
  const layer = classify(path, h, c)
  if (!layer) return false
  const status = kind === 'load' || kind === 'nested' || kind === 'reload' ? 'loaded' : 'touched'
  await record($, { path: norm(path), label: shortPath(path, h, c), layer, status }, kind, note)
  return true
}

/** Nested CLAUDE.md files the engine loads when a file below them is read. */
async function trackNested($: Engine, filePath: string, note?: string) {
  try {
    const found = await $.fs.ancestors({ names: ['CLAUDE.md', 'CLAUDE.local.md'], of: filePath })
    const all = await read($, files)
    for (const a of found) {
      const p = norm(`${a.dir}/${a.name}`)
      const known = all[idOf(p)]
      if (known && known.status === 'loaded') continue
      const [h, c] = [await home($), await cwd($)]
      const layer = classify(p, h, c) ?? 'nested'
      await record(
        $,
        { path: p, label: shortPath(p, h, c), layer, status: 'loaded', tokens: Math.ceil(a.content.length / 4) },
        'nested',
        note ?? `leggendo ${shortPath(filePath, h, c)}`,
      )
    }
  } catch {
    // ancestors is best effort
  }
}

async function refreshTokens($: Engine) {
  try {
    const usage = await $.session.usage({ breakdown: 'summary' })
    const b = usage.context.breakdown
    if (!b) return
    await update($, ctxAtom, () => ({ total: b.totalTokens, window: b.maxTokens }))
    const [h, c] = [await home($), await cwd($)]
    for (const mf of b.memoryFiles) {
      const layer: Layer =
        mf.type === 'AutoMem' ? 'memory'
        : mf.type === 'User' ? 'user'
        : mf.type === 'Local' ? 'local'
        : mf.type === 'Managed' ? 'managed'
        : (classify(mf.path, h, c) ?? 'project')
      const all = await read($, files)
      const known = all[idOf(mf.path)]
      await record(
        $,
        { path: norm(mf.path), label: shortPath(mf.path, h, c), layer, status: 'loaded', tokens: mf.tokens },
        known && known.status === 'loaded' ? null : 'load',
      )
    }
  } catch {
    // usage is best effort
  }
}

async function openInEditor($: Engine, path: string) {
  const attempts = [['code', '-r', path], ['cmd', '/c', 'code', '-r', path]]
  for (const argv of attempts) {
    try {
      const r = await $.process.run(argv, { timeoutMs: 10000 })
      if (r.exitCode === 0) return
    } catch {
      // try the next form
    }
  }
  $.ui.toast(`Context Lens: non riesco ad aprire ${base(path)} (comando "code" non trovato)`)
}

// ---------- register ----------

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    cwdCache = norm(e.cwd)
    await $.command.register({ name: 'context-lens', description: 'Apre Context Lens: file di istruzioni, memoria e config che Claude usa' })

    const h = await home($)
    const c = cwdCache
    // Settings files the engine reads at start.
    for (const p of [`${h}/.claude/settings.json`, `${c}/.claude/settings.json`, `${c}/.claude/settings.local.json`, `${c}/.mcp.json`]) {
      try {
        if (await $.fs.exists(p)) await record($, { path: p, label: shortPath(p, h, c), layer: 'settings', status: 'loaded' }, 'settings')
      } catch {
        // skip
      }
    }
    // AGENTS.md is not loaded by Claude Code unless imported: show it as present.
    for (const p of [`${c}/AGENTS.md`, `${c}/.claude/AGENTS.md`]) {
      try {
        if (await $.fs.exists(p)) await record($, { path: p, label: shortPath(p, h, c), layer: 'project', status: 'present' }, null)
      } catch {
        // skip
      }
    }
    return started
  })

  on('command.run', { command: 'context-lens' }, async $ => {
    // Di lato (terminale a schermo intero) l'altezza è ignorata; in basso, sopra
    // il prompt, chiede poche righe per lasciare spazio alla chat.
    await $.ui.open({ id: PANE, title: TITLE, rows: INLINE_ROWS })
    return { text: 'Context Lens aperto.' }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) await update($, turnAtom, t => t + 1)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) await refreshTokens($)
    return done
  })

  // The instruction files behind the claudeMd block: once per conversation, again after compaction.
  on('prompt.context', async ($, e, next) => {
    const result = await next(e)
    const list = result.instructionFiles ?? e.instructionFiles ?? []
    const before = await read($, files)
    const hadAny = Object.values(before).some(f => f.status === 'loaded' && f.layer !== 'settings')
    const [h, c] = [await home($), await cwd($)]
    for (const f of list) {
      const layer: Layer = f.kind === 'memory' ? 'memory' : f.kind
      await record(
        $,
        {
          path: norm(f.path),
          label: shortPath(f.path, h, c),
          layer,
          status: 'loaded',
          parent: f.parent ? shortPath(f.parent, h, c) : undefined,
          tokens: Math.ceil(f.content.length / 4),
        },
        hadAny ? 'reload' : 'load',
        f.parent ? `importato da ${shortPath(f.parent, h, c)}` : undefined,
      )
    }
    return result
  })

  // Nested CLAUDE.md the engine injects mid-turn.
  on('prompt.attachment', async ($, e, next) => {
    const result = await next(e)
    if (e.type === 'nested_memory') {
      const m = /Contents of (.+?)(?: \(|:\r?\n)/.exec(e.text)
      if (m) {
        const [h, c] = [await home($), await cwd($)]
        const p = norm(m[1] ?? "")
        const all = await read($, files)
        if (all[idOf(p)]?.status !== 'loaded') {
          await record($, { path: p, label: shortPath(p, h, c), layer: classify(p, h, c) ?? 'nested', status: 'loaded', tokens: Math.ceil(e.text.length / 4) }, 'nested', e.agentId ? 'nel subagente' : undefined)
        }
      }
    }
    return result
  })

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    try {
      const by = e.agentId ? 'da subagente' : undefined
      if (e.tool === 'Read') {
        await trackPath($, e.file_path, 'read', by)
        await trackNested($, e.file_path)
      } else if (e.tool === 'Edit' || e.tool === 'Write') {
        await trackPath($, e.file_path, 'write', by)
        await trackNested($, e.file_path)
      } else if (e.tool === 'Skill') {
        await record($, { id: `skill:${e.skill}`, label: e.skill, layer: 'skill', status: 'loaded' }, 'skill', by)
      } else if (e.tool === 'Bash' || e.tool === 'PowerShell') {
        const cmd: string = e.command
        const hits = cmd.match(/[^\s"'`|;&<>]*(CLAUDE(\.local)?\.md|AGENTS\.md|MEMORY\.md|settings(\.local)?\.json|\/memory\/[^\s"'`]+\.md)/gi) ?? []
        for (const hit of hits.slice(0, 5)) {
          const write = />\s*\S*$|\b(sed -i|tee|Set-Content|Out-File|Add-Content)\b/.test(cmd)
          await trackPath($, hit, write ? 'write' : 'read', `via ${e.tool}`)
        }
      }
    } catch {
      // observing never breaks a tool call
    }
    return ran
  })

  on('agent.spawn', async ($, e, next) => {
    const result = await next(e)
    const turn = await read($, turnAtom)
    await record(
      $,
      { id: `agent:${e.subagentType}:${turn}:${e.tool_use_id}`, label: `${e.subagentType}: ${e.description}`, layer: 'agent', status: 'loaded' },
      'agent',
      'model' in result && result.model ? `modello ${result.model}` : undefined,
    )
    return result
  })

  // ---------- drawing ----------

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const table = $.ui.resolve(e)
    const { Box, Text, Button, Code, Progress } = table
    const Svg = 'Svg' in table ? table.Svg : undefined
    const tab = await read($, tabAtom)
    const all = await read($, files)
    const evs = await read($, events)
    const turn = await read($, turnAtom)
    const selected = await read($, selectedAtom)
    const ctx = await read($, ctxAtom)
    const cols = Math.max(30, e.props.bodyColumns ?? 60)
    const list = Object.values(all)
    // In basso (sopra il prompt) lo spazio è poco: vista compatta.
    const inline = e.props.placement === 'inline'
    const previewLines = inline ? 6 : 18

    const select = (id: string) => update($, selectedAtom, cur => (cur === id ? null : id))

    const tabButton = (t: Tab, label: string, hotkey: string) => (
      <Button key={`tab-${t}`} label={label} hotkey={hotkey} variant={tab === t ? 'primary' : 'secondary'} onPress={() => update($, tabAtom, () => t)} />
    )

    const header = (
      <Box flexDirection="row" gap={1}>
        {tabButton('timeline', 'Timeline', '1')}
        {tabButton('grid', 'Griglia', '2')}
        {tabButton('tree', 'Albero', '3')}
      </Box>
    )

    // ----- preview of the selected file -----
    let preview = null
    const sel = selected ? all[selected] : undefined
    if (sel) {
      let source = ''
      if (sel.path) {
        try {
          const text = await $.fs.read(sel.path, { length: 8192 })
          const lines = text.split(/\r?\n/)
          source = lines.slice(0, previewLines).join('\n') + (lines.length > previewLines ? '\n…' : '')
        } catch {
          source = '(file non leggibile)'
        }
      }
      const fileEvents = evs.filter(ev => ev.fileId === sel.id)
      preview = (
        <Box flexDirection="column" borderStyle="round" paddingX={1} marginTop={1}>
          <Text bold>{sel.label}</Text>
          <Text dimColor>
            {LAYERS.find(l => l.layer === sel.layer)?.name} · {sel.status === 'loaded' ? 'nel contesto' : sel.status === 'touched' ? 'letto/scritto, non nel contesto' : 'presente su disco, non caricato'}
            {sel.tokens ? ` · ~${sel.tokens} tok` : ''}
            {sel.parent ? ` · importato da ${sel.parent}` : ''}
          </Text>
          <Text dimColor>
            {fileEvents.map(ev => `T${ev.turn} ${KIND[ev.kind].icon}`).join('  ') || 'nessun evento'}
          </Text>
          <Box flexDirection="row" gap={1}>
            {sel.path && <Button key="open" label="Apri in VS Code" variant="primary" onPress={() => openInEditor($, sel.path!)} />}
            <Button key="close-preview" label="Chiudi" onPress={() => update($, selectedAtom, () => null)} />
          </Box>
          {source !== '' && <Code source={source} language={sel.path?.endsWith('.json') ? 'json' : 'markdown'} wrap="truncate-end" />}
        </Box>
      )
    }

    const fileRow = (f: LensFile, maxTok: number) => {
      const barW = 8
      const filled = f.tokens && maxTok > 0 ? Math.max(1, Math.round((f.tokens / maxTok) * barW)) : 0
      const bar = f.tokens ? '▓'.repeat(filled) + '░'.repeat(barW - filled) : ''
      const isNew = f.firstTurn > 1 && f.status === 'loaded'
      return (
        <Button key={`f-${f.id}`} plain onPress={() => select(f.id)}>
          {STATUS_ICON[f.status]} {f.label}
          <Text dimColor>
            {f.parent ? ' ↳import' : ''}
            {bar ? `  ${bar} ${f.tokens} tok` : ''}
            {f.status === 'present' ? '  non caricato' : ''}
            {f.layer === 'skill' || f.layer === 'agent' || f.layer === 'settings' ? `  T${f.lastTurn}` : ''}
          </Text>
          {isNew ? <Text color="warning"> ★ T{f.firstTurn}</Text> : ''}
        </Button>
      )
    }

    // ----- A: snapshot + timeline -----
    const timelineView = () => {
      const maxTok = Math.max(0, ...list.map(f => f.tokens ?? 0))
      const instrTok = list.filter(f => f.status === 'loaded' && f.tokens).reduce((s, f) => s + (f.tokens ?? 0), 0)
      const byTurn = new Map<number, LensEvent[]>()
      for (const ev of evs) byTurn.set(ev.turn, [...(byTurn.get(ev.turn) ?? []), ev])
      const allTurns = [...byTurn.keys()].sort((a, b) => a - b)
      const turns = inline ? allTurns.slice(-INLINE_TURNS) : allTurns
      const hidden = allTurns.length - turns.length
      return (
        <Box flexDirection="column">
          <Text bold>Contesto caricato ora</Text>
          {ctx && (
            <Progress
              label="Istruzioni e memoria sul contesto"
              value={instrTok}
              max={Math.max(instrTok, ctx.window)}
              valueText={`~${instrTok} tok di ${Math.round(ctx.window / 1000)}k`}
            />
          )}
          {list.length === 0 && <Text dimColor>Ancora niente: i dati arrivano dal primo messaggio.</Text>}
          {LAYERS.map(({ layer, name }) => {
            const rows = list.filter(f => f.layer === layer).sort((a, b) => a.firstTurn - b.firstTurn)
            if (rows.length === 0) return null
            return (
              <Box key={`layer-${layer}`} flexDirection="column">
                <Text dimColor bold>{name}</Text>
                {rows.map(f => fileRow(f, maxTok))}
              </Box>
            )
          })}
          <Text bold> </Text>
          <Text bold>Timeline</Text>
          {turns.length === 0 && <Text dimColor>Nessun evento.</Text>}
          {hidden > 0 && <Text dimColor>({hidden} turni precedenti nascosti: la griglia li mostra tutti)</Text>}
          {turns.map(t => (
            <Box key={`turn-${t}`} flexDirection="column">
              <Text color={t === turn ? 'success' : undefined} bold>
                {t === 0 ? 'Avvio' : `Turno ${t}`}
              </Text>
              {(byTurn.get(t) ?? []).map((ev, i) => {
                const f = all[ev.fileId]
                return (
                  <Button key={`ev-${t}-${i}`} plain onPress={() => select(ev.fileId)}>
                    {'  '}{KIND[ev.kind].icon} {f?.label ?? ev.fileId}
                    <Text dimColor>  {KIND[ev.kind].text}{ev.note ? ` · ${ev.note}` : ''}</Text>
                  </Button>
                )
              })}
            </Box>
          ))}
        </Box>
      )
    }

    // ----- B (graphical surfaces): files × turns as an SVG, aligned to the pixel -----
    const gridSvg = (rows: LensFile[], agents: LensEvent[]) => {
      const NAME = 170
      const CELL = 18
      const ROW = 20
      const TOP = 22
      const widthPx = Math.max(320, Math.min(1400, cols * 7))
      const fit = Math.max(4, Math.floor((widthPx - NAME - 8) / CELL))
      const first = Math.max(0, turn - fit + 1)
      const tcols: number[] = []
      for (let t = first; t <= turn; t++) tcols.push(t)
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      const clip = (s: string) => (s.length > 24 ? s.slice(0, 23) + '…' : s)
      const COLOR: Record<LensEventKind, string> = {
        load: '#3b82f6', reload: '#06b6d4', nested: '#8b5cf6', read: '#9ca3af',
        write: '#f97316', skill: '#eab308', agent: '#ec4899', settings: '#14b8a6',
      }
      const shape = (k: LensEventKind, cx: number, cy: number) => {
        const c = COLOR[k]
        switch (k) {
          case 'load': return `<circle cx="${cx}" cy="${cy}" r="5.5" fill="${c}"/>`
          case 'reload': return `<circle cx="${cx}" cy="${cy}" r="5.5" fill="none" stroke="${c}" stroke-width="2"/><circle cx="${cx}" cy="${cy}" r="2" fill="${c}"/>`
          case 'nested': return `<polygon points="${cx},${cy - 6.5} ${cx + 6.5},${cy} ${cx},${cy + 6.5} ${cx - 6.5},${cy}" fill="${c}"/>`
          case 'read': return `<circle cx="${cx}" cy="${cy}" r="5" fill="none" stroke="${c}" stroke-width="2"/>`
          case 'write': return `<rect x="${cx - 5.5}" y="${cy - 5.5}" width="11" height="11" rx="1.5" fill="${c}"/>`
          case 'agent': return `<polygon points="${cx},${cy - 6} ${cx + 6.5},${cy + 5} ${cx - 6.5},${cy + 5}" fill="${c}"/>`
          case 'settings': return `<rect x="${cx - 5}" y="${cy - 5}" width="10" height="10" rx="5" fill="none" stroke="${c}" stroke-width="2.5"/>`
          case 'skill': {
            const pts: string[] = []
            for (let i = 0; i < 10; i++) {
              const r = i % 2 === 0 ? 7 : 3
              const a = -Math.PI / 2 + (i * Math.PI) / 5
              pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`)
            }
            return `<polygon points="${pts.join(' ')}" fill="${c}"/>`
          }
        }
      }
      const pri: LensEventKind[] = ['write', 'nested', 'reload', 'load', 'skill', 'agent', 'settings', 'read']
      const lines: { name: string; file?: LensFile; layer?: Layer }[] = rows.map(f => ({ name: base(f.label), file: f, layer: f.layer }))
      if (agents.length) lines.push({ name: 'subagenti' })
      const legend: [LensEventKind, string][] = [
        ['load', 'caricato'], ['nested', 'annidato'], ['reload', 'ricaricato'], ['read', 'letto'],
        ['write', 'scritto'], ['skill', 'skill'], ['settings', 'avvio'], ['agent', 'subagente'],
      ]
      const perRow = Math.max(2, Math.floor(widthPx / 100))
      const legendRows = Math.ceil(legend.length / perRow)
      const height = TOP + lines.length * ROW + 14 + legendRows * 20
      const parts: string[] = []
      const x0 = NAME
      // column header and alternating column shading
      tcols.forEach((t, i) => {
        const cx = x0 + i * CELL + CELL / 2
        if (t === turn) parts.push(`<rect x="${x0 + i * CELL}" y="0" width="${CELL}" height="${TOP + lines.length * ROW}" fill="#22c55e" opacity="0.12"/>`)
        parts.push(`<text x="${cx}" y="14" font-size="10" text-anchor="middle" fill="#8a8f98">${t === 0 ? 'av' : t}</text>`)
      })
      let lastLayer: Layer | undefined
      lines.forEach((line, r) => {
        const y = TOP + r * ROW
        const cy = y + ROW / 2
        if (r % 2 === 0) parts.push(`<rect x="0" y="${y}" width="${x0 + tcols.length * CELL}" height="${ROW}" fill="#8a8f98" opacity="0.08"/>`)
        if (line.layer && line.layer !== lastLayer && r > 0) parts.push(`<line x1="0" x2="${x0 + tcols.length * CELL}" y1="${y}" y2="${y}" stroke="#8a8f98" stroke-opacity="0.35"/>`)
        lastLayer = line.layer
        parts.push(`<text x="4" y="${cy + 4}" font-size="12" font-family="sans-serif" fill="#8a8f98">${esc(clip(line.name))}</text>`)
        const f = line.file
        if (f && f.status === 'loaded') {
          const from = Math.max(f.firstTurn, first)
          if (from <= turn) {
            const xa = x0 + (from - first) * CELL + CELL / 2
            const xb = x0 + (turn - first) * CELL + CELL / 2
            parts.push(`<line x1="${xa}" x2="${xb}" y1="${cy}" y2="${cy}" stroke="${COLOR.load}" stroke-opacity="0.35" stroke-width="3" stroke-linecap="round"/>`)
          }
        }
        tcols.forEach((t, i) => {
          const cx = x0 + i * CELL + CELL / 2
          const here = f ? evs.filter(ev => ev.fileId === f.id && ev.turn === t) : agents.filter(a => a.turn === t)
          if (here.length === 0) return
          const k = pri.find(p => here.some(ev => ev.kind === p)) ?? here[0]!.kind
          parts.push(shape(k, cx, cy)!)
        })
      })
      const ly = TOP + lines.length * ROW + 14
      legend.forEach(([k, label], i) => {
        const col = i % perRow
        const row = Math.floor(i / perRow)
        const lx = 8 + col * 100
        const yy = ly + row * 20 + 6
        parts.push(shape(k, lx, yy)!)
        parts.push(`<text x="${lx + 11}" y="${yy + 4}" font-size="11" font-family="sans-serif" fill="#8a8f98">${label}</text>`)
      })
      const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${height}" viewBox="0 0 ${widthPx} ${height}">${parts.join('')}</svg>`
      const alt = `Griglia di ${rows.length} file per ${tcols.length} turni`
      return (
        <Box flexDirection="column">
          <Text bold>File × turni</Text>
          {rows.length === 0 && <Text dimColor>Nessun file ancora.</Text>}
          {rows.length > 0 && Svg && <Svg source={source} alt={alt} width={widthPx} height={height} />}
          {first > 0 && <Text dimColor>(mostrati i turni da {first} a {turn})</Text>}
          {rows.length > 0 && <Text dimColor bold>Dettaglio di un file:</Text>}
          {rows.map(f => (
            <Button key={`g-${f.id}`} plain onPress={() => select(f.id)}>
              {STATUS_ICON[f.status]} {base(f.label)}
              <Text dimColor>  {f.label}</Text>
            </Button>
          ))}
        </Box>
      )
    }

    // ----- B: files × turns grid -----
    const gridView = () => {
      const rows = list.filter(f => f.layer !== 'agent').sort((a, b) => LAYERS.findIndex(l => l.layer === a.layer) - LAYERS.findIndex(l => l.layer === b.layer))
      const nameW = Math.min(28, Math.max(10, ...rows.map(f => base(f.label).length)))
      const room = Math.max(5, cols - nameW - 3)
      const first = Math.max(0, turn - room + 1)
      const tcols: number[] = []
      for (let t = first; t <= turn; t++) tcols.push(t)
      const cell = (f: LensFile, t: number) => {
        const here = evs.filter(ev => ev.fileId === f.id && ev.turn === t)
        if (here.length) {
          const pri: LensEventKind[] = ['write', 'nested', 'reload', 'load', 'skill', 'agent', 'settings', 'read']
          const k = pri.find(p => here.some(ev => ev.kind === p)) ?? here[0]!.kind
          return KIND[k].icon
        }
        if (f.status === 'loaded' && t >= f.firstTurn) return '─'
        return '·'
      }
      const pad = (s: string, w: number) => (s.length > w ? s.slice(0, w - 1) + '…' : s.padEnd(w))
      const headerRow = pad('', nameW) + ' │' + tcols.map(t => String(t % 10)).join('')
      const agents = evs.filter(ev => ev.kind === 'agent')
      if (Svg) return gridSvg(rows, agents)
      return (
        <Box flexDirection="column">
          <Text bold>File × turni</Text>
          {rows.length === 0 && <Text dimColor>Nessun file ancora.</Text>}
          <Box flexDirection="column" overflowX="scroll">
            <Text dimColor>{headerRow}</Text>
            {rows.map(f => (
              <Button key={`g-${f.id}`} plain onPress={() => select(f.id)}>
                {pad(base(f.label), nameW)} │{tcols.map(t => cell(f, t)).join('')}
              </Button>
            ))}
            {agents.length > 0 && (
              <Text>
                {pad('subagenti', nameW)} │{tcols.map(t => (agents.some(a => a.turn === t) ? '▲' : '·')).join('')}
              </Text>
            )}
          </Box>
          <Text dimColor>● caricato  ◆ annidato  ↻ ricaricato  ○ letto  ■ scritto  ★ skill  ◎ avvio  ▲ subagente  ─ nel contesto</Text>
          {first > 0 && <Text dimColor>(mostrati i turni da {first} a {turn})</Text>}
        </Box>
      )
    }

    // ----- C: folder tree -----
    const treeView = () => {
      type Node = { name: string; children: Map<string, Node>; file?: LensFile }
      const root: Node = { name: '', children: new Map() }
      for (const f of list) {
        if (!f.path) continue
        const parts = f.label.split('/').filter(Boolean)
        let node = root
        for (const part of parts) {
          let child = node.children.get(part)
          if (!child) {
            child = { name: part, children: new Map() }
            node.children.set(part, child)
          }
          node = child
        }
        node.file = f
      }
      const out: { key: string; text: string; file?: LensFile }[] = []
      const walk = (n: Node, prefix: string, isLast: boolean, depth: number) => {
        // fold single-child folder chains: a/b/c
        let label = n.name
        let cur = n
        while (!cur.file && cur.children.size === 1) {
          const only = [...cur.children.values()][0]!
          if (only.file && only.children.size === 0) break
          label += '/' + only.name
          cur = only
        }
        // Box-drawing guides only line up in a monospaced font (the terminal);
        // elsewhere indent by depth, which stays aligned in any font.
        const mono = e.surface === 'terminal'
        if (!mono) {
          const mark = cur.file ? STATUS_ICON[cur.file.status] + ' ' : '▸ '
          out.push({ key: `t-${out.length}`, text: `${'    '.repeat(depth)}${mark}${label}${cur.file ? '' : '/'}`, file: cur.file })
          const kids = [...cur.children.values()].sort((a, b) => Number(!!a.file) - Number(!!b.file) || a.name.localeCompare(b.name))
          kids.forEach((k, i) => walk(k, prefix, i === kids.length - 1, depth + 1))
          return
        }
        const branch = depth === 0 ? '' : isLast ? '└─ ' : '├─ '
        const mark = cur.file ? STATUS_ICON[cur.file.status] + ' ' : ''
        out.push({ key: `t-${out.length}`, text: `${prefix}${branch}${mark}${label}${cur.file ? '' : '/'}`, file: cur.file })
        const kids = [...cur.children.values()].sort((a, b) => Number(!!a.file) - Number(!!b.file) || a.name.localeCompare(b.name))
        kids.forEach((k, i) => walk(k, depth === 0 ? prefix : prefix + (isLast ? '   ' : '│  '), i === kids.length - 1, depth + 1))
      }
      const tops = [...root.children.values()]
      tops.forEach((t, i) => walk(t, '', i === tops.length - 1, 0))
      const extras = list.filter(f => !f.path)
      return (
        <Box flexDirection="column">
          <Text bold>Dove stanno i file</Text>
          {out.length === 0 && <Text dimColor>Nessun file ancora.</Text>}
          <Box flexDirection="column" overflowX="scroll">
            {out.map(row =>
              row.file ? (
                <Button key={row.key} plain onPress={() => select(row.file!.id)}>
                  {row.text}
                  {row.file.tokens ? <Text dimColor>  {row.file.tokens} tok</Text> : ''}
                </Button>
              ) : (
                <Text key={row.key} dimColor>{row.text}</Text>
              ),
            )}
          </Box>
          {extras.length > 0 && <Text dimColor bold>Senza file</Text>}
          {extras.map(f => fileRow(f, 0))}
          <Text dimColor>● nel contesto  ◐ letto/scritto  ○ presente, non caricato</Text>
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        {header}
        {preview}
        <Box marginTop={1} flexDirection="column">
          {tab === 'timeline' ? timelineView() : tab === 'grid' ? gridView() : treeView()}
        </Box>
      </Box>
    )
  })
}
