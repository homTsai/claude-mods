/** 一輪的耗時，以及用來找出該輪最後一則回覆的線索 */
export type TurnRecord = {
  /** 最後一段回覆文字在 transcript 中的 uuid；沒有收到時省略 */
  uuid?: string
  /** 最後一段回覆文字的雜湊 */
  hash: string
  durationMs: number
}

declare module 'claude-code' {
  interface PluginState {
    'turn-duration': {
      /** 由舊到新，最多保留 MAX_TURNS 輪 */
      turns: TurnRecord[]
    }
  }
}
