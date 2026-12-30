/** 已展開的表格：requestId 加上表格內容的識別字串 */
export type TableId = string

declare module 'claude-code' {
  interface PluginState {
    'table-export': {
      /** 已按「更多」展開的表格 */
      expanded: TableId[]
    }
  }
}
