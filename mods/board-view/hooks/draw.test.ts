import { expect, mock, test } from 'claude-code/testing'
import type { FsEntry } from 'claude-code'

/* The drawn pane (HR-BV-TREE v2, direction S): every parent and card is a rounded Box, a bar is Boxes, nesting is containment. */

type Spec = [id: string, parent?: string | null, extra?: string]
const LANES = ['Backlog', 'Ready', 'Doing', 'Review', 'Done']
const card = ([id, parent, extra]: Spec) => `- **${id}** Card ${id}${parent ? ` · parent: ${parent}` : ''}${extra ? ` · ${extra}` : ''}`
const text = (lanes: Record<string, Spec[]>) => ['# Draw: board', ...LANES.flatMap(name => [`## ${name}`, ...(lanes[name.toLowerCase()] ?? []).map(card), ''])].join('\n')

const ROOT = '/repo'
const FILE = 'BOARD' + '.md'
const entry = (name: string, kind: 'dir' | 'file'): FsEntry => ({ name, kind, size: 0, mtimeMs: 5, isLink: false })

type El = { type: string; props?: Record<string, unknown>; children?: (El | string)[] }
const kidsOf = (el: El): El[] => (el.children ?? []).filter((c): c is El => typeof c !== 'string')
const walk = (el: El | string, visit: (e: El, depth: number) => void, depth = 0) => {
  if (typeof el === 'string') return
  visit(el, depth)
  for (const c of el.children ?? []) walk(c, visit, depth + 1)
}
const find = (el: El, key: string): El | undefined => {
  let hit: El | undefined
  walk(el, e => {
    if (!hit && e.props?.key === key) hit = e
  })
  return hit
}
const textsOf = (el: El): string[] => {
  const out: string[] = []
  walk(el, e => {
    for (const c of e.children ?? []) if (typeof c === 'string') out.push(c)
    if (e.type === 'Button' && typeof e.props?.label === 'string') out.push(e.props.label)
  })
  return out
}

async function mount($: any, on: any, board: string, surface: 'terminal' | 'desktop') {
  mock.clock(on)
  on('session.cwd', () => ({ value: ROOT }))
  on('fs.exists', (_$: any, e: any) => ({ value: String(e.path) === `${ROOT}/.git` }))
  on('fs.list', (_$: any, e: any) => ({ value: String(e.path) === `${ROOT}/docs/plans` ? [entry('job', 'dir')] : String(e.path).endsWith('/job') ? [entry(FILE, 'file')] : [] }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 5, isLink: false } }))
  on('fs.read', () => ({ value: board }))
  on('ui.panes', () => ({ value: [{ id: 'board', title: 'Board', isShown: true, isFocused: false, isPlaced: true }] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const ui: any = await $.ui.mount({ plugin: 'board-view', surface, component: 'Pane', requestId: 'board', props: { title: 'Board', isFocused: false, bodyColumns: 40, placement: 'dock' } } as never)
  const tree = async () => (await ui.drawn({ in: 'lanes' })) as El
  return { ui, tree, pick: (lane: string) => ui.press({ key: `lane-pick-${lane}` }) }
}

/** Doing: V1 > (N00 > R00 > R00.30); HR in the lane directly. Review: kids of V1. */
const NESTED = text({
  doing: [['V1'], ['V1-N00', 'V1'], ['V1-R00', 'V1-N00'], ['V1-R00.30', 'V1-R00'], ['V1-D10', 'V1'], ['HR']],
  review: [['D10.1', 'V1-D10'], ['D10.2', 'V1-D10', 'claim: rollup 2026-10-26T09:33:00Z'], ['V1-Z', 'V1'], ['LOOSE']],
  done: [['V1-X', 'V1']],
})

test('a parent is a round Box holding its head with the bar, and its cards inside it, at any depth', async ($, on) => {
  const view = await mount($, on, NESTED, 'terminal')
  await view.pick('doing')
  const t = await view.tree()
  const v1 = find(t, 'sec-doing:V1')!
  const [head, ...below] = kidsOf(v1)
  expect(textsOf(head!).join('')).toContain('2/4 2↻ 1⊙ 1✓')
  // containment: lane > V1 > N00 > R00 > R00.30, with HR a card directly in the lane
  const n00 = find(v1, 'sec-doing:V1-N00')!
  expect(below).toContain(n00)
  const r00 = find(n00, 'sec-doing:V1-R00')!
  expect(kidsOf(n00)).toContain(r00)
  expect(kidsOf(r00).some(k => k.props?.key === 'box-V1-R00.30')).toBe(true)
  const lane = find(t, 'lane-doing')!
  expect(['box-HR', 'sec-doing:V1'].every(key => kidsOf(lane).some(k => k.props?.key === key))).toBe(true)
  expect([lane, v1, find(t, 'seg-doing')!].map(b => [b.props?.backgroundColor, b.props?.borderColor])).toEqual([[undefined, '#80808040'], [undefined, '#80808040'], [undefined, 'text']])
  await view.ui.unmount()
})

test('a lane of 40 parents with 5 cards each, all open, places about 100 cards and every group past them waits behind +N', async ($, on) => {
  const specs: Spec[] = Array.from({ length: 40 }, (_, p): Spec[] => [[`P${p}`], ...Array.from({ length: 5 }, (_, k): Spec => [`P${p}k${k}`, `P${p}`])]).flat()
  const view = await mount($, on, text({ doing: specs }), 'desktop')
  await view.pick('doing')
  for (let round = 0; round < 4; round++) {
    const pending: string[] = []
    walk(await view.tree(), e => {
      if (e.type === 'Button' && e.props?.label === '▸') pending.push(String(e.props.key))
    })
    for (const key of pending) await view.ui.press({ key })
  }
  const t = await view.tree()
  let cards = 0
  walk(t, e => {
    if (/^(box|sec)-/.test(String(e.props?.key ?? ''))) cards++
  })
  expect(cards).toBeGreaterThan(100)
  expect(cards).toBeLessThan(130)
  expect(JSON.stringify(t)).toContain('"label":"+5"')
  expect(JSON.stringify(t).length).toBeLessThan(100_000)
  await view.ui.unmount()
})
