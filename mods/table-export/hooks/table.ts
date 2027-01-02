/** markdown 表格的解析與各種輸出格式；全部是純函式，不碰 `$` */

export type Align = 'left' | 'center' | 'right'

/** 儲存格保留原始的行內 markdown，輸出時再轉成純文字或 HTML；每列的欄數都與表頭相同 */
export type Table = { header: string[]; align: Align[]; rows: string[][] }

// ---------- 解析 ----------

/** 依未跳脫的 `|` 切開一列，並把 `\|` 還原成 `|`（GFM 規則：code span 裡的 `|` 也要跳脫才不會被切開） */
export function splitRow(line: string): string[] {
  const text = line.trim()
  const cells: string[] = []
  let cell = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\' && i + 1 < text.length) {
      cell += text[i + 1] === '|' ? '|' : `\\${text[i + 1]}`
      i++
    } else if (ch === '|') {
      cells.push(cell.trim())
      cell = ''
    } else {
      cell += ch
    }
  }
  if (text.startsWith('|')) cells.shift()
  // 以 `|` 結尾時最後一格已經收進 cells，剩下的空字串不算一格
  if (cell.trim() || !text.endsWith('|')) cells.push(cell.trim())
  return cells
}

function parseDelimiter(line: string): Align[] | null {
  if (!/^[\s|:-]+$/.test(line) || !line.includes('-')) return null
  const cells = splitRow(line)
  if (!cells.length || !cells.every(c => /^:?-+:?$/.test(c))) return null
  return cells.map(c => (c.endsWith(':') ? (c.startsWith(':') ? 'center' : 'right') : 'left'))
}

/** 會中斷表格的其他區塊：程式碼區塊、標題、引言、清單、分隔線 */
const BLOCK_START = /^\s*(`{3,}|~{3,}|#{1,6}\s|>|[-*+]\s|\d{1,9}[.)]\s|([-*_])(\s*\2){2,}\s*$)/

/** 找出文字裡所有的 markdown 表格，略過程式碼區塊 */
export function parseTables(markdown: string): Table[] {
  // 引言裡的表格：先去掉每行開頭的 `>`
  const lines = markdown.split(/\r?\n/).map(l => l.replace(/^(\s{0,3}>\s?)+/, ''))
  const tables: Table[] = []
  let fence: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    const mark = /^\s*(?:(?:[-*+]|\d{1,9}[.)])\s+)?(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence !== null) {
      const run = mark?.[1] ?? ''
      if (run[0] === fence[0] && run.length >= fence.length && !mark?.[2]?.trim()) fence = null
      continue
    }
    if (mark?.[1]) {
      fence = mark[1]
      continue
    }
    if (!line.includes('|')) continue
    const align = parseDelimiter(lines[i + 1] ?? '')
    if (!align) continue
    const header = splitRow(line)
    if (header.length !== align.length) continue
    const rows: string[][] = []
    let at = i + 2
    for (; at < lines.length; at++) {
      const row = lines[at] ?? ''
      if (!row.trim() || BLOCK_START.test(row)) break
      const cells = splitRow(row)
      rows.push(header.map((_, c) => cells[c] ?? ''))
    }
    tables.push({ header, align, rows })
    i = at - 1
  }
  return tables
}

// ---------- 行內 markdown ----------

const INLINE = new RegExp(
  [
    '(?<tick>`+)(?<code>[\\s\\S]*?[^`])\\k<tick>(?!`)',
    '!\\[(?<alt>[^\\]]*)\\]\\([^)]*\\)',
    '\\[(?<label>[^\\]]*)\\]\\((?<href>[^)\\s]+)(?:\\s+"[^"]*")?\\)',
    '\\*\\*(?=\\S)(?<bold>[\\s\\S]*?\\S)\\*\\*',
    '(?<!\\w)__(?=\\S)(?<bold2>[\\s\\S]*?\\S)__(?!\\w)',
    '~~(?=\\S)(?<strike>[\\s\\S]*?\\S)~~',
    '\\*(?=[^\\s*])(?<em>[\\s\\S]*?[^\\s*])\\*(?!\\*)',
    '(?<!\\w)_(?=[^\\s_])(?<em2>[\\s\\S]*?[^\\s_])_(?!\\w)',
    '(?<br><br\\s*/?>)',
    '\\\\(?<esc>[!-/:-@\\[-`{-~])',
    '&(?<entity>amp|lt|gt|quot|nbsp|#39);',
  ].join('|'),
  'gi',
)

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" }

