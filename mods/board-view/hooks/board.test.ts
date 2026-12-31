import { expect, test } from 'claude-code/testing'
import { childrenOf, findCard, openBlockers, parseBoard } from './board'

const LONG = 'x'.repeat(1500)
const BOARD = [
  '# Debt review 2026-10: board',
  '',
  '## Dropped',
  '- **OLD-1** A card outside the five columns is not on the board',
  '',
  '## Backlog',
  `- **HR-T7-walk** Android phone and tablet \`walks\` · source: HR-T7 builder 2026-10-15 · iPhone part 2026-10-20: contracts ${LONG}`,
  '- **ADV-1** Pin search_path &lt;empty&gt; · source: docs/plans/advisor-cleanup.md',
  '',
  '## Ready',
  '',
  '## Doing (limit 1 per session)',
  '- **SYNC-T12b** Sync the queue · claim: fixer 2026-10-20T09:00:00Z',
  '',
  '## Review',
  '- **CM-T15** Chart · commit: owner · check: bun test 18 pass',
].join('\n')

test('a board with Windows line ends parses into its five columns with counts and progress', () => {
  const board = parseBoard(BOARD.replaceAll('\n', '\r\n'))
  expect(board.title).toBe('Debt review 2026-10')
  expect(board.columns.map(c => c.key)).toEqual(['backlog', 'ready', 'doing', 'review', 'done'])
  expect(board.columns.map(c => c.cards.length)).toEqual([2, 0, 1, 1, 0])
  expect(board.columns[2]!.name).toBe('Doing')
  expect(board.columns[2]!.hint).toBe('limit 1 per session')
  expect([board.done, board.total, board.percent]).toEqual([1, 4, 25])
})

test('a card splits into title, named fields and notes', () => {
  const { card, column } = findCard(parseBoard(BOARD), 'HR-T7-walk')!
  expect(column.key).toBe('backlog')
  expect(card.title).toBe('Android phone and tablet `walks`')
  expect(card.fields).toEqual([{ key: 'source', value: 'HR-T7 builder 2026-10-15' }])
  expect(card.notes.length).toBe(1)
  expect(card.notes[0]!.length).toBeGreaterThan(1500)
})

const LINKED = [
  '# Links: board',
  '## Backlog',
  '- **P** Parent card',
  '- **A** Waits on field · blocked by: B, Z9 · done when: B lands',
  '- **L** Waits on legacy · note: blocked by B and by the lock, never blocked by L',
  '- **W** Legacy prose only blocked by nothing',
  '## Doing',
  '- **B** Blocker',
  '- **K1** Child one · parent: P',
  '## Review',
  '- **K2** Child two · parent: P',
  '## Done',
  '- **Z9** Old blocker',
].join('\n')
const ARCHIVE = ['# Archive', '## Done', '- **Z1** Archived child · parent: P', '- **Z2** Archived blocker', ''].join('\n')

test('a blocked by field lists its blockers and the open ones are those not in Review, Done or the archive', () => {
  const board = parseBoard(LINKED.replace('B, Z9', 'B (same file), Z9, Z2, GONE'), ARCHIVE)
  const a = findCard(board, 'A')!.card
  expect(a.blockedBy).toEqual(['B', 'Z9', 'Z2', 'GONE'])
  expect(a.fields).toEqual([{ key: 'blocked by', value: 'B (same file), Z9, Z2, GONE' }, { key: 'done when', value: 'B lands' }])
  expect(openBlockers(board, a)).toEqual([{ id: 'B', column: 'Doing' }, { id: 'GONE', column: 'Unknown' }])
})

test('the legacy text form blocks too, and a word that names no card is not a blocker', () => {
  const board = parseBoard(LINKED)
  const l = findCard(board, 'L')!.card
  expect(l.legacyBlockedBy).toContain('B')
  expect(openBlockers(board, l)).toEqual([{ id: 'B', column: 'Doing' }])
  expect(openBlockers(board, findCard(board, 'W')!.card)).toEqual([])
})

test('a child names its parent and the parent counts children done, archived ones included', () => {
  const board = parseBoard(LINKED, ARCHIVE)
  expect(findCard(board, 'K1')!.card.parent).toBe('P')
  const { kids, done, total } = childrenOf(board, 'P')
  expect(kids).toEqual([{ id: 'K1', column: 'Doing' }, { id: 'K2', column: 'Review' }])
  expect([done, total]).toEqual([2, 3])
  expect(board.total).toBe(8)
})

test('a Needs review heading is the review column, and a board without one gets that name', () => {
  const board = parseBoard(BOARD.replace('## Review', '## Needs review'))
  expect(board.columns.map(c => c.key)).toEqual(['backlog', 'ready', 'doing', 'review', 'done'])
  expect(board.columns[3]!.name).toBe('Needs review')
  expect(board.columns[3]!.cards.map(c => c.id)).toEqual(['CM-T15'])
  expect(parseBoard('## Doing').columns[3]!.name).toBe('Needs review')
})
