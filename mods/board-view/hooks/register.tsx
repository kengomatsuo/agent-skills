import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, RenderInput, Space, TextProps } from 'claude-code'

import type { BoardViewState } from '../types'
import { childrenOf, clip, decode, figureOf, findCard, headerSvg, laneRows, openBlockers, parseBoard, plain } from './board'
import type { CardDetail, LaneColors, LaneData, LanesProps } from './lanes'
import type { Board, Card, Column } from './board'

const PANE = 'board'
const POLL_MS = 4000
/** A lane keeps this many cells; a narrow pane scrolls sideways. */
const LANE = 34
const LANE_FILL = '#8080801f'
const HAIRLINE = '#80808040'
/** A new board file is looked for this seldom; a pane opening and a press on the picker look at once. */
const RESCAN_MS = 300_000
/** Every this many ticks the timer asks the engine whether the pane is still there. */
const PANE_CHECK_TICKS = 15

const view = atom({ plugin: 'board-view', key: 'view' } as const, { openId: null, chosen: null } as BoardViewState)
const stamp = atom({ plugin: 'board-view', key: 'stamp' } as const, 0)

const COLOR: Record<string, string> = {
  backlog: 'inactive',
  ready: 'suggestion',
  doing: 'warning',
  review: 'merged',
  done: 'success',
}
const FIELD_LABEL: Record<string, string> = {
  source: 'Source',
  claim: 'Claimed by',
  commit: 'Commit',
  check: 'Checked',
  'blocked by': 'Blocked by',
}

type Loaded = { root: string; boards: string[]; path: string; mtimeMs: number; archiveMtimeMs: number; board: Board }
type Status = { kind: 'none'; root: string } | { kind: 'failed'; reason: string } | ({ kind: 'ready' } & Loaded)

let cache: Status | null = null
let scannedAt = 0
let rootCache: { cwd: string; root: string } | null = null
let ticker: { cancel: () => void } | null = null

/** Gaps in cells; a graphical surface takes halves. */
type Gaps = { xs: Space; sm: Space; md: Space }
type Ui = ReturnType<EngineInterface['ui']['resolve']>
type TextNode = TextProps & { children?: unknown }

/** Text without the props this engine build still refuses. */
const textFor = (ui: Ui) => (props: TextNode) => {
  const { size: _size, mono: _mono, tabular: _tabular, weight, ...rest } = props
  return ui.Text({ ...rest, ...(weight === 'semibold' || weight === 'bold' ? { bold: true } : {}) } as never)
}

const gapsFor = (surface: string): Gaps => (surface === 'terminal' ? { xs: 0, sm: 1, md: 1 } : { xs: 0.5, sm: 1, md: 2 })

/** A terminal drops a hex colour's alpha, so a translucent fill turns solid there: borders alone mark the lanes, the wells and the shown segment. */
const colorsFor = (surface: string): LaneColors => ({
  hairline: HAIRLINE,
  card: 'composerSidebarBackground',
  ...(surface === 'terminal' ? { laneEdge: HAIRLINE, shownEdge: 'text' } : { fill: LANE_FILL, well: '#0000001a', laneEdge: LANE_FILL, shownEdge: LANE_FILL }),
})

const parent = (dir: string) => dir.replace(/[\\/][^\\/]+[\\/]?$/, '')
const join = (dir: string, name: string) => `${dir.replace(/[\\/]$/, '')}/${name}`
const relative = (root: string, path: string) => (path.startsWith(root) ? path.slice(root.length + 1) : path)

/** In a linked worktree `.git` is a file reading "gitdir: <main>/.git/worktrees/<name>"; answers <main>, or null for a normal checkout. */
async function worktreeMain($: EngineInterface, dir: string): Promise<string | null> {
  try {
    const gitFile = join(dir, '.git')
    if ((await $.fs.stat(gitFile)).kind !== 'file') return null
    const target = /^gitdir:\s*(.+?)\s*$/m.exec(await $.fs.read(gitFile))?.[1]
    if (!target) return null
    const gitdir = /^([\\/]|[A-Za-z]:)/.test(target) ? target : join(dir, target)
    return /^(.+)[\\/]\.git[\\/]worktrees[\\/][^\\/]+[\\/]?$/.exec(gitdir)?.[1] ?? null
  } catch {
    return null
  }
}

async function gitRoot($: EngineInterface, start: string): Promise<string> {
  for (let dir = start; dir; ) {
    if (await $.fs.exists(join(dir, '.git'))) return (await worktreeMain($, dir)) ?? dir
    const up = parent(dir)
    if (!up || up === dir) break
    dir = up
  }
  return start
}