type Writer = {
  text: (s: string) => string
  wrap: (tag: 'b' | 'i' | 's' | 'code', inner: string) => string
  link: (href: string, inner: string) => string
  br: string
}

function renderInline(source: string, w: Writer): string {
  let out = ''
  let last = 0
  for (const m of source.matchAll(INLINE)) {
    const g = m.groups ?? {}
    out += w.text(source.slice(last, m.index))
    last = m.index + m[0].length
    const bold = g.bold ?? g.bold2
    const em = g.em ?? g.em2
    if (g.code !== undefined) out += w.wrap('code', w.text(g.code.replace(/^ (.*\S.*) $/, '$1')))
    else if (g.alt !== undefined) out += w.text(g.alt)
    else if (g.label !== undefined) out += w.link(g.href ?? '', renderInline(g.label, w))
    else if (bold !== undefined) out += w.wrap('b', renderInline(bold, w))
    else if (g.strike !== undefined) out += w.wrap('s', renderInline(g.strike, w))
    else if (em !== undefined) out += w.wrap('i', renderInline(em, w))
    else if (g.br !== undefined) out += w.br
    else if (g.esc !== undefined) out += w.text(g.esc)
    else if (g.entity !== undefined) out += w.text(ENTITIES[g.entity.toLowerCase()] ?? m[0])
  }
  return out + w.text(source.slice(last))
}

const PLAIN: Writer = { text: s => s, wrap: (_, inner) => inner, link: (_, inner) => inner, br: '\n' }

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const HTML: Writer = {
  text: escapeHtml,
  wrap: (tag, inner) => `<${tag}>${inner}</${tag}>`,
  // 相對路徑貼到別處沒有意義，只保留網址與 mailto
  link: (href, inner) => (/^(https?:\/\/|mailto:)/i.test(href) ? `<a href="${escapeHtml(href)}">${inner}</a>` : inner),
  // mso-data-placement：讓 Excel 把換行留在同一個儲存格
  br: '<br style="mso-data-placement:same-cell">',
}

/** 去掉行內 markdown 標記，`<br>` 轉成換行 */
export function toPlain(cell: string): string {
  return renderInline(cell, PLAIN).trim()
}

/** 每一格都轉成純文字的表格（第一列為表頭） */
export function plainRows(table: Table): string[][] {
  return [table.header, ...table.rows].map(row => row.map(toPlain))
}

// ---------- 輸出格式 ----------

export function toHtml(table: Table): string {
  const line = (cells: string[], tag: 'th' | 'td') => {
    const extra = tag === 'th' ? 'background:#f3f4f6;font-weight:bold;' : ''
    return `<tr>${cells
      .map((c, i) => `<${tag} style="border:1px solid #d0d7de;padding:4px 8px;${extra}text-align:${table.align[i] ?? 'left'}">${renderInline(c, HTML)}</${tag}>`)
      .join('')}</tr>`
  }
  return `<table style="border-collapse:collapse"><thead>${line(table.header, 'th')}</thead><tbody>${table.rows.map(r => line(r, 'td')).join('')}</tbody></table>`
}

/** 儲存格內的 tab 與換行改成空格，避免貼上時錯位 */
export function toTsv(table: Table): string {
  return plainRows(table)
    .map(row => row.map(c => c.replace(/\s*[\t\r\n]+\s*/g, ' ')).join('\t'))
    .join('\r\n')
}

export function toCsv(table: Table): string {
  return plainRows(table)
    .map(row => `${row.map(c => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')}\r\n`)
    .join('')
}

/** JSON 的 key：標題轉成單行純文字，空白的補成「欄位 N」，重複的加上 _2、_3… 以免互相覆蓋 */
function jsonKeys(header: readonly string[]): string[] {
  const used = new Set<string>()
  return header.map((cell, i) => {
    const base = toPlain(cell).replace(/\s+/g, ' ') || `欄位 ${i + 1}`
    let key = base
    for (let n = 2; used.has(key); n++) key = `${base}_${n}`
    used.add(key)
    return key
  })
}

