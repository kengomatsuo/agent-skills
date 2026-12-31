import { expect, mock, test } from 'claude-code/testing'
import type { FsEntry } from 'claude-code'

const ROOT = '/repo'
const TEXT = '# Job: board\n\n## Backlog\n- **A-1** First card\n\n## Review\n- **A-2** Second card\n'
const entry = (name: string, kind: 'dir' | 'file', mtimeMs = 0): FsEntry => ({ name, kind, size: 0, mtimeMs, isLink: false })

/** Counts every file-system and pane call the mod makes while idle, per minute, with the pane open or closed. */
async function minute($: any, on: any, panes: { id: string; title: string; isShown: boolean; isFocused: boolean; isPlaced: boolean }[]) {
  const calls: Record<string, number> = {}
  const count = (name: string) => () => void (calls[name] = (calls[name] ?? 0) + 1)
  const clock = mock.clock(on)
  on('session.cwd', () => ({ value: ROOT }))
  on('fs.exists', (_$: any, e: any) => (count('exists')(), { value: String(e.path) === `${ROOT}/.git` }))
  on('fs.list', (_$: any, e: any) => {
    count('list')()
    const dirs: Record<string, FsEntry[]> = {
      [`${ROOT}/docs/plans`]: [entry('job', 'dir')],
      [`${ROOT}/docs/plans/job`]: [entry('BOARD.md', 'file', 5)],
    }
    return { value: dirs[String(e.path)] ?? [] }
  })
  on('fs.stat', () => (count('stat')(), { value: { kind: 'file', size: 1, mtimeMs: 5, isLink: false } }))
  on('fs.read', () => (count('read')(), { value: TEXT }))
  on('ui.panes', () => (count('panes')(), { value: panes }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', () => ({ cwd: ROOT }))
  on('command.register', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  await ($ as any).session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await clock.settle()
  for (const k of Object.keys(calls)) delete calls[k]
  await clock.advance(120_000)
  return calls
}

test('a pane the engine no longer lists stops the polling at the next check', async ($, on) => {
  const calls = await minute($, on, [])
  console.log('GONE per 2 min', JSON.stringify(calls))
  expect(calls.list).toBe(14)
  expect(calls.panes).toBe(1)
})
