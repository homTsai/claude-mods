import { expect, mock, test } from 'claude-code/testing'

import { asciiJson } from './register'
import { displayWidth, fileName, parseTables, splitRow, tableNames, toCsv, toHtml, toJson, toPlain, toText, touchesTable, toTsv } from './table'
import type { Table } from './table'

const MARKDOWN = [
  '結果如下：',
  '',
  '| 名稱 | 數量 | 備註 |',
  '|:---|---:|:---:|',
  '| **蘋果** | 12 | a, "b" |',
  '| `x \\| y` | 3 |',
  '',
  '以上。',
].join('\n')

function only(markdown: string): Table {
  const tables = parseTables(markdown)
  expect(tables.length).toBe(1)
  return tables[0] as Table
}

const message = (text: string, surface: 'desktop' | 'terminal' = 'desktop') =>
  ({ plugin: 'table-export', surface, component: 'AssistantMessage', requestId: 'm1', props: { text, isFirstOfReply: true } }) as const

test('解析表格：對齊、跳脫的 |、補齊缺少的欄位', () => {
  expect(only(MARKDOWN)).toEqual({
    header: ['名稱', '數量', '備註'],
    align: ['left', 'right', 'center'],
    rows: [['**蘋果**', '12', 'a, "b"'], ['`x | y`', '3', '']],
  })
  expect(splitRow('a | | b')).toEqual(['a', '', 'b'])
  expect(splitRow('| a | |')).toEqual(['a', ''])
})

test('不是表格的內容不會誤判', () => {
  expect(parseTables('```\n| a | b |\n|---|---|\n| 1 | 2 |\n```')).toEqual([])
  expect(parseTables('a | b\n一般文字')).toEqual([])
  expect(parseTables('| a | b |\n|---|\n')).toEqual([])
  expect(parseTables('用 `a | b` 表示\n\n---\n')).toEqual([])
})

test('多個表格、沒有外框的表格、引言裡的表格', () => {
  const tables = parseTables('a | b\n--|--\n1 | 2\n# 標題\n> | c |\n> |---|\n> | 3 |')
  expect(tables.map(t => [t.header, t.rows])).toEqual([[['a', 'b'], [['1', '2']]], [['c'], [['3']]]])
})

test('行內 markdown 轉純文字', () => {
  expect(toPlain('**粗** *斜* `a*b*` [連結](https://x.y) ~~刪~~')).toBe('粗 斜 a*b* 連結 刪')
  expect(toPlain('snake_case_name 2 * 3 * 4 \\*x\\* A&amp;B')).toBe('snake_case_name 2 * 3 * 4 *x* A&B')
  expect(toPlain('一<br>二')).toBe('一\n二')
})

test('HTML 會跳脫內容，只保留網址連結', () => {
  const html = toHtml(only('| a |\n|---|\n| <script> **b** [x](https://e.com/?a=1&b=2) [f](src/a.ts) [j](javascript:x) |'))
  expect(html).toContain('&lt;script&gt; <b>b</b> <a href="https://e.com/?a=1&amp;b=2">x</a> f j</td>')
})

test('TSV、CSV、純文字', () => {
  const table = only(MARKDOWN)
  expect(toTsv(table)).toBe('名稱\t數量\t備註\r\n蘋果\t12\ta, "b"\r\nx | y\t3\t')
  expect(toCsv(table)).toBe('名稱,數量,備註\r\n蘋果,12,"a, ""b"""\r\nx | y,3,\r\n')
  expect(toText(table)).toBe(['名稱   數量   備註', '-----  ----  ------', '蘋果     12  a, "b"', 'x | y     3'].join('\n'))
  expect(displayWidth('中a✅')).toBe(5)
  expect(displayWidth('⚠️')).toBe(2)
  expect(displayWidth('✅\ufe0f')).toBe(2)
})

test('JSON：每列一個物件，以標題為 key', () => {
  expect(JSON.parse(toJson(only(MARKDOWN)))).toEqual([
    { 名稱: '蘋果', 數量: '12', 備註: 'a, "b"' },
    { 名稱: 'x | y', 數量: '3', 備註: '' },
  ])
  // 空白與重複的標題不會遺失欄位，數字標題維持原本的欄位順序
  expect(toJson(only('| 項目 | 2024 | | 項目 |\n|---|---|---|---|\n| a<br>b | 007 | c | d |'))).toBe(
    '[\n  {\n    "項目": "a\\nb",\n    "2024": "007",\n    "欄位 3": "c",\n    "項目_2": "d"\n  }\n]',
  )
  expect(toJson(only('| a |\n|---|'))).toBe('[]')
})

