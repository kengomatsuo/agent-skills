/** A card as the board script writes it: `- **ID** text · field: value · note`. */
export type Field = { key: string; value: string }
export type Card = { id: string; title: string; fields: Field[]; notes: string[]; blockedBy: string[]; legacyBlockedBy: string[]; parent: string | null }
export type Column = { key: string; name: string; hint: string; cards: Card[] }
export type Board = { title: string; columns: Column[]; done: number; total: number; percent: number; archived: Card[] }

const ID = /^- \*\*([\w.-]+)\*\*\s?(.*)$/
const STANDARD = ['backlog', 'ready', 'doing', 'review', 'done']
const DONE_COLUMNS = ['review', 'done']
const FIELD = /^([a-z][a-z-]{0,23}|blocked by|done when): ([\s\S]*)$/
const LEGACY_BLOCK = /\bblocked by:? ([\w.-]+(?:\s*,\s*[\w.-]+)*)/gi
/** The first word of each part: a hand-written "T4 (same file)" names T4 alone, as in the board script. */
const ids = (s: string): string[] => s.split(',').map(x => x.trim().split(/\s/)[0]!).filter(Boolean)

export const decode = (s: string): string => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/** One line of plain text: no markdown marks, no entities. */
export const plain = (s: string): string =>
  decode(s)
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()

export const clip = (s: string, max: number): string =>
  s.length <= max ? s : `${s.slice(0, Math.max(1, max - 1)).trimEnd()}…`

export function parseCard(id: string, rest: string): Card {
  const parts = rest.split(' · ')
  const fields: Field[] = []
  const notes: string[] = []
  for (const part of parts.slice(1)) {
    const text = part.trim()
    const field = text.match(FIELD)
    if (field) fields.push({ key: field[1]!, value: field[2]!.trim() })
    else if (text) notes.push(text)
  }
  const listed = fields.find(f => f.key === 'blocked by')
  const legacy = [...rest.matchAll(LEGACY_BLOCK)].flatMap(m => ids(m[1]!))
  return {
    id,
    title: parts[0]!.trim(),
    fields,
    notes,
    blockedBy: listed ? ids(listed.value) : [],
    legacyBlockedBy: legacy,
    parent: fields.find(f => f.key === 'parent')?.value.split(/[\s,]/)[0] || null,
  }
}

/* "## Needs review" is the review column since 2026-11-04 (pos 6bb68cb2b, board.ts STANDARD); keyed by its first word it
   read as an unknown "needs" lane, so every board showed Review 0 and its cards in a nameless lane (owner screenshot). */
const columnKey = (heading: string) => {
  const key = heading.split(/[\s(]/)[0]!.toLowerCase()
  return key === 'needs' && /^needs\s+review\b/i.test(heading) ? 'review' : key
}
const titleCase = (key: string) => key.charAt(0).toUpperCase() + key.slice(1)

/** `archive` is the ARCHIVE.md beside the board: its cards under `## Done` count as done, outside the progress figure. */
export function parseBoard(text: string, archive = ''): Board {
  let title = ''
  const columns: Column[] = []
  let column: Column | null = null
  for (const line of text.split(/\r?\n/)) {
    if (!title && line.startsWith('# ')) title = line.slice(2).replace(/:\s*board\s*$/i, '').trim()
    if (line.startsWith('## ')) {
      const heading = line.slice(3).trim()
      const key = columnKey(heading)
      column = columns.find(c => c.key === key) ?? null
      if (!column && STANDARD.includes(key)) {
        column = { key, name: heading.replace(/\s*\(.*\)\s*$/, ''), hint: heading.match(/\(([^)]*)\)/)?.[1] ?? '', cards: [] }
        columns.push(column)
      }
      continue
    }
    const card = line.match(ID)
    if (card && column) column.cards.push(parseCard(card[1]!, card[2]!))
  }
  for (const key of STANDARD)
    if (!columns.some(c => c.key === key)) columns.push({ key, name: key === 'review' ? 'Needs review' : titleCase(key), hint: '', cards: [] })
  columns.sort((a, b) => STANDARD.indexOf(a.key) - STANDARD.indexOf(b.key))
  const total = columns.reduce((n, c) => n + c.cards.length, 0)
  const done = columns.filter(c => DONE_COLUMNS.includes(c.key)).reduce((n, c) => n + c.cards.length, 0)
  const archived = archive ? (parseBoard(archive).columns.find(c => c.key === 'done')?.cards ?? []) : []
  return { title: title || 'Board', columns, done, total, percent: total ? Math.floor((done * 100) / total) : 0, archived }
}

