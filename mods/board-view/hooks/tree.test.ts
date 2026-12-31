import { expect, mock, test } from 'claude-code/testing'
import type { FsEntry } from 'claude-code'
import { barCells } from './lanes'
import { figureOf, laneRows, laneTree, parseBoard, treeCount } from './board'
import type { TreeNode } from './board'

/** A board text from lanes of `[id, parent?, extra fields]`; the id doubles as the title. */
type Spec = [id: string, parent?: string | null, extra?: string]
const LANES = ['Backlog', 'Ready', 'Doing', 'Review', 'Done']
const card = ([id, parent, extra]: Spec) => `- **${id}** Card ${id}${parent ? ` · parent: ${parent}` : ''}${extra ? ` · ${extra}` : ''}`
const text = (lanes: Record<string, Spec[]>) =>
  ['# Tree: board', ...LANES.flatMap(name => [`## ${name}`, ...(lanes[name.toLowerCase()] ?? []).map(card), ''])].join('\n')
const archive = (specs: Spec[]) => ['# Archive', '## Done', ...specs.map(card), ''].join('\n')

const ids = (nodes: TreeNode[]): string[] => nodes.flatMap(n => (n.kind === 'leaf' ? [n.id] : []).concat(ids(n.kids)))
const shape = (nodes: TreeNode[]): unknown[] => nodes.map(n => (n.kind === 'group' ? { [n.id]: shape(n.kids) } : n.id))

/** A deterministic 400-card board: parents anywhere, some of them in another lane, a cycle and a self-parent. */
function big(): { text: string; archive: string } {
  let seed = 7
  const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
  const lanes: Record<string, Spec[]> = {}
  const all: string[] = []
  for (let i = 0; i < 400; i++) {
    const lane = LANES[next(5)]!.toLowerCase()
    const parent = i > 20 && next(3) ? all[next(i)]! : i === 5 ? 'GONE' : i === 6 ? 'OLD' : i === 7 ? 'C7' : null
    ;(lanes[lane] ??= []).push([`C${i}`, i === 8 ? 'C8' : parent, i % 7 ? '' : 'claim: bob 2026-10-01T00:00:00Z'])
    all.push(`C${i}`)
  }
  return { text: text(lanes), archive: archive([['OLD']]) }
}

test('every card of a lane with no child appears exactly once in its tree, and a parent is never a card', () => {
  const { text: t, archive: a } = big()
  const board = parseBoard(t, a)
  expect(board.total).toBe(400)
  const parents = new Set(board.columns.flatMap(c => c.cards.filter(k => k.parent && k.parent !== k.id).map(k => k.parent!)))
  for (const column of board.columns) {
    const leaves = column.cards.filter(c => !parents.has(c.id)).map(c => c.id).sort()
    const tree = laneTree(board, column.key)
    expect(treeCount(tree)).toBe(leaves.length)
    expect(ids(tree).sort()).toEqual(leaves)
    expect(laneRows(board, column.key).filter(r => r.t === 'card').map(r => r.id).sort()).toEqual(leaves)
  }
})

const CROSS = text({
  doing: [['V1'], ['V1-N00', 'V1'], ['V1-D11']],
  review: [['V1-N04', 'V1-N00'], ['V1-D10', 'V1'], ['V1-D10.1', 'V1-D10'], ['V1-N05', 'V1-N00'], ['V1-D11.A25', 'V1-D11'], ['V1-D11.A26', 'V1-D11.A25'], ['V1-X', 'V1']],
})

test('a parent is a group in each lane that holds one of its descendants, nested by its own parent, whatever lane its own card sits in', () => {
  const board = parseBoard(CROSS)
  expect(shape(laneTree(board, 'review'))).toEqual([
    { V1: [{ 'V1-N00': ['V1-N04', 'V1-N05'] }, { 'V1-D10': ['V1-D10.1'] }, 'V1-X'] },
    { 'V1-D11': [{ 'V1-D11.A25': ['V1-D11.A26'] }] },
  ])
  expect(laneRows(board, 'doing')).toEqual([])
  const rows = laneRows(board, 'review')
  expect(rows.map(r => `${r.d}${r.t === 'parent' ? '+' : ''}${r.id}`)).toEqual(['0+V1', '1+V1-N00', '2V1-N04', '2V1-N05', '1+V1-D10', '2V1-D10.1', '1V1-X', '0+V1-D11', '1+V1-D11.A25', '2V1-D11.A26'])
  expect(rows.find(r => r.id === 'V1')).toMatchObject({ t: 'parent', d: 0, n: 3 })
  expect(rows.find(r => r.id === 'V1-D11')).toMatchObject({ t: 'parent', d: 0, n: 1 })
})