test('檔名去掉不允許的字元', () => {
  const table = only('| a/b: `c`? |\n|---|\n| 1 |')
  expect(fileName(table, new Date(2026, 0, 2, 3, 4, 5), 'csv')).toBe('table-a b c-20260102-030405.csv')
  expect(fileName(table, new Date(2026, 0, 2, 3, 4, 5), 'png')).toBe('table-a b c-20260102-030405.png')
})

test('傳給 PowerShell 的 JSON 只含 ASCII', () => {
  const json = asciiJson({ text: '中文😀' })
  expect(/^[\x20-\x7e]*$/.test(json)).toBe(true)
  expect(JSON.parse(json)).toEqual({ text: '中文😀' })
})

test('沒有表格時不加按鈕', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  const ui = await $.ui.mount(message('a | b 不是表格'))
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

test('單一表格：保留原回覆，顯示動作選單與匯出，預設複製圖片', async ($, on) => {
  const toasts: string[] = []
  const sent: Array<{ mode: string } & Record<string, unknown>> = []
  const files: Array<{ path: string; text: string }> = []
  mock.clock(on, { now: 0 })
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.copy', () => ({ value: { isCopied: false, reason: 'no-clipboard' } }))
  on('fs.exists', (_, e) => ({ value: e.path.endsWith('Downloads') }))
  on('fs.write', (_, e) => {
    files.push({ path: e.path, text: e.text })
    return { value: undefined }
  })
  on('process.run', (_, e) => {
    expect(e.argv[0]).toBe('powershell.exe')
    sent.push(JSON.parse(e.init?.stdin ?? ''))
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  const ui = await $.ui.mount(message(MARKDOWN))
  const keyOf = async (type: 'Button' | 'Select', start: string) =>
    (await ui.findAll({ type })).map(x => x.key ?? '').find(k => k.startsWith(start)) ?? ''
  const run = async (action?: string) => {
    if (action) await ui.select({ key: await keyOf('Select', 'action:'), value: action })
    await ui.press({ key: await keyOf('Button', 'export:') })
  }
  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  expect((await ui.findAll({ type: 'Button' })).map(b => b.text)).toEqual(['匯出'])
  expect((await ui.findAll({ type: 'Select' })).length).toBe(1)

  await run()
  await run('copy-table')
  await run('save-image')
  await run('save-csv')
  await run('copy-text')
  await run('copy-json')

  expect(sent.map(s => s.mode)).toEqual(['image', 'table', 'image', 'text', 'text'])
  expect(JSON.parse(String(sent[4]?.text))[0]).toEqual({ 名稱: '蘋果', 數量: '12', 備註: 'a, "b"' })
  expect(sent[0]?.file).toBeUndefined()
  expect(sent[2]?.file).toMatch(/^C:\/Users\/me\/Downloads\/table-名稱-\d{8}-\d{6}\.png$/)
  expect(sent[0]?.rows).toEqual([['名稱', '數量', '備註'], ['蘋果', '12', 'a, "b"'], ['x | y', '3', '']])
  expect(files.length).toBe(1)
  expect(files[0]?.path.replace(/\\/g, '/')).toMatch(/^C:\/Users\/me\/Downloads\/table-名稱-\d{8}-\d{6}\.csv$/)
  expect(files[0]?.text.startsWith('\ufeff名稱,')).toBe(true)
  expect(toasts.length).toBe(6)
  expect(toasts.some(t => t.includes('失敗'))).toBe(false)

  // 沒有再改選單時，沿用上次選的動作
  await run()
  expect(sent.length).toBe(6)
  expect(sent[5]?.text).toBe(sent[4]?.text)
  await ui.unmount()
})

test('腳本失敗時以 toast 顯示原因', async ($, on) => {
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'boom\r\n', isStdoutTruncated: false, isStderrTruncated: false } }))
  const ui = await $.ui.mount(message(MARKDOWN))
  const image = (await ui.findAll({ type: 'Button' }))[0]
  await ui.press({ key: image?.key ?? '' })
  expect(toasts).toEqual(['複製圖片失敗：boom'])
  await ui.unmount()
})

const TWO = '前言\n\n| 水果 | 數量 |\n|---|---|\n| **蘋果** | 12 |\n| 香蕉 | 5 |\n\n中間\n\n| 城市 | 天氣 |\n|---|---|\n| 台北 | ⚠️ 雨 |\n\n結尾'