export function findCard(board: Board, id: string): { card: Card; column: Column } | null {
  for (const column of board.columns) {
    const card = column.cards.find(c => c.id === id)
    if (card) return { card, column }
  }
  return null
}

const isDone = (board: Board, id: string) =>
  board.archived.some(c => c.id === id) || DONE_COLUMNS.includes(findCard(board, id)?.column.key ?? '')

/** The blockers still open: not in Review or Done, nor archived. A legacy "blocked by" word that names no card, or the card itself, is prose and skipped. */
export function openBlockers(board: Board, card: Card): { id: string; column: string }[] {
  const wanted = [...card.blockedBy, ...card.legacyBlockedBy.filter(id => id !== card.id && (findCard(board, id) || board.archived.some(c => c.id === id)))]
  return [...new Set(wanted)].filter(id => !isDone(board, id)).map(id => ({ id, column: findCard(board, id)?.column.name ?? 'Unknown' }))
}

/** A parent's children on the board, with the count of those done (archived children are done). */
export function childrenOf(board: Board, id: string): { kids: { id: string; column: string }[]; done: number; total: number } {
  const kids = board.columns.flatMap(c => c.cards.filter(k => k.parent === id).map(k => ({ id: k.id, column: c.name })))
  const archived = board.archived.filter(k => k.parent === id).length
  return { kids, done: archived + kids.filter(k => isDone(board, k.id)).length, total: kids.length + archived }
}

const FIELD_OF = (card: Card, key: string) => card.fields.find(f => f.key === key)?.value

const ROLLUP_CLAIM = /^rollup\b/
const ROLLED_UP = /^rolled up\b/

/** The card face's meta: who holds it, its commit, its notes. The roll-up script's own claim is a mark, never a holder. */
export function chipsFor(card: Card): string[] {
  const chips: string[] = []
  const claim = FIELD_OF(card, 'claim')
  if (claim && !ROLLUP_CLAIM.test(claim)) chips.push(claim.split(' ')[0]!)
  const commit = FIELD_OF(card, 'commit')
  if (commit && /^[0-9a-f]{7,}$/i.test(commit)) chips.push(commit.slice(0, 7))
  if (card.notes.length) chips.push(`${card.notes.length} ${card.notes.length === 1 ? 'note' : 'notes'}`)
  return chips.slice(0, 3)
}

/** The roll-up mark, read only from what the board script wrote on the line; a card moved by hand has none. */
export function markOf(card: Card, laneKey: string): 'reopened' | 'rolled up' | null {
  const claim = FIELD_OF(card, 'claim')
  if (laneKey === 'doing') return claim && ROLLUP_CLAIM.test(claim) ? 'reopened' : null
  if (laneKey !== 'review' && laneKey !== 'done') return null
  const check = FIELD_OF(card, 'check')
  return (check && ROLLED_UP.test(check)) || FIELD_OF(card, 'commit') === 'rollup' ? 'rolled up' : null
}

type Located = { card: Card; lane: string; name: string }
type Index = { byId: Map<string, Located>; kids: Map<string, Located[]>; archivedKids: Map<string, number>; archived: Map<string, Card> }
const indexes = new WeakMap<Board, Index>()

function indexOf(board: Board): Index {
  const known = indexes.get(board)
  if (known) return known
  const index: Index = { byId: new Map(), kids: new Map(), archivedKids: new Map(), archived: new Map() }
  for (const column of board.columns)
    for (const card of column.cards) {
      const at = { card, lane: column.key, name: column.name }
      if (!index.byId.has(card.id)) index.byId.set(card.id, at)
      if (card.parent && card.parent !== card.id) index.kids.set(card.parent, [...(index.kids.get(card.parent) ?? []), at])
    }
  for (const card of board.archived) if (!index.archived.has(card.id)) index.archived.set(card.id, card)
  for (const card of board.archived) if (card.parent) index.archivedKids.set(card.parent, (index.archivedKids.get(card.parent) ?? 0) + 1)
  indexes.set(board, index)
  return index
}

/** A parent's progress over its direct children: Review plus Done is finished, archived children count as Done. */
export type Figure = { total: number; done: number; review: number; finished: number; by: Record<string, number> }

