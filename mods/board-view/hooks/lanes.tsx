import type { ClientModule, ClientPointerEvent, RenderElement } from 'claude-code'

import { barCells, fitItems, metrics } from './board'
import type { Row } from './board'

export { barCells }

/** One lane as the hooks module hands it over: plain data only, its tree as flat rows. */
export type LaneData = { key: string; name: string; color: string; count: number; hint: string; rows: Row[] }
export type CardDetail = { id: string; columnKey: string; columnName: string; title: string; blocked: boolean; fields: { label: string; value: string }[]; notes: string[] }
/** `fill` is a lane's and the shown picker segment's, `well` a parent's box; absent, none is drawn. */
export type LaneColors = { fill?: string; well?: string; laneEdge: string; shownEdge: string; hairline: string; card: string }
export type LanesProps = { lanes: LaneData[]; board: string; minWidth: number; surface?: string; detail: CardDetail | null } & LaneColors
/** `shown` and `open` are keyed `<lane>:<parent id>` (`<lane>:` for the lane's top level); a group nobody pressed follows the lane's default. */
type LanesState = { first: number; dragFrom: number | null; downAt: { x: number; y: number } | null; shown: Record<string, number>; open: Record<string, boolean>; board: string }

const PAGE = 30
/** Weight one draw places before every unpaged open group below the top level stops at a `+N` button: the Client's tree may serialise to 100,000 characters. A card weighs 1 and a header 2, so this is about 100 cards; 114 keeps the 400-card test board's deepest lane under the limit. */
const DRAW_CARDS = 114
/** A parent's header (bar, chips, meta) serialises about twice a card, so it spends that much of the budget. */
const SECTION_COST = 2
/** The bar's track is the hairline's grey. */
const TRACK = '#80808040'
const NBSP = '\u00a0'
/** One line glyph per section, picked for equal size in the system font. */
const GLYPH: Record<string, string> = { backlog: '□', ready: '→', doing: '↻', review: '⊙', done: '✓' }
/** The picker's rows: a rounded segment is a border, its label and a border. */
const PICKER_ROWS = 3

