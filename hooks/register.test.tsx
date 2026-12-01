import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'context-lens',
  component: 'Pane',
  requestId: 'context-lens',
  props: {
    title: 'Context Lens',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

/** Stands in for the engine and drives a short session through the mod. */
async function session($: any, on: any) {
  on('command.register', () => ({ value: { command: 'context-lens' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: 'C:/w' }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'USERPROFILE' ? 'C:/u' : undefined }))
  on('fs.exists', (_: unknown, e: any) => ({ value: /settings\.json$/.test(String(e.path ?? e)) }))
  on('fs.ancestors', () => ({ value: [{ dir: 'C:/w/src', name: 'CLAUDE.md', content: 'x'.repeat(400), parts: [] }] }))
  on('fs.read', () => ({ value: '# titolo\nriga' }))
  on('tool.call', () => ({ result: {} }))
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))

  await $.session.start({ cwd: 'C:/w', surface: 'vscode', isInteractive: true })
  await $.turn.start({ text: 'ciao', turnId: 't1' })
  await $.tool.call({ tool: 'Skill', skill: 'pdf' })
  await $.turn.start({ text: 'leggi', turnId: 't2' })
  await $.tool.call({ tool: 'Read', file_path: 'C:/u/.claude/projects/p/memory/MEMORY.md' })
  await $.tool.call({ tool: 'Read', file_path: 'C:/w/src/a.ts' })
}

for (const tab of ['timeline', 'grid', 'tree'] as const) {
  test(`the ${tab} tab draws what happened, on every surface`, async ($, on) => {
    await session($, on)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      if (tab !== 'timeline') await ui.press({ key: `tab-${tab}` })
      const all = (await ui.findAll({})).map(x => x.text).join('\n')
      expect(all).toContain('CLAUDE.md')
      expect(all).toContain('MEMORY.md')
      if (tab !== 'tree') expect(all).toContain('pdf')
      await ui.unmount()
    }
  })
}

test('the timeline names the turn a nested CLAUDE.md came in', async ($, on) => {
  await session($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const text = (await ui.findAll({})).map(x => x.text).join('\n')
  expect(text).toContain('Turno 2')
  expect(text).toContain('caricato (annidato)')
  expect(text).toContain('settings.json')
  await ui.unmount()
})

test('selecting a file shows its preview and an open button', async ($, on) => {
  await session($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const row = (await ui.findAll({ type: 'Button' })).find(b => /src\/CLAUDE\.md/.test(b.text))
  expect(row).toBeTruthy()
  await ui.press({ key: row!.key! })
  expect(await ui.find({ key: 'open' })).toBeTruthy()
  await ui.unmount()
})

test('inline above the prompt the timeline keeps only the last turns', async ($, on) => {
  await session($, on)
  await $.turn.start({ text: 'ancora', turnId: 't3' })
  await $.tool.call({ tool: 'Read', file_path: 'C:/u/.claude/projects/p/memory/MEMORY.md' })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode', props: { ...PANE.props, placement: 'inline' } })
  const text = (await ui.findAll({})).map(x => x.text).join('\n')
  expect(text).toContain('Turno 3')
  expect(text).not.toContain('Turno 1')
  expect(text).toContain('turni precedenti nascosti')
  await ui.unmount()
})

test('an empty session says so', async $ => {
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect((await ui.find({ type: 'Text', text: /Ancora niente/ }))?.text).toBeTruthy()
  await ui.unmount()
})
