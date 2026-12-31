/** What the pane shows: the card opened, the board picked. */
export type BoardViewState = {
  openId: string | null
  chosen: string | null
  /** the other boards' list is folded until pressed */
  isPickerOpen?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'board-view': { view: BoardViewState; stamp: number }
  }
}
