/** 識別一則回覆（其中一個文字區塊）的字串：requestId 加上表格內容 */
export type ReplyId = string

/** 可以對表格執行的動作 */
export type Action = 'copy-image' | 'copy-table' | 'save-image' | 'save-csv' | 'copy-text' | 'copy-json'

/** 下拉選單目前選的項目；table 是表格在該則回覆中的順序，從 0 開始 */
export type Choice = { table: number; action: Action }

declare module 'claude-code' {
  interface PluginState {
    'table-export': {
      /** 改過下拉選單的回覆；沒有記錄的用預設值（第一個表格、複製圖片） */
      choices: Record<ReplyId, Choice>
    }
  }
}
