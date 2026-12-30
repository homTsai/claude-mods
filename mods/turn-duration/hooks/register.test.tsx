import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { findTurn, formatDuration, hashText } from './register'

const message = (text: string, requestId = 'm1', surface: 'desktop' | 'terminal' = 'desktop') =>
  ({ plugin: 'turn-duration', surface, component: 'AssistantMessage', requestId, props: { text, isFirstOfReply: true } }) as const

const complete = (answer: string, durationMs: number, agentId?: string) => ({
  answer,
  durationMs,
  isAborted: false,
  turnId: 't',
  reason: 'answer' as const,
  ...(agentId ? { agentId } : {}),
})

function engine(on: On) {
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
}

test('耗時格式', () => {
  expect([400, 1000, 59_400, 59_600, 64_000, 3_600_000, 3_725_000].map(formatDuration)).toEqual([
    '不到 1 秒',
    '1 秒',
    '59 秒',
    '1 分',
    '1 分 4 秒',
    '1 小時',
    '1 小時 2 分',
  ])
})

test('先比對 uuid，再比對文字；文字重複時不猜', () => {
  const a = { uuid: 'aaa', hash: hashText('好了'), durationMs: 1 }
  const b = { uuid: 'bbb', hash: hashText('好了'), durationMs: 2 }
  expect(findTurn([a, b], 'bbb-0', '好了')).toEqual(b)
  expect(findTurn([a, b], 'x', '好了')).toBeUndefined()
  expect(findTurn([a], 'x', '好了\n')).toEqual(a)
  expect(findTurn([a], 'x', '其他')).toBeUndefined()
})

test('該輪結束後在最後一則回覆下方顯示耗時，並保留原回覆', async ($, on) => {
  engine(on)
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount(message(`完成 ${surface}`, 'm1', surface))
    expect(await ui.find({ type: 'Text', text: /耗時/ })).toBeUndefined()
    await $.turn.complete(complete(`完成 ${surface}`, 64_000))
    expect((await ui.find({ type: 'Text', text: /耗時/ }))?.text).toBe('耗時 1 分 4 秒')
    expect(await ui.find({ type: 'Text', text: /engine/ })).toBeDefined()
    await ui.unmount()
  }
})

test('中途的回覆與 subagent 不顯示', async ($, on) => {
  engine(on)
  await $.turn.complete(complete('subagent 的回報', 5000, 'agent-1'))
  await $.turn.complete(complete('最後回覆', 5000))
  for (const text of ['subagent 的回報', '我先看一下']) {
    const ui = await $.ui.mount(message(text))
    expect(await ui.find({ type: 'Text', text: /耗時/ })).toBeUndefined()
    await ui.unmount()
  }
})