/** 物件陣列：每列一個物件，以標題為 key，值一律是字串（避免 007 之類的內容被改掉） */
export function toJson(table: Table): string {
  const keys = jsonKeys(table.header)
  // 自行組字串而不先建物件：JS 物件會把 2024 這類整數 key 排到最前面，打亂欄位順序
  const rows = table.rows.map(row => {
    const fields = keys.map((key, i) => `    ${JSON.stringify(key)}: ${JSON.stringify(toPlain(row[i] ?? ''))}`)
    return `  {\n${fields.join(',\n')}\n  }`
  })
  return rows.length ? `[\n${rows.join(',\n')}\n]` : '[]'
}

/** 等寬字型下的顯示寬度：中日韓全形字與 emoji 算 2 */
export function displayWidth(text: string): number {
  let width = 0
  let last = 0
  for (const ch of text) {
    // 變體選擇符 FE0F 會把前一個窄字元（例如 ⚠）變成兩格寬的 emoji
    if (ch === '\ufe0f' && last === 1) {
      width += 1
      last = 2
      continue
    }
    if (/[\p{Mn}\p{Me}\u200d\ufe0f]/u.test(ch)) continue
    last = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\p{Emoji_Presentation}\u{20000}-\u{3fffd}]/u.test(ch) ? 2 : 1
    width += last
  }
  return width
}

/** 用空格對齊的純文字表格，表頭下方有分隔線；儲存格內的換行改成空格 */
export function toText(table: Table): string {
  const rows = plainRows(table).map(row => row.map(c => c.replace(/\s+/g, ' ')))
  const widths = table.header.map((_, i) => Math.max(3, ...rows.map(r => displayWidth(r[i] ?? ''))))
  const lines = rows.map(row =>
    row
      .map((cell, i) => {
        const gap = (widths[i] ?? 0) - displayWidth(cell)
        const left = table.align[i] === 'right' ? gap : table.align[i] === 'center' ? Math.floor(gap / 2) : 0
        return ' '.repeat(left) + cell + ' '.repeat(gap - left)
      })
      .join('  ')
      .trimEnd(),
  )
  lines.splice(1, 0, widths.map(w => '-'.repeat(w)).join('  '))
  return lines.join('\n')
}

/** 由表頭第一格與時間組成檔名，去掉檔名不允許的字元 */
export function fileName(table: Table, now: Date, extension: 'csv' | 'png'): string {
  const base = toPlain(table.header[0] ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const title = [...base].slice(0, 30).join('').replace(/[. ]+$/, '')
  const two = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
  return `table-${title ? `${title}-` : ''}${stamp}.${extension}`
}

// ---------- 選取範圍與表格的比對 ----------

/** 選取文字的欄位分隔方式不固定，所以比對時忽略所有空白、`|` 與 emoji 的變體選擇符 */
function squash(text: string): string {
  return text.replace(/[\s|\ufe0e\ufe0f]+/g, '')
}

/** a 的結尾與 b 的開頭最長重疊幾個字元 */
function overlap(a: string, b: string): number {
  for (let n = Math.min(a.length, b.length); n > 0; n--) if (a.endsWith(b.slice(0, n))) return n
  return 0
}

/** 選取文字是否包含表格的全部或一部分 */
export function touchesTable(selection: string, table: Table): boolean {
  const picked = squash(selection)
  const cells = plainRows(table).flat().map(squash).filter(Boolean)
  const whole = cells.join('')
  if (!picked || !whole) return false
  if (whole.includes(picked) || picked.includes(whole)) return true
  // 從表格外選進來，或從表格裡選出去：至少要含完整的第一格或最後一格，避免湊巧同字
  const first = Math.max(2, cells[0]?.length ?? 0)
  const last = Math.max(2, cells[cells.length - 1]?.length ?? 0)
  return overlap(picked, whole) >= first || overlap(whole, picked) >= last
}

/** 一則訊息有多個表格時用來分辨的名稱：第一欄標題加上編號（與回覆下方按鈕列的編號相同），標題空白時只有編號 */
export function tableNames(tables: readonly Table[]): string[] {
  return tables.map((t, i) => {
    const title = [...toPlain(t.header[0] ?? '').replace(/\s+/g, ' ')]
    const short = title.length > 20 ? `${title.slice(0, 20).join('')}…` : title.join('')
    return short ? `${short}（表格 ${i + 1}）` : `表格 ${i + 1}`
  })
}