async function findBoards($: EngineInterface, dir: string, depth: number): Promise<{ path: string; mtimeMs: number }[]> {
  const entries = await $.fs.list(dir).catch(() => [])
  const found: { path: string; mtimeMs: number }[] = []
  for (const entry of entries) {
    if (entry.kind === 'file' && entry.name === 'BOARD.md') found.push({ path: join(dir, entry.name), mtimeMs: entry.mtimeMs })
    else if (entry.kind === 'dir' && depth > 0 && !entry.name.startsWith('.') && entry.name !== 'node_modules')
      found.push(...(await findBoards($, join(dir, entry.name), depth - 1)))
  }
  return found
}

/** The board's and its archive's modification times from one listing of their folder; 0 for a file that is not there. */
async function stamps($: EngineInterface, boardPath: string): Promise<{ board: number; archive: number }> {
  const entries = await $.fs.list(parent(boardPath))
  const mtime = (name: string) => entries.find(e => e.kind === 'file' && e.name === name)?.mtimeMs ?? 0
  return { board: mtime('BOARD.md'), archive: mtime('ARCHIVE.md') }
}

async function rootOf($: EngineInterface): Promise<string> {
  const cwd = await $.session.cwd()
  if (rootCache?.cwd !== cwd) rootCache = { cwd, root: await gitRoot($, cwd) }
  return rootCache.root
}

/** Reads the board when its file or its archive changed; answers whether the pane must redraw. */
async function load($: EngineInterface): Promise<boolean> {
  try {
    if (cache && Date.now() - scannedAt < RESCAN_MS) {
      if (cache.kind !== 'ready') return false
      const now = await stamps($, cache.path)
      if (now.board === cache.mtimeMs && now.archive === cache.archiveMtimeMs) return false
    }
    scannedAt = Date.now()
    const root = await rootOf($)
    const found = (await findBoards($, join(root, 'docs/plans'), 4)).sort((a, b) => b.mtimeMs - a.mtimeMs)
    if (!found.length) {
      const changed = cache?.kind !== 'none'
      cache = { kind: 'none', root }
      return changed
    }
    const { chosen } = await read($, view)
    const pick = found.find(f => f.path === chosen) ?? found[0]!
    const now = await stamps($, pick.path)
    const boards = found.map(f => f.path)
    if (
      cache?.kind === 'ready' &&
      cache.path === pick.path &&
      cache.mtimeMs === now.board &&
      cache.archiveMtimeMs === now.archive &&
      cache.boards.join() === boards.join()
    )
      return false
    const text = await $.fs.read(pick.path)
    const archive = now.archive ? await $.fs.read(join(parent(pick.path), 'ARCHIVE.md')).catch(() => '') : ''
    cache = { kind: 'ready', root, boards, path: pick.path, mtimeMs: now.board, archiveMtimeMs: now.archive, board: parseBoard(text, archive) }
    return true
  } catch (err) {
    cache = { kind: 'failed', reason: String((err as Error)?.message ?? err) }
    return true
  }
}

async function refresh($: EngineInterface) {
  if (await load($)) await update($, stamp, n => n + 1)
}

/** Polls the board folder only while the pane is open; the engine has no file watcher (`$.fs` reads, lists and stats). */
function startTicker($: EngineInterface) {
  if (ticker) return
  let ticks = 0
  ticker = $.clock.every(POLL_MS, () => {
    void (async () => {
      if (++ticks % PANE_CHECK_TICKS === 0 && !(await isOpen($))) return stopTicker()
      await refresh($)
    })()
  })
}

function stopTicker() {
  ticker?.cancel()
  ticker = null
}

async function isOpen($: EngineInterface) {
  return (await $.ui.panes()).some(p => p.id === PANE)
}

/** Every card of a column, as flat tree rows with titles cut to 80 characters, so the props stay under the engine's 100,000. */
function lanesOf(board: Board): LaneData[] {
  return board.columns.map(column => {
    const rows = laneRows(board, column.key)
    return { key: column.key, name: column.name, color: COLOR[column.key] ?? 'inactive', count: rows.filter(r => r.t === 'card').length, hint: column.hint, rows }
  })
}