const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, Math.max(1, max - 1)).trimEnd()}…`)

/** Wraps words as the lane would and cuts at the last line, so no third line shows. */
export function clipLines(text: string, perLine: number, lines: number): string {
  const words = text.split(/\s+/).filter(Boolean)
  const out: string[] = []
  let line = ''
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!
    const next = line ? `${line} ${word}` : word
    if (next.length <= perLine) {
      line = next
      continue
    }
    if (out.length === lines - 1) return [...out, clip(`${next} ${words.slice(i + 1).join(' ')}`.trim(), perLine)].join(' ')
    if (line) out.push(line)
    line = word.length > perLine ? clip(word, perLine) : word
  }
  return [...out, line].filter(Boolean).join(' ')
}

/** Lanes side by side; a drag or the arrow keys move them sideways a lane at a time. */
const Lanes: ClientModule<LanesProps, LanesState> = (props, surface) => {
  const { Box, Text, Button, Markdown } = surface.elements
  const held = surface.state ?? { first: 0, dragFrom: null, downAt: null, shown: {}, open: {}, board: props.board }
  /** Another board starts with the defaults. */
  const state: LanesState = held.board === props.board ? held : { ...held, shown: {}, open: {}, board: props.board }
  const lanes = props.lanes
  /** Read live, so a drag after a resize uses the new width. */
  const geometry = () => {
    const columns = surface.columns || props.minWidth
    const fits = Math.max(1, Math.floor((columns + 1) / (props.minWidth + 1)))
    return { fits, last: Math.max(0, lanes.length - fits), laneW: Math.floor((columns + 1) / Math.min(fits, lanes.length || 1)) - 1 }
  }
  const { fits, last, laneW } = geometry()
  const m = metrics(props.surface)
  /** Cells inside a container `depth` sections down: the lane, then one rounded Box a level. */
  const inner = (depth: number) => laneW - m.edge * (1 + depth)
  const boldChars = (cells: number) => Math.max(4, Math.floor(cells * m.boldPerCell))
  const textChars = (cells: number) => Math.max(0, Math.floor(cells * m.textPerCell))
  const first = Math.min(state.first, last)
  const go = (to: number) => surface.setState({ ...state, first: Math.max(0, Math.min(last, to)), dragFrom: null, downAt: null })

  if (surface.state === undefined) {
    surface.onPointer((event: ClientPointerEvent) => {
      const now = surface.state ?? state
      const g = geometry()
      const x = event.fine?.x ?? event.x
      if (event.type === 'down') surface.setState({ ...now, dragFrom: x, downAt: { x: event.x, y: event.y } })
      else if (event.type === 'up' && now.downAt && now.downAt.y < PICKER_ROWS && event.y < PICKER_ROWS && Math.abs(event.x - now.downAt.x) <= 1) {
        const width = surface.columns || props.minWidth
        const index = Math.max(0, Math.min(lanes.length - 1, Math.floor((event.x * lanes.length) / Math.max(1, width))))
        surface.setState({ ...now, first: Math.max(0, Math.min(g.last, index)), dragFrom: null, downAt: null })
      } else if (event.type === 'up' || event.type === 'leave') surface.setState({ ...now, dragFrom: null, downAt: null })
      else if (event.type === 'move' && now.dragFrom !== null && Math.abs(x - now.dragFrom) >= (g.laneW + 1) / 2) {
        const step = x < now.dragFrom ? 1 : -1
        surface.setState({ ...now, first: Math.max(0, Math.min(g.last, now.first + step)), dragFrom: x })
      }
    })
    surface.onKey(event => {
      const now = surface.state ?? state
      const g = geometry()
      if (event.key === 'right') surface.setState({ ...now, first: Math.min(g.last, now.first + 1) })
      if (event.key === 'left') surface.setState({ ...now, first: Math.max(0, now.first - 1) })
    })
    surface.setState(state)
  } else if (surface.state !== state) surface.setState(state)

  if (props.detail) {
    const d = props.detail
    return (
      <Box flexDirection="column" gap={1}>
        <Button key="back" label="‹ Board" plain dimColor onPress={() => surface.post({ close: true })} />
        {d.columnKey ? (
          <Text>
            <Text dimColor>{GLYPH[d.columnKey] ?? '□'}</Text> <Text dimColor>{d.columnName}</Text>
          </Text>
        ) : null}
        <Text bold>{d.id}</Text>
        {d.blocked ? <Text color="warning">Blocked</Text> : null}
        <Markdown text={d.title} />
        {d.fields.map((f, i) => (
          <Box key={`field-${i}`} flexDirection="column">
            <Text dimColor>{f.label}</Text>
            <Markdown text={f.value} />
          </Box>
        ))}
        {d.notes.length ? (
          <Box flexDirection="column">
            <Text dimColor>Notes</Text>
            <Markdown text={d.notes.map(n => `- ${n}`).join('\n')} />
          </Box>
        ) : null}
      </Box>
    )
  }

  const visible = lanes.slice(first, first + fits)
  const markColor = (laneKey: string, mark: string) => (mark === 'reopened' ? 'warning' : laneKey === 'done' ? 'success' : 'merged')
  const flip = (l: LaneData, groupKey: string) => {
    const now = surface.state ?? state
    surface.setState({ ...now, open: { ...now.open, [groupKey]: !(now.open[groupKey] ?? l.count <= PAGE) } })
  }
  const more = (groupKey: string, drawn: number) => {
    const now = surface.state ?? state
    surface.setState({ ...now, shown: { ...now.shown, [groupKey]: drawn + PAGE } })
  }
  const openBtn = (r: Row) => (r.gone ? null : <Button key={`card-${r.id}`} label="Open" plain dimColor onPress={() => surface.post({ open: r.id })} />)
  const toggle = (l: LaneData, r: Row, isOpen: boolean) => <Button key={`toggle-${l.key}:${r.id}`} plain label={isOpen ? '▾' : '▸'} onPress={() => flip(l, `${l.key}:${r.id}`)} />

  /** The mark, then holder, commit and notes, two cells apart; an item that does not fit is left out whole. */
  const metaRow = (laneKey: string, r: Row, cells: number) => {
    const parts = [...(r.mark ? [r.mark] : []), ...(r.meta ?? [])]
    const kept = parts.slice(0, fitItems(parts.map(p => p.length), textChars(cells), 2))
    if (!kept.length) return null
    return (
      <Box flexDirection="row" gap={2}>
        {kept.map((p, i) => (
          <Text key={`m-${i}`} {...(r.mark && i === 0 ? { color: markColor(laneKey, r.mark) } : { dimColor: true })}>
            {p}
          </Text>
        ))}
      </Box>
    )
  }

  /** The bar: a row Box with a part per colour, each as wide as its share. */
  const bar = (l: LaneData, r: Row, cells: number) => {
    const c = barCells({ total: r.tot ?? 0, done: r.dn ?? 0, review: r.rv ?? 0, finished: r.fin ?? 0 }, Math.max(4, Math.floor(cells)))
    return (
      <Box flexDirection="row">
        <Box
          key={`bar-${l.key}:${r.id}`}
          flexDirection="row"
          flexGrow={1}
          height={m.barH}
          backgroundColor={TRACK}
          overflow="hidden"
          {...(m.barRound ? { borderStyle: 'round', borderColor: TRACK } : {})}
        >
          {c.done ? <Box key="done" width={0} flexGrow={c.done} backgroundColor="success" /> : null}
          {c.review ? <Box key="review" width={0} flexGrow={c.review} backgroundColor="merged" /> : null}
          {c.rest ? <Box key="rest" width={0} flexGrow={c.rest} /> : null}
        </Box>
      </Box>
    )
  }

  /** This lane's count first, then the other lanes' in lane colour, a chip that does not fit is left out whole. */
  const chipsRow = (l: LaneData, r: Row, cells: number) => {
    const chips: { text: string; el: RenderElement }[] = []
    for (const x of [l, ...lanes.filter(o => o.key !== l.key)]) {
      const n = r.by?.[x.key]
      if (n) chips.push({ text: `${GLYPH[x.key]} ${n}`, el: <Text key={`c-${x.key}`} {...(x === l ? {} : { dimColor: true })}><Text color={x.color}>{GLYPH[x.key]}</Text>{` ${n}`}</Text> })
    }
    const kept = chips.slice(0, fitItems(chips.map(c => c.text.length), textChars(cells - 6), 2))
    return (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center">
        <Box flexDirection="row" gap={2}>
          {kept.map(c => c.el)}
        </Box>
        {openBtn(r)}
      </Box>
    )
  }

  /** A card with no child: a round hairline Box in the card fill. */
  const leaf = (l: LaneData, r: Row, depth: number) => {
    const w = inner(depth) - m.edge
    return (
      <Box key={`box-${r.id}`} flexDirection="column" backgroundColor={props.card} borderStyle="round" borderColor={props.hairline} paddingX={1}>
        <Text bold wrap="wrap">
          {clipLines(r.title ?? '', boldChars(w), 2)}
        </Text>
        {metaRow(l.key, r, w)}
        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text dimColor>
            {r.id}
            {r.done ? <Text color="success"> ✓</Text> : null}
            {r.blocked ? <Text color="warning"> Blocked</Text> : null}
          </Text>
          {openBtn(r)}
        </Box>
      </Box>
    )
  }

  /** A parent has no lane of its own: in each lane that holds one of its cards it is a rounded well holding its header, bar, chips and meta, and below them those cards. */
  const section = (l: LaneData, r: Row, depth: number, isOpen: boolean, kids: RenderElement[]) => {
    const w = inner(depth) - m.edge
    const figure = `${r.fin}/${r.tot}`
    const title = clip(r.title ?? '', Math.max(8, textChars(w - 3 - figure.length) - r.id.length))
    return (
      <Box key={`sec-${l.key}:${r.id}`} flexDirection="column" gap={m.gap} backgroundColor={props.well} borderStyle="round" borderColor={props.hairline} paddingX={1} paddingY={m.py}>
        <Box flexDirection="column" gap={m.tight}>
          <Box flexDirection="row" alignItems="center" gap={1}>
            {(r.n ?? 0) > 0 ? toggle(l, r, isOpen) : null}
            <Box flexGrow={1} width={0}>
              <Text wrap="truncate">
                <Text bold>{r.id}</Text> {title}
              </Text>
            </Box>
            <Text>{figure}</Text>
          </Box>
          {bar(l, r, w)}
          {chipsRow(l, r, w)}
          {metaRow(l.key, r, w)}
        </Box>
        {kids}
      </Box>
    )
  }

  /** The lane's rows are in reading order with their depth; a row's children are those after it one level down. */
  const laneBody = (l: LaneData, placed: { n: number }): RenderElement[] => {
    const rows = l.rows
    const kids: number[][] = rows.map(() => [])
    const top: number[] = []
    const stack: number[] = []
    rows.forEach((r, i) => {
      while (stack.length && rows[stack[stack.length - 1]!]!.d >= r.d) stack.pop()
      ;(stack.length ? kids[stack[stack.length - 1]!]! : top).push(i)
      stack.push(i)
    })
    /** 30 rows a level, then `+N` for the next 30 of that level; once `placed` reaches the draw's budget a group below the top level that nobody paged stops adding rows; the top level always shows its first 30. */
    const group = (members: number[], depth: number, groupKey: string): RenderElement[] => {
      const paged = state.shown[groupKey]
      const limit = Math.min(members.length, paged ?? PAGE)
      const out: RenderElement[] = []
      let shown = 0
      for (const i of members) {
        if (shown >= limit || (depth > 0 && paged === undefined && placed.n >= DRAW_CARDS)) break
        const r = rows[i]!
        const isOpen = state.open[`${l.key}:${r.id}`] ?? l.count <= PAGE
        placed.n += r.t === 'parent' ? SECTION_COST : 1
        shown++
        const below = r.t !== 'card' && isOpen ? group(kids[i]!, depth + 1, `${l.key}:${r.id}`) : []
        out.push(r.t === 'parent' ? section(l, r, depth, isOpen, below) : leaf(l, r, depth))
      }
      if (members.length > shown)
        out.push(
          <Box key={`more-box-${groupKey}`} flexDirection="row">
            <Button key={`more-${l.key}:${groupKey}`} label={`+${Math.min(PAGE, members.length - shown)}`} plain dimColor onPress={() => more(groupKey, shown)} />
          </Box>,
        )
      return out
    }
    return group(top, 0, `${l.key}:`)
  }
  const placed = { n: 0 }
  const lane = (l: LaneData) => (
    <Box key={`lane-${l.key}`} flexDirection="column" gap={m.gap} width={0} flexGrow={1} backgroundColor={props.fill} borderStyle="round" borderColor={props.laneEdge} paddingX={1}>
      <Text>
        <Text dimColor>{GLYPH[l.key] ?? '□'}</Text> <Text bold>{l.name}</Text> <Text dimColor>{l.count}</Text>
        {l.hint ? <Text dimColor>{`  ${l.hint}`}</Text> : ''}
      </Text>
      {l.count === 0 ? <Text dimColor>None</Text> : laneBody(l, placed)}
    </Box>
  )

  const segW = Math.floor(((surface.columns || props.minWidth) - (lanes.length - 1)) / Math.max(1, lanes.length))
  const segment = (l: LaneData, i: number) => {
    const isShown = i >= first && i < first + fits
    const glyph = GLYPH[l.key] ?? '□'
    const full = `${glyph}${NBSP}${l.name}${NBSP}${l.count}`
    return (
      <Box
        key={`seg-${l.key}`}
        width={0}
        flexGrow={1}
        justifyContent="center"
        borderStyle="round"
        borderColor={isShown ? props.shownEdge : props.hairline}
        backgroundColor={isShown ? props.fill : undefined}
      >
        <Button
          key={`lane-pick-${l.key}`}
          plain
          dimColor={!isShown}
          label={full.length + 4 <= segW ? full : `${glyph}${NBSP}${l.count}`}
          onPress={() => go(i)}
        />
      </Box>
    )
  }

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" gap={1}>
        {lanes.map(segment)}
      </Box>
      <Box flexDirection="row" gap={1} alignItems="flex-start">
        {visible.map(lane)}
      </Box>
    </Box>
  )
}

export default Lanes
