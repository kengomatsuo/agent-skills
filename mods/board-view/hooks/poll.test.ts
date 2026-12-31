import { expect, mock, test } from 'claude-code/testing'
import type { FsEntry } from 'claude-code'

const ROOT = '/repo'
const TEXT = '# Job: board\n\n## Backlog\n- **A-1** First card\n\n## Review\n- **A-2** Second card\n'
const entry = (name: string, kind: 'dir' | 'file', mtimeMs = 0): FsEntry => ({ name, kind, size: 0, mtimeMs, isLink: false })

/** Counts the file-system and pane calls the mod makes in two idle minutes. */
async function twoMinutes($: any, on: any, panes: { id: string; title: string; isShown: boolean; isFocused: boolean; isPlaced: boolean }[], hasBoard = true) {
  const calls: Record<string, number> = {}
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
  on('fs.read', () => (count('read')(), { value: TEXT }))
  on('ui.panes', () => (count('panes')(), { value: panes }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', () => ({ cwd: ROOT }))
  on('command.register', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  await ($ as any).session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  if (!hasBoard) await $.command.run({ command: 'kanban' })
  await clock.settle()
  for (const k of Object.keys(calls)) delete calls[k]
  await clock.advance(120_000)
  return calls
}

test('a pane the engine no longer lists stops the polling at the next check', async ($, on) => {
  const calls = await twoMinutes($, on, [])
  expect(calls.list).toBe(14)
  expect(calls.panes).toBe(1)
})

test('/kanban places a held-back pane, and with no board the folder is not searched at each tick', async ($, on) => {
  expect(await twoMinutes($, on, [{ id: 'board', title: 'Board', isShown: false, isFocused: false, isPlaced: false }], false)).toEqual({ panes: 2 })
})