/** A card's fields as labelled text, then what the links add: its open blockers and its children with their columns. */
function detailFields(board: Board, card: Card): { label: string; value: string }[] {
  const list = (items: { id: string; column: string }[]) => items.map(i => `- ${i.id} · ${i.column}`).join('\n')
  const fields = card.fields.map(f => ({ label: FIELD_LABEL[f.key] ?? f.key.charAt(0).toUpperCase() + f.key.slice(1), value: decode(f.value) }))
  const open = openBlockers(board, card)
  const { kids } = childrenOf(board, card.id)
  if (open.length) fields.push({ label: 'Open blockers', value: list(open) })
  if (kids.length) fields.push({ label: 'Children', value: list(kids) })
  return fields
}

/** What the lanes region draws: the lanes, or one card's full text over them. */
function lanesProps(board: Board, path: string, openId: string | null, surface: string): LanesProps {
  const found = openId ? findCard(board, openId) : null
  const detail: CardDetail | null = found
    ? {
        id: found.card.id,
        columnKey: figureOf(board, found.card.id).total ? '' : found.column.key,
        columnName: figureOf(board, found.card.id).total ? '' : found.column.name,
        title: decode(found.card.title),
        blocked: openBlockers(board, found.card).length > 0,
        fields: detailFields(board, found.card),
        notes: found.card.notes.map(decode),
      }
    : null
  return { lanes: lanesOf(board), board: path, minWidth: LANE, ...colorsFor(surface), surface, detail }
}

/** The surface the pane last drew on; a Client cannot name its own, and `ui.message` carries none. */
let lastSurface = 'desktop'