export function figureOf(board: Board, id: string): Figure {
  const index = indexOf(board)
  const by: Record<string, number> = {}
  const kids = index.kids.get(id) ?? []
  for (const k of kids) by[k.lane] = (by[k.lane] ?? 0) + 1
  const archived = index.archivedKids.get(id) ?? 0
  const done = (by.done ?? 0) + archived
  const review = by.review ?? 0
  return { total: kids.length + archived, done, review, finished: done + review, by }
}

/** One lane as a tree. A card with children on the board has no status of its own and is never drawn as itself: it is a group (a header) in each lane that holds one of its descendants, and the cards are the leaves. A group whose own parent is also a parent nests inside that parent's group. `card` is the archived card, or null when the parent is on neither file. */
export type TreeNode = { kind: 'leaf' | 'group'; id: string; card: Card | null; fig: Figure; kids: TreeNode[]; line: number }

export function laneTree(board: Board, laneKey: string): TreeNode[] {
  const index = indexOf(board)
  const here = board.columns.find(c => c.key === laneKey)?.cards ?? []
  const parentOf = (id: string): string | null => (index.byId.get(id)?.card ?? index.archived.get(id))?.parent ?? null
  const top: TreeNode[] = []
  const groups = new Map<string, TreeNode>()
  const seenLeaf = new Set<string>()
  const sorted = (nodes: TreeNode[]) => nodes.sort((a, b) => a.line - b.line)
  here.forEach((c, line) => {
    if (seenLeaf.has(c.id) || index.kids.has(c.id)) return
    seenLeaf.add(c.id)
    /** The chain of parents above the card, outermost first; a cycle or a self-parent ends it. */
    const chain: string[] = []
    const seen = new Set([c.id])
    for (let q = c.parent; q && !seen.has(q); q = parentOf(q)) {
      chain.unshift(q)
      seen.add(q)
    }
    let into = top
    let path = ''
    for (const id of chain) {
      path += `/${id}`
      let g = groups.get(path)
      if (!g) {
        g = { kind: 'group', id, card: index.byId.get(id)?.card ?? index.archived.get(id) ?? null, fig: figureOf(board, id), kids: [], line }
        groups.set(path, g)
        into.push(g)
      }
      g.line = Math.min(g.line, line)
      into = g.kids
    }
    into.push({ kind: 'leaf', id: c.id, card: c, fig: figureOf(board, c.id), kids: [], line })
  })
  for (const g of groups.values()) sorted(g.kids)
  return sorted(top)
}

/** Cards a tree holds: the leaves, groups not counted. */
export const treeCount = (nodes: TreeNode[]): number => nodes.reduce((n, x) => n + (x.kind === 'leaf' ? 1 : 0) + treeCount(x.kids), 0)

/** A lane's tree as the rows the pane's Client draws: flat in reading order, `d` the depth, so props stay shallow at any depth. A `parent` row is a group header, never a card with a lane of its own. */
export type Row = {
  t: 'card' | 'parent'
  d: number
  id: string
  title?: string
  meta?: string[]
  mark?: string
  blocked?: true
  done?: true
  /** A parent's figure: finished, total, done (archived included), review, and children per lane. */
  fin?: number
  tot?: number
  dn?: number
  rv?: number
  by?: Record<string, number>
  /** Rows a toggle reveals: the direct children here. */
  n?: number
  /** A parent with no card on the board (archived or on neither file): there is nothing to open. */
  gone?: true
}

const TITLE_CHARS = 80

export function laneRows(board: Board, laneKey: string): Row[] {
  const index = indexOf(board)
  const finished = laneKey === 'review' || laneKey === 'done'
  const out: Row[] = []
  const walk = (node: TreeNode, d: number) => {
    const { card, fig } = node
    if (node.kind === 'group') {
      const meta = card ? chipsFor(card) : []
      out.push({
        t: 'parent',
        d,
        id: node.id,
        title: card ? clip(plain(card.title), TITLE_CHARS) : '',
        ...(meta.length ? { meta } : {}),
        ...(card && openBlockers(board, card).length ? { blocked: true as const } : {}),
        fin: fig.finished,
        tot: fig.total,
        dn: fig.done,
        rv: fig.review,
        by: fig.by,
        n: node.kids.length,
        ...(index.byId.has(node.id) ? {} : { gone: true as const }),
      })
    } else if (card) {
      const meta = chipsFor(card)
      const mark = markOf(card, laneKey)
      out.push({
        t: 'card',
        d,
        id: card.id,
        title: clip(plain(card.title), TITLE_CHARS),
        ...(meta.length ? { meta } : {}),
        ...(mark ? { mark } : {}),
        ...(openBlockers(board, card).length ? { blocked: true as const } : {}),
        ...(finished ? { done: true as const } : {}),
      })
    }
    for (const k of node.kids) walk(k, d + 1)
  }
  for (const n of laneTree(board, laneKey)) walk(n, 0)
  return out
}

