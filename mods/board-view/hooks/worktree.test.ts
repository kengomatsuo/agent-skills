import { expect, test } from 'claude-code/testing'
import type { FsEntry } from 'claude-code'

const TEXT = '# Job: board\n\n## Backlog\n- **W-1** Main card · source: notes\n\n## Review\n- **A-2** Second card · commit: abc1234\n'

test('a session in a git worktree shows the main checkout board', async ($, on) => {
  const MAIN = '/main'
  const WT = `${MAIN}/.claude/worktrees/feat`
  const entry = (name: string, kind: 'dir' | 'file', size = 0, mtimeMs = 0): FsEntry => ({ name, kind, size, mtimeMs, isLink: false })
  on('session.cwd', () => ({ value: WT }))
  on('fs.exists', (_$, e) => ({ value: String((e as { path: string }).path) === `${WT}/.git` }))
  on('fs.list', (_$, e) => {
    const path = String((e as { path?: string }).path)
    const dirs: Record<string, FsEntry[]> = {
      [`${MAIN}/docs/plans`]: [entry('job', 'dir')],
      [`${MAIN}/docs/plans/job`]: [entry('BOARD.md', 'file', TEXT.length, 6)],
      [`${WT}/docs/plans`]: [entry('stale', 'dir')],
      [`${WT}/docs/plans/stale`]: [entry('BOARD.md', 'file', 9, 1)],
    }
    return { value: dirs[path] ?? [] }
  })
  on('fs.stat', () => ({ value: { kind: 'file', size: TEXT.length, mtimeMs: 6, isLink: false } }))
  on('fs.read', (_$, e) => ({ value: String((e as { path: string }).path) === `${WT}/.git` ? `gitdir: ${MAIN}/.git/worktrees/feat\n` : String((e as { path: string }).path).startsWith(WT) ? '# Job: stale\n\n## Backlog\n- **S-1** Stale copy\n' : TEXT }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const ui = await $.ui.mount({ plugin: 'board-view', surface: 'terminal', component: 'Pane', requestId: 'board', props: { title: 'Board', isFocused: false, bodyColumns: 40, placement: 'dock' } } as never)
  expect(JSON.stringify(await (ui as any).find({}))).toContain('1/2')
  expect(JSON.stringify(await (ui as any).drawn({ in: 'lanes' }))).toContain('W-1')
  expect(JSON.stringify(await (ui as any).drawn({ in: 'lanes' }))).not.toContain('S-1')
  await ui.unmount()
})