async function drawPane($: EngineInterface, e: RenderInput<'Pane'>) {
  lastSurface = e.surface
  await read($, stamp)
  const state = await read($, view)
  if (!cache) await load($)
  startTicker($)
  const ui = $.ui.resolve(e)
  const { Box, Button } = ui
  const Text = textFor(ui)
  const width = Math.max(30, e.props.bodyColumns || 60)
  const gap = gapsFor(e.surface)
  const status = cache!

  if (status.kind === 'failed')
    return (
      <Box flexDirection="column" gap={gap.xs}>
        <Text weight="semibold">The board could not be read</Text>
        <Text dimColor>{status.reason}</Text>
      </Box>
    )
  if (status.kind === 'none')
    return (
      <Box flexDirection="column" gap={gap.xs}>
        <Text weight="semibold">No board in this project</Text>
        <Text dimColor>The pane shows docs/plans/**/BOARD.md under {status.root}.</Text>
      </Box>
    )

  const { board } = status
  const setView = (fn: (v: BoardViewState) => BoardViewState) => update($, view, fn)
  const dot = (key: string) => <Text color={COLOR[key] ?? 'inactive'}>●</Text>

  const opened = state.openId ? findCard(board, state.openId) : null
  if (opened && !('Client' in ui)) return drawCard(ui, Text, gap, board, opened.card, opened.column, dot, () => setView(v => ({ ...v, openId: null })))

  const W = Math.max(240, Math.min(1600, width * 8 - 8))
  const figure = `${board.done}/${board.total}`
  const header =
    e.surface !== 'terminal' && 'Svg' in ui ? (
      <ui.Svg source={headerSvg(W, board.title, figure, board.percent)} alt={`${board.title} ${figure} ${board.percent}%`} width={W} height={44} />
    ) : (
      <Box flexDirection="column">
        <Text bold>
          {board.title} <Text dimColor>{figure} {board.percent}%</Text>
        </Text>
        <Text>
          <Text color="success">{'█'.repeat(Math.round((board.percent / 100) * (width - 2)))}</Text>
          <Text dimColor>{'░'.repeat(width - 2 - Math.round((board.percent / 100) * (width - 2)))}</Text>
        </Text>
      </Box>
    )
  // FOLDED BY DEFAULT (owner, 2026-10-29): twenty plan names pushed the cards below the fold
  const pickerToggle = status.boards.length > 1 && (
    <Button
      key="pick-toggle"
      plain
      dimColor
      label={`${state.isPickerOpen ? '▾' : '▸'} Other boards (${status.boards.length - 1})`}
      onPress={() => setView(v => ({ ...v, isPickerOpen: !v.isPickerOpen }))}
    />
  )
  const boardPicker = status.boards.length > 1 && state.isPickerOpen && (
    <Box flexDirection="row" flexWrap="wrap" gap={gap.sm}>
      {status.boards.map(path => (
        <Button
          key={`pick-${path}`}
          plain
          dimColor={path !== status.path}
          label={relative(status.root, path).replace(/^docs\/plans\//, '').replace(/\/BOARD\.md$/, '')}
          onPress={async () => {
            await setView(v => ({ ...v, chosen: path, openId: null, isPickerOpen: false }))
            scannedAt = 0
            await refresh($)
          }}
        />
      ))}
    </Box>
  )

  const flat = board.columns.map(column => ({ column, cards: column.cards.slice(0, 10) }))

  return (
    <Box flexDirection="column" gap={gap.md}>
      {header}
      {pickerToggle}
      {boardPicker}
      {'Client' in ui ? (
        <ui.Client key="lanes" module="./lanes.tsx" props={lanesProps(board, status.path, state.openId, e.surface)} />
      ) : (
        flat.map(({ column, cards }) => (
          <Box key={`lane-${column.key}`} flexDirection="column">
            <Text bold>{`${column.name} ${column.cards.length}`}</Text>
            {cards.map(c => {
              const fig = figureOf(board, c.id)
              return (
                <Button
                  key={`card-${c.id}`}
                  plain
                  label={`${c.id}${fig.total ? ` ${fig.finished}/${fig.total}` : ''} ${clip(plain(c.title), 160)}`}
                  onPress={() => setView(v => ({ ...v, openId: c.id }))}
                />
              )
            })}
          </Box>
        ))
      )}
    </Box>
  )
}

function drawCard(
  ui: Ui,
  Text: (props: TextNode) => RenderElement,
  gap: Gaps,
  board: Board,
  card: Card,
  column: Column,
  dot: (key: string) => RenderElement,
  back: () => unknown,
) {
  const { Box, Button, Markdown } = ui
  return (
    <Box flexDirection="column" gap={gap.md}>
      <Box flexDirection="row">
        <Button key="back" label="‹ Board" plain dimColor onPress={() => void back()} />
      </Box>
      <Box flexDirection="column" gap={gap.xs}>
        <Box flexDirection="row" gap={gap.xs} alignItems="center">
          {dot(column.key)}
          <Text dimColor>{column.name}</Text>
        </Box>
        <Text mono size="heading" weight="semibold">
          {card.id}
        </Text>
        {openBlockers(board, card).length > 0 && <Text color="warning">Blocked</Text>}
        <Markdown text={decode(card.title)} />
      </Box>
      {detailFields(board, card).map((field, i) => (
        <Box key={`field-${i}`} flexDirection="column" gap={gap.xs}>
          <Text size="caption" dimColor>
            {field.label}
          </Text>
          <Markdown text={field.value} />
        </Box>
      ))}
      {card.notes.length > 0 && (
        <Box flexDirection="column" gap={gap.xs}>
          <Text size="caption" dimColor>
            Notes
          </Text>
          <Markdown text={card.notes.map(n => `- ${decode(n)}`).join('\n')} />
        </Box>
      )}
    </Box>
  )
}

async function toggle($: EngineInterface) {
  if ((await $.ui.panes()).some(p => p.id === PANE && p.isPlaced)) return $.ui.close({ id: PANE })
  scannedAt = 0
  await refresh($)
  await $.ui.open({ id: PANE, title: 'Board', columns: 180 })
}

export const register: Register = (on, options) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'kanban', description: "Show or hide the project's kanban board" }).catch((err: unknown) => $.ui.toast(`/kanban not registered: ${err instanceof Error ? err.message : String(err)}`))
    const started = await next(e)
    await refresh($)
    if (options.openOnStart !== false && cache?.kind === 'ready') void $.ui.open({ id: PANE, title: 'Board', columns: 180 })
    return started
  })

  on('command.run', { command: 'kanban' }, async $ => {
    await toggle($)
    return {}
  })

  on('ui.open', { id: PANE }, async ($, e, next) => {
    const opened = await next(e)
    startTicker($)
    return opened
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    const closed = await next(e)
    stopTicker()
    return closed
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    void refresh($)
    return done
  })

  on('ui.message', { element: 'lanes' }, async ($, e) => {
    const data = e.data as { open?: string; close?: boolean }
    if (!cache) await load($)
    if (cache?.kind !== 'ready') return {}
    if (typeof data?.open === 'string' || data?.close) {
      const openId = typeof data.open === 'string' ? data.open : null
      await update($, view, v => ({ ...v, openId }))
      return { props: lanesProps(cache.board, cache.path, openId, lastSurface) }
    }
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    try {
      return await drawPane($, e)
    } catch (err) {
      const { Text } = $.ui.resolve(e)
      return <Text dimColor>Board: {String((err as Error)?.message ?? err)}</Text>
    }
  })
}