test('選取文字比對表格，忽略欄位分隔方式', () => {
  const [fruit, city] = parseTables(TWO) as [Table, Table]
  const hits = (text: string) => [touchesTable(text, fruit), touchesTable(text, city)]
  expect(hits('水果\t數量\n蘋果\t12\n香蕉\t5')).toEqual([true, false])
  expect(hits('蘋果\n\n12\n\n香蕉')).toEqual([true, false])
  expect(hits('台北 ⚠ 雨')).toEqual([false, true])
  expect(hits('前言\n水果\t數量\n蘋果')).toEqual([true, false])
  expect(hits('⚠️ 雨\n結尾')).toEqual([false, true])
  expect(hits('香蕉\t5\n中間\n城市\t天氣')).toEqual([true, true])
  expect(hits('12\n香蕉\t5\n中間\n城市\t天氣\n台北')).toEqual([true, true])
  expect(hits(TWO.replace(/[*|-]/g, ' '))).toEqual([true, true])
  expect(hits('中間')).toEqual([false, false])
  expect(hits('  ')).toEqual([false, false])
})

test('表格名稱：一律加上編號，標題空白時只有編號', () => {
  const table = (title: string): Table => ({ header: [title], align: ['left'], rows: [] })
  expect(tableNames([table('項目'), table(''), table('項目'), table('**城市**')])).toEqual(['項目（表格 1）', '表格 2', '項目（表格 3）', '城市（表格 4）'])
})

test('多個表格：先選表格再匯出，各則回覆的選擇互不影響', async ($, on) => {
  const sent: Array<{ mode: string; rows?: string[][] }> = []
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    sent.push(JSON.parse(e.init?.stdin ?? ''))
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const first = await $.ui.mount(message(TWO))
  const second = await $.ui.mount({ ...message(TWO), requestId: 'm2' })
  const run = async (ui: typeof first) => ui.press({ key: (await ui.findAll({ type: 'Button' }))[0]?.key ?? '' })

  expect(JSON.stringify(await first.drawn())).toContain('表格 2：城市')
  await first.select({ key: (await first.findAll({ type: 'Select' }))[0]?.key ?? '', value: '1' })
  await run(first)
  await run(second)
  expect(sent.map(s => [s.mode, s.rows?.[0]?.[0]])).toEqual([['image', '城市'], ['image', '水果']])
  await first.unmount()
  await second.unmount()
})

test('右鍵選單：依選取範圍列出表格', async ($, on) => {
  const sent: Array<{ mode: string; rows?: string[][] }> = []
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    sent.push(JSON.parse(e.init?.stdin ?? ''))
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const drawn = await $.ui.mount(message(TWO))
  const single = await $.ui.mount({ ...message(MARKDOWN), requestId: 'm2' })

  const menu = async (props: { row?: { component: 'AssistantMessage'; requestId: string }; selection?: { text: string; requestId?: string } }) => {
    const ui = await $.ui.mount({ plugin: 'table-export', surface: 'desktop', component: 'ContextMenu', props })
    const buttons = await ui.findAll({ type: 'Button' })
    return { ui, labels: buttons.map(b => b.text) }
  }
  const row = { component: 'AssistantMessage', requestId: 'm1' } as const

  const all = await menu({ row })
  expect(all.labels).toEqual(['複製表格圖片：水果（表格 1）', '複製表格：水果（表格 1）', '複製表格圖片：城市（表格 2）', '複製表格：城市（表格 2）'])
  await all.ui.unmount()

  const some = await menu({ row, selection: { text: '台北', requestId: 'm1' } })
  expect(some.labels).toEqual(['複製表格圖片：城市（表格 2）', '複製表格：城市（表格 2）'])
  await some.ui.press({ key: 'menu-image:1' })
  expect(sent[0]?.rows).toEqual([['城市', '天氣'], ['台北', '⚠️ 雨']])
  await some.ui.unmount()

  const one = await menu({ row: { ...row, requestId: 'm2' } })
  expect(one.labels).toEqual(['複製表格圖片', '複製表格'])
  await one.ui.unmount()

  for (const props of [{ row, selection: { text: '中間' } }, { row: { ...row, requestId: 'none' } }, {}]) {
    const none = await menu(props)
    expect(none.labels).toEqual([])
    await none.ui.unmount()
  }
  await drawn.unmount()
  await single.unmount()
})
