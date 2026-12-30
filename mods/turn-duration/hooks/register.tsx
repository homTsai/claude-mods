import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { TurnRecord } from '../types'

/**
 * turn-duration：在每輪的最後一則回覆下方顯示該輪耗時。
 *
 * 耗時來自 turn.complete，畫面上的回覆則由 ui.render 繪製，兩者沒有共同的識別碼，
 * 所以另外從 session.append 記下最後一段回覆文字的 uuid，再以 uuid 或文字比對。
 */

const turns = atom({ plugin: 'turn-duration', key: 'turns' } as const, [])

const MAX_TURNS = 200

export function formatDuration(ms: number): string {
  if (ms < 1000) return '不到 1 秒'
  const total = Math.round(ms / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours) return minutes ? `${hours} 小時 ${minutes} 分` : `${hours} 小時`
  if (minutes) return seconds ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`
  return `${seconds} 秒`
}

/** 狀態只存雜湊，不重複保存回覆內容 */
export function hashText(text: string): string {
  const trimmed = text.trim()
  let hash = 0
  for (const ch of trimmed) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) | 0
  return `${trimmed.length}:${(hash >>> 0).toString(36)}`
}

/**
 * 找出這則回覆所屬的輪次。各介面的 requestId 格式不同，有些會在 uuid 後加上區塊序號，
 * 所以先看是否含有 uuid，再退回文字比對。多輪回覆的文字相同時無法分辨，寧可不顯示。
 */
export function findTurn(records: readonly TurnRecord[], requestId: string, text: string): TurnRecord | undefined {
  const byId = records.find(r => r.uuid !== undefined && requestId.includes(r.uuid))
  if (byId) return byId
  const hash = hashText(text)
  const byText = records.filter(r => r.hash === hash)
  return byText.length === 1 ? byText[0] : undefined
}

export const register: Register = on => {
  /** 目前這輪最後一段回覆文字 */
  let last: { uuid: string; text: string } | undefined

  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) last = undefined
    return next(e)
  })

  on('session.append', { door: 'response' }, ($, e, next) => {
    if (e.agentId === undefined) {
      const text = e.message.content.map(b => (b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('')
      if (text.trim()) last = { uuid: e.uuid, text }
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined) return result
    const text = e.answer.trim() ? e.answer : last?.text
    if (text === undefined) return result
    const record: TurnRecord = { ...(last ? { uuid: last.uuid } : {}), hash: hashText(text), durationMs: e.durationMs }
    last = undefined
    // 隨 transcript 保存，繼續舊對話時仍會顯示
    await update($, turns, (list: TurnRecord[]) => [...list, record].slice(-MAX_TURNS), { lasts: 'transcript' })
    return result
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const drawn = await next(e)
    if (e.props.isSummary) return drawn
    const turn = findTurn(await read($, turns), e.requestId, e.props.text)
    if (!turn) return drawn
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column" rowGap="xs">
        {drawn}
        <Text dimColor>{`耗時 ${formatDuration(turn.durationMs)}`}</Text>
      </Box>
    )
  })
}