/** Cells of a bar `width` wide: Done green, Review purple, the rest dim. A part above zero takes a cell; a bar is full only when whole. */
export function barCells(fig: Pick<Figure, 'total' | 'done' | 'review' | 'finished'>, width: number): { done: number; review: number; rest: number } {
  const cells = (n: number) => (n <= 0 ? 0 : n >= fig.total ? width : Math.max(1, Math.min(width - 1, Math.round((n / fig.total) * width))))
  const finished = cells(fig.finished)
  const share = Math.round((fig.done / fig.total) * width)
  const done = fig.done >= fig.total ? width : fig.done ? Math.max(1, Math.min(finished - (fig.review ? 1 : 0), share)) : 0
  const green = Math.min(finished, done)
  return { done: green, review: finished - green, rest: width - finished }
}

/** How many leading items of `lengths` fit in `room` cells with `gap` cells between them; an item that does not fit is left out whole, and so is every one after it. */
export function fitItems(lengths: number[], room: number, gap: number): number {
  let used = 0
  for (let i = 0; i < lengths.length; i++) {
    used += lengths[i]! + (i ? gap : 0)
    if (used > room) return i
  }
  return lengths.length
}

/** The lanes' measures on each surface; the gaps and header around them are register.tsx's. Desktop: a 6 px pill bar (a third of a row), half-row spacing, and a rounded Box with paddingX 1 costs 18 px across (2.25 cells); terminal: a one-row bar of filled cells, whole-cell spacing, and that Box costs 4 cells. A surface not named draws as desktop. */
export type Metrics = { barH: number; barRound: boolean; py: number; gap: number; tight: number; edge: number; boldPerCell: number; textPerCell: number }
export const metrics = (surface?: string): Metrics =>
  surface === 'terminal'
    ? { barH: 1, barRound: false, py: 0, gap: 0, tight: 0, edge: 4, boldPerCell: 1, textPerCell: 1 }
    : { barH: 1 / 3, barRound: true, py: 0.5, gap: 0.5, tight: 0.25, edge: 2.25, boldPerCell: 1.25, textPerCell: 1.25 }

const FONT = "-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',sans-serif"
const xml = (s: string): string => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)
const charEm = (ch: string): number => (/[\s.,:;'|!il1()[\]]/.test(ch) ? 0.3 : /[A-Zmw@%]/.test(ch) ? 0.72 : 0.56)
export const textWidth = (s: string, size: number): number => [...s].reduce((w, ch) => w + charEm(ch) * size, 0)

/** Cuts `s` to `maxW` pixels of system text, with an ellipsis when cut. */
export function fitText(s: string, size: number, maxW: number): string {
  if (textWidth(s, size) <= maxW) return s
  let out = ''
  for (const ch of s) {
    if (textWidth(out + ch + '…', size) > maxW) break
    out += ch
  }
  return out + '…'
}

/** The board's title, figure and a thin bar. */
export function headerSvg(W: number, title: string, figure: string, percent: number): string {
  const right = `${figure}  ${percent}%`
  const name = fitText(title, 14, Math.max(60, W - textWidth(right, 12.5) - 16))
  const fill = Math.round((W * percent) / 100)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="44" viewBox="0 0 ${W} 44"><style>.t{fill:#1f1f1f}.m{fill:#8a8a8a}.k{fill:#e4e4e2}@media (prefers-color-scheme: dark){.t{fill:#ececec}.m{fill:#9a9a9a}.k{fill:#2c2c2c}}</style>
<text class="t" x="0" y="17" font-family="${FONT}" font-size="14" font-weight="600">${xml(name)}</text>
<text class="m" x="${W}" y="17" text-anchor="end" font-family="${FONT}" font-size="12.5" font-variant-numeric="tabular-nums">${xml(right)}</text>
<rect class="k" x="0" y="30" width="${W}" height="6" rx="3"/><rect x="0" y="30" width="${fill}" height="6" rx="3" fill="#5fbf8f"/></svg>`
}
