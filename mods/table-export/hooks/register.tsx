import { atom, read, update } from 'claude-code'
import type { Hook, Register, RenderSurface } from 'claude-code'

import { fileName, parseTables, plainRows, tableNames, toCsv, toHtml, toPlain, toText, touchesTable, toTsv } from './table'
import type { Table } from './table'

/**
 * table-export：Claude 的回覆含 markdown 表格時，在該則回覆下方顯示按鈕。
 *
 * - 複製圖片：由 scripts/clipboard.ps1 以 WPF 畫成白底圖片，放進剪貼簿。
 * - 複製表格：同一支腳本把 HTML 與 TSV 一起放進剪貼簿，Word／Excel／試算表各取所需。
 * - 更多：展開「存成圖片」「存成 CSV」與「複製純文字」。
 * - 右鍵選單（桌面版）：在含表格的回覆上提供「複製表格圖片」與「複製表格」；有選取文字時只列出選到的表格。
 */

const expanded = atom({ plugin: 'table-export', key: 'expanded' } as const, [])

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
function tableId(requestId: string, index: number, table: Table): string {
  let hash = 0
  for (const ch of JSON.stringify(table)) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) | 0
  return `${requestId}:${index}:${(hash >>> 0).toString(36)}`
}

/** 執行動作並以 toast 回報結果 */
function act($: Ctx, label: string, run: (surface: RenderSurface) => Promise<string>) {
  return async (press: { surface: RenderSurface }) => {
    try {
      $.ui.toast(await run(press.surface))
    } catch (err) {
      $.ui.toast(`${label}失敗：${reason(err)}`, { timeoutMs: 8000 })
    }
  }
}

function copyImageAction($: Ctx, table: Table) {
  return act($, '複製圖片', async () => {
    await runScript($, { mode: 'image', rows: plainRows(table), align: table.align })
    return '已複製表格圖片'
  })
}

function copyTableAction($: Ctx, table: Table) {
  return act($, '複製表格', async () => {
    await runScript($, { mode: 'table', html: toHtml(table), text: toTsv(table) })
    return '已複製表格'
  })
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

    const open: string[] = await read($, expanded)
    const { Box, Button, Text } = $.ui.resolve(e)

    const bars = tables.map((table, i) => {
      const id = tableId(e.requestId, i, table)
      const isOpen = open.includes(id)
      const savePng = act($, '存成圖片', async () => `已儲存 ${await saveImage($, table)}`)
      const save = act($, '存成 CSV', async () => `已儲存 ${await saveCsv($, table)}`)
      const copyPlain = act($, '複製純文字', async surface => {
        await copyText($, toText(table), surface)
        return '已複製純文字表格'
      })
      const toggle = async () => {
        await update($, expanded, (ids: string[]) => (ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]))
      }

      return (
        <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1} rowGap="xs">
          {tables.length > 1 ? <Text dimColor>{`表格 ${i + 1}：${toPlain(table.header[0] ?? '').slice(0, 20)}`}</Text> : null}
          <Button key={`image:${id}`} onPress={copyImageAction($, table)}>
            複製圖片
          </Button>
          <Button key={`table:${id}`} onPress={copyTableAction($, table)}>
            複製表格
          </Button>
          <Button key={`more:${id}`} onPress={toggle}>
            {isOpen ? '收起' : '更多'}
          </Button>
          {isOpen ? (
            <Button key={`png:${id}`} onPress={savePng}>
              存成圖片
            </Button>
          ) : null}
          {isOpen ? (
            <Button key={`csv:${id}`} onPress={save}>
              存成 CSV
            </Button>
          ) : null}
          {isOpen ? (
            <Button key={`text:${id}`} onPress={copyPlain}>
              複製純文字
            </Button>
          ) : null}
        </Box>
      )
    })

    return (
      <Box flexDirection="column" rowGap="xs">
        {drawn}
        {bars}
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
          <Button key={`menu-image:${i}`} onPress={copyImageAction($, table)}>
            {`複製表格圖片${suffix}`}
          </Button>,
          <Button key={`menu-table:${i}`} onPress={copyTableAction($, table)}>
            {`複製表格${suffix}`}
          </Button>,
        ])}
      </Box>
    )
  })
}
