import { atom, read, update } from 'claude-code'
import type { Hook, Register, RenderSurface } from 'claude-code'

import type { Action, Choice } from '../types'
import { fileName, parseTables, plainRows, tableNames, toCsv, toHtml, toJson, toPlain, toText, touchesTable, toTsv } from './table'
import type { Table } from './table'

/**
 * table-export：Claude 的回覆含 markdown 表格時，在該則回覆下方顯示一列：
 * [表格 ▾] [動作 ▾] [匯出]，只有一個表格時省略第一個選單。
 *
 * - 複製圖片：由 scripts/clipboard.ps1 以 WPF 畫成白底圖片，放進剪貼簿。
 * - 複製表格：同一支腳本把 HTML 與 TSV 一起放進剪貼簿，Word／Excel／試算表各取所需。
 * - 其他動作：存成圖片、存成 CSV、複製純文字、複製為 JSON。
 * - 右鍵選單（桌面版）：在含表格的回覆上提供「複製表格圖片」與「複製表格」；有選取文字時只列出選到的表格。
 */

const choices = atom({ plugin: 'table-export', key: 'choices' } as const, {})

/** 動作選單的項目，依顯示順序 */
const ACTIONS: ReadonlyArray<{ value: Action; label: string }> = [
  { value: 'copy-image', label: '複製圖片' },
  { value: 'copy-table', label: '複製表格' },
  { value: 'save-image', label: '存成圖片' },
  { value: 'save-csv', label: '存成 CSV' },
  { value: 'copy-text', label: '複製純文字' },
  { value: 'copy-json', label: '複製為 JSON' },
]

const DEFAULT_CHOICE: Choice = { table: 0, action: 'copy-image' }

type Ctx = Parameters<Hook<'turn.complete'>>[0]

const SCRIPT_TIMEOUT_MS = 30000

/** 轉成只含 ASCII 的 JSON：Windows PowerShell 5.1 預設不是用 UTF-8 讀 stdin */
export function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

function reason(err: unknown): string {
  const text = (err instanceof Error ? err.message : String(err)).trim().split('\n')[0] ?? ''
  return text.length > 120 ? `${text.slice(0, 120)}…` : text || '未知錯誤'
}

type Payload =
  /** 有 file 時存成該路徑的 PNG，不動剪貼簿 */
  | { mode: 'image'; rows: string[][]; align: Table['align']; file?: string }
  | { mode: 'table'; html: string; text: string }
  | { mode: 'text'; text: string }

/** 執行繪圖與剪貼簿腳本；失敗時丟出錯誤 */
async function runScript($: Ctx, payload: Payload): Promise<void> {
  const script = `${$.plugin.root}/scripts/clipboard.ps1`
  const result = await $.process
    .run(['powershell.exe', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script], {
      stdin: asciiJson(payload),
      timeoutMs: SCRIPT_TIMEOUT_MS,
    })
    .catch((err: unknown) => {
      throw new Error(`無法執行 Windows PowerShell（${reason(err)}）`)
    })
  if (result.exitCode !== 0) throw new Error(reason(result.stderr || result.stdout))
}

async function copyText($: Ctx, text: string, surface: RenderSurface): Promise<void> {
  const copied = await $.ui.copy({ text, surface }).catch(() => null)
  // 桌面版等介面不一定支援 $.ui.copy，改由腳本寫入
  if (!copied?.isCopied) await runScript($, { mode: 'text', text })
}

/** 新檔案的完整路徑：放在「下載」資料夾，沒有的話放在使用者資料夾 */
async function newFilePath($: Ctx, table: Table, extension: 'csv' | 'png'): Promise<string> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  if (!home) throw new Error('找不到使用者資料夾')
  const root = home.replace(/\\/g, '/').replace(/\/+$/, '')
  const downloads = `${root}/Downloads`
  const folder = (await $.fs.exists(downloads)) ? downloads : root
  const path = `${folder}/${fileName(table, new Date(await $.clock.now()), extension)}`
  // 檔名含秒數，同一秒內重複按才會撞名
  if (await $.fs.exists(path)) throw new Error(`檔案已存在：${path}`)
  return path
}

async function saveCsv($: Ctx, table: Table): Promise<string> {
  const path = await newFilePath($, table, 'csv')
  // 開頭的 BOM 讓 Excel 以 UTF-8 開啟
  await $.fs.write(path, `\ufeff${toCsv(table)}`)
  return path
}

async function saveImage($: Ctx, table: Table): Promise<string> {
  const path = await newFilePath($, table, 'png')
  await runScript($, { mode: 'image', rows: plainRows(table), align: table.align, file: path })
  return path
}

/** 同一則訊息可能分成多個區塊，所以識別字串除了 requestId 也含表格內容 */
function replyId(requestId: string, tables: readonly Table[]): string {
  let hash = 0
  for (const ch of JSON.stringify(tables)) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) | 0
  return `${requestId}:${(hash >>> 0).toString(36)}`
}

