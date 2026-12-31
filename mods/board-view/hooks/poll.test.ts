import { expect, mock, test } from 'claude-code/testing'
import type { FsEntry } from 'claude-code'

const ROOT = '/repo'
const entry = (name: string, kind: 'dir' | 'file', mtimeMs = 0): FsEntry => ({ name, kind, size: 0, mtimeMs, isLink: false })

/** Starts the mod; each call of the answer lets two idle minutes pass and counts the file-system and pane calls in them. */
async function twoMinutes($: any, on: any, panes: { id: string; title: string; isShown: boolean; isFocused: boolean; isPlaced: boolean }[], hasBoard = true) {
  let calls: Record<string, number> = {}
  const count = (name: string) => () => void (calls[name] = (calls[name] ?? 0) + 1)
  const clock = mock.clock(on)
  on('session.cwd', () => ({ value: ROOT }))
  on('fs.exists', (_$: any, e: any) => (count('exists')(), { value: String(e.path) === `${ROOT}/.git` }))
  on('fs.list', (_$: any, e: any) => {
    count('list')()
    if (e.path === `${ROOT}/docs/plans`) return { value: [entry('job', 'dir')] }
    return { value: hasBoard && e.path === `${ROOT}/docs/plans/job` ? [entry('BOARD.md', 'file', 5)] : [] }
  })
  on('fs.stat', () => (count('stat')(), { value: { kind: 'file', size: 1, mtimeMs: 5, isLink: false } }))
  on('fs.read', () => (count('read')(), { value: '# Job: board\n\n## Backlog\n- **A-1** First card\n\n## Review\n- **A-2** Second card\n' }))
  on('ui.panes', () => (count('panes')(), { value: panes }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', () => ({ cwd: ROOT }))
  on('command.register', () => ({ value: undefined }))
  await ($ as any).session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  if (!hasBoard) await $.command.run({ command: 'kanban' })
  await clock.settle()
  return async () => {
    calls = {}
    await clock.advance(120_000)
    return calls
  }
}

test('a pane the engine no longer lists stops the polling', async ($, on) => {
  const pass = await twoMinutes($, on, [])
  expect((await pass()).list).toBeGreaterThan(0)
  expect(await pass()).toEqual({})
})

test('/kanban places a held-back pane, and with no board the folder is not searched at each tick', async ($, on) => {
  expect(Object.keys(await (await twoMinutes($, on, [{ id: 'board', title: 'Board', isShown: false, isFocused: false, isPlaced: false }], false))())).toEqual(['panes'])
})