test('a parent that is archived or on neither file still heads its children, with its id and no status word, and has nothing to open when it has no card', () => {
  const board = parseBoard(text({ review: [['A', 'X-00'], ['B', 'X-00'], ['C', 'OLD']] }), archive([['OLD']]))
  expect(shape(laneTree(board, 'review'))).toEqual([{ 'X-00': ['A', 'B'] }, { OLD: ['C'] }])
  expect(laneRows(board, 'review').filter(r => r.t === 'parent').map(r => [r.id, r.gone, r.title])).toEqual([['X-00', true, ''], ['OLD', true, 'Card OLD']])
})

test('a cycle and a card that names itself draw each leaf once, under the headers the cycle gives it', () => {
  const board = parseBoard(text({ review: [['A', 'B'], ['B', 'A'], ['S', 'S'], ['TAIL', 'A']] }))
  const tree = laneTree(board, 'review')
  expect(ids(tree).sort()).toEqual(['S', 'TAIL'])
  expect(treeCount(tree)).toBe(2)
})

test('a parent shows finished over total of its direct children, archived ones counted as done, with a count per lane', () => {
  const kids: Spec[] = [...Array.from({ length: 47 }, (_, i): Spec => [`D${i}`, 'V1-D10']), ...Array.from({ length: 2 }, (_, i): Spec => [`E${i}`, 'V1-D10'])]
  const board = parseBoard(text({ review: [['V1-D10', 'V1'], ...kids.slice(0, 47)], done: kids.slice(47), doing: [['V1'], ['K', 'V1']], backlog: [['B', 'V1']] }), archive([['OLD', 'V1-D10'], ['OLD2', 'V1']]))
  expect(figureOf(board, 'V1-D10')).toEqual({ total: 50, done: 3, review: 47, finished: 50, by: { review: 47, done: 2 } })
  expect(figureOf(board, 'V1')).toMatchObject({ total: 4, done: 1, review: 1, finished: 2, by: { review: 1, doing: 1, backlog: 1 } })
  expect(figureOf(parseBoard(text({ doing: [['P']] }), archive([['A', 'P'], ['B', 'P']])), 'P')).toMatchObject({ total: 2, done: 2, finished: 2 })
  expect(figureOf(board, 'D1').total).toBe(0)
})

test('the bar gives a part above zero a cell and is full only when every child is finished', () => {
  const fig = (total: number, done: number, review: number) => ({ total, done, review, finished: done + review })
  expect(barCells(fig(50, 3, 47), 20)).toEqual({ done: 1, review: 19, rest: 0 })
  expect(barCells(fig(500, 0, 499), 20)).toEqual({ done: 0, review: 19, rest: 1 })
})

/* ---------- the drawn pane ---------- */

const ROOT = '/repo'
const FILE = 'BOARD' + '.md'
const entry = (name: string, kind: 'dir' | 'file', mtimeMs = 0): FsEntry => ({ name, kind, size: 0, mtimeMs, isLink: false })