/** 執行動作，回傳成功訊息 */
async function perform($: Ctx, action: Action, table: Table, surface: RenderSurface): Promise<string> {
  switch (action) {
    case 'copy-image':
      await runScript($, { mode: 'image', rows: plainRows(table), align: table.align })
      return '已複製表格圖片'
    case 'copy-table':
      await runScript($, { mode: 'table', html: toHtml(table), text: toTsv(table) })
      return '已複製表格'
    case 'save-image':
      return `已儲存 ${await saveImage($, table)}`
    case 'save-csv':
      return `已儲存 ${await saveCsv($, table)}`
    case 'copy-text':
      await copyText($, toText(table), surface)
      return '已複製純文字表格'
    case 'copy-json':
      await copyText($, toJson(table), surface)
      return '已複製 JSON'
  }
}

/** 執行動作並以 toast 回報結果 */
async function runAction($: Ctx, action: Action, table: Table, surface: RenderSurface): Promise<void> {
  try {
    $.ui.toast(await perform($, action, table, surface))
  } catch (err) {
    const label = ACTIONS.find(a => a.value === action)?.label ?? '匯出'
    $.ui.toast(`${label}失敗：${reason(err)}`, { timeoutMs: 8000 })
  }
}

/** 記住的訊息數上限，超過時從最舊的開始丟 */
const MAX_SEEN = 1000

/** 畫過的訊息文字，以 requestId 為鍵；右鍵選單只拿得到 requestId，要靠這裡找回表格 */
const seen = new Map<string, string[]>()
/** 問過右鍵選單的訊息：內容改變時要讓快取的選單失效 */
const asked = new Set<string>()

function remember($: Ctx, requestId: string, text: string): void {
  const texts = seen.get(requestId) ?? []
  if (texts.includes(text)) return
  // 串流中的文字會越來越長，取代較短的舊版；同一則訊息的其他區塊則另外保留
  const kept = texts.filter(t => !text.startsWith(t))
  seen.delete(requestId)
  seen.set(requestId, [...kept, text])
  if (seen.size > MAX_SEEN) {
    const oldest = seen.keys().next().value
    if (oldest !== undefined) {
      seen.delete(oldest)
      asked.delete(oldest)
    }
  }
  if (asked.has(requestId)) $.ui.invalidate('ui.render')
}

export const register: Register = on => {
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const drawn = await next(e)
    if (e.props.isSummary || !e.props.text.includes('|')) return drawn
    const tables = parseTables(e.props.text)
    if (!tables.length) return drawn
    remember($, e.requestId, e.props.text)

    const id = replyId(e.requestId, tables)
    const current: Choice = (await read($, choices))[id] ?? DEFAULT_CHOICE
    const { Box, Button, Select } = $.ui.resolve(e)

    const choose = (change: Partial<Choice>) =>
      update($, choices, (all: Record<string, Choice>) => ({ ...all, [id]: { ...(all[id] ?? DEFAULT_CHOICE), ...change } }))
    const exportTable = async (press: { surface: RenderSurface }) => {
      // 按下時重新讀取：剛改完選單就按，畫面可能還沒重畫
      const choice: Choice = (await read($, choices))[id] ?? DEFAULT_CHOICE
      const table = tables[choice.table]
      if (table) await runAction($, choice.action, table, press.surface)
    }

    return (
      <Box flexDirection="column" rowGap="xs">
        {drawn}
        <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1} rowGap="xs">
          {tables.length > 1 ? (
            <Select
              key={`table:${id}`}
              options={tables.map((table, i) => {
                const title = [...toPlain(table.header[0] ?? '').replace(/\s+/g, ' ')].slice(0, 20).join('')
                return { value: String(i), label: `表格 ${i + 1}${title ? `：${title}` : ''}` }
              })}
              value={String(current.table)}
              onSelect={value => choose({ table: Number(value) })}
            />
          ) : null}
          <Select
            key={`action:${id}`}
            options={ACTIONS}
            value={current.action}
            onSelect={value => choose({ action: ACTIONS.find(a => a.value === value)?.value ?? DEFAULT_CHOICE.action })}
          />
          <Button key={`export:${id}`} onPress={exportTable}>
            匯出
          </Button>
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'ContextMenu' }, ($, e, next) => {
    const { row, selection } = e.props
    // 選取範圍跨越多則訊息時沒有 requestId，改看右鍵點到的那一則
    const requestId = selection?.requestId ?? row?.requestId
    if (requestId === undefined) return next(e)
    asked.add(requestId)
    const tables = (seen.get(requestId) ?? []).flatMap(parseTables)
    const names = tableNames(tables)
    const picked = tables
      .map((table, i) => ({ table, i, suffix: tables.length > 1 ? `：${names[i] ?? ''}` : '' }))
      .filter(({ table }) => !selection?.text.trim() || touchesTable(selection.text, table))
    if (!picked.length) return next(e)

    const { Box, Button } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {picked.flatMap(({ table, i, suffix }) => [
          <Button key={`menu-image:${i}`} onPress={press => runAction($, 'copy-image', table, press.surface)}>
            {`複製表格圖片${suffix}`}
          </Button>,
          <Button key={`menu-table:${i}`} onPress={press => runAction($, 'copy-table', table, press.surface)}>
            {`複製表格${suffix}`}
          </Button>,
        ])}
      </Box>
    )
  })
}