/** Registers the file system the pane reads once per test; `setup` may change while it is mounted. */
function harness($: any, on: any, board: string) {
  const setup = { board, mtimeMs: 5 }
  const clock = mock.clock(on)
  on('session.cwd', () => ({ value: ROOT }))
  on('fs.exists', (_$: any, e: any) => ({ value: String(e.path) === `${ROOT}/.git` }))
  on('fs.list', (_$: any, e: any) => {
    const path = String(e.path)
    if (path === `${ROOT}/docs/plans`) return { value: [entry('job', 'dir')] }
    return { value: path === `${ROOT}/docs/plans/job` ? [entry(FILE, 'file', setup.mtimeMs)] : [] }
  })
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 5, isLink: false } }))
  on('fs.read', () => ({ value: setup.board }))
  on('ui.panes', () => ({ value: [{ id: 'board', title: 'Board', isShown: true, isFocused: false, isPlaced: true }] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const mount = async () => {
    const ui: any = await $.ui.mount({ plugin: 'board-view', surface: 'terminal', component: 'Pane', requestId: 'board', props: { title: 'Board', isFocused: false, bodyColumns: 40, placement: 'dock' } } as never)
    return { ui, lanes: async () => JSON.stringify(await ui.drawn({ in: 'lanes' })), pick: (lane: string) => ui.press({ key: `lane-pick-${lane}` }) }
  }
  return { setup, clock, mount }
}
const shows = (drawn: string, id: string) => drawn.includes(`"key":"card-${id}"`)
const kids = (n: number, parent: string): Spec[] => Array.from({ length: n }, (_, i): Spec => [`${parent}k${i}`, parent])

const SMALL = text({ doing: [['P']], review: [...kids(3, 'P'), ['Q'], ...kids(2, 'Q')] })
const LONG = text({ doing: [['P']], review: [...kids(31, 'P'), ['Q'], ...kids(2, 'Q')] })

test('a lane of 30 cards or fewer opens with its groups open, and a press flips one group', async ($, on) => {
  const view = await harness($, on, SMALL).mount()
  await view.pick('review')
  let d = await view.lanes()
  expect(['Pk0', 'Pk2', 'Qk1'].map(id => shows(d, id))).toEqual([true, true, true])
  await view.ui.press({ key: 'toggle-review:P' })
  d = await view.lanes()
  expect([shows(d, 'Pk0'), shows(d, 'Qk0')]).toEqual([false, true])
  await view.ui.press({ key: 'toggle-review:P' })
  expect(shows(await view.lanes(), 'Pk0')).toBe(true)
  await view.ui.unmount()
})

test('a lane of more than 30 cards opens with its groups closed, and a press flips one group', async ($, on) => {
  const view = await harness($, on, LONG).mount()
  await view.pick('review')
  let d = await view.lanes()
  expect([shows(d, 'Pk0'), shows(d, 'Qk0'), shows(d, 'Q')]).toEqual([false, false, true])
  await view.ui.press({ key: 'toggle-review:Q' })
  d = await view.lanes()
  expect([shows(d, 'Pk0'), shows(d, 'Qk0')]).toEqual([false, true])
  await view.ui.unmount()
})

test('each level shows 30 rows then a +N button, and a press adds 30 at that level only', async ($, on) => {
  const h = harness($, on, text({ doing: [['P']], review: [...kids(70, 'P'), ['Q'], ...kids(40, 'Q')] }))
  const view = await h.mount()
  await view.pick('review')
  await view.ui.press({ key: 'toggle-review:P' })
  await view.ui.press({ key: 'toggle-review:Q' })
  let d = await view.lanes()
  expect([shows(d, 'Pk29'), shows(d, 'Pk30'), shows(d, 'Qk29'), shows(d, 'Qk30')]).toEqual([true, false, true, false])
  expect(d).toContain('"label":"+30"')
  await view.ui.press({ key: 'more-review:review:P' })
  d = await view.lanes()
  expect([shows(d, 'Pk59'), shows(d, 'Pk60'), shows(d, 'Qk30')]).toEqual([true, false, false])
  await view.ui.unmount()
})

test('a group the reader closed stays closed when the board changes on disk', async ($, on) => {
  const h = harness($, on, text({ doing: [['P']], review: kids(3, 'P') }))
  const view = await h.mount()
  await view.pick('review')
  await view.ui.press({ key: 'toggle-review:P' })
  expect(shows(await view.lanes(), 'Pk0')).toBe(false)
  h.setup.board = text({ doing: [['P']], review: kids(4, 'P') })
  h.setup.mtimeMs = 9
  await h.clock.advance(8000)
  const d = await view.lanes()
  expect([d.includes('toggle-review:P'), shows(d, 'Pk0'), shows(d, 'Pk3')]).toEqual([true, false, false])
  await view.ui.unmount()
})
