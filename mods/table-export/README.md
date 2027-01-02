# table-export

Claude Code mod：Claude 的回覆含 markdown 表格時，在該則回覆下方顯示一列匯出工具，把表格複製成圖片、表格或 JSON，或存成圖片檔、CSV。全部在本機執行，不經過模型，也不花 token。

## 功能

回覆下方會顯示：

```
[表格 1：水果 ▾] [複製圖片 ▾] [匯出]
```

先選表格與動作，再按**匯出**。預設是第一個表格、「複製圖片」，不用改就能直接按。只有一個表格時不顯示表格選單。

| 動作 | 結果 |
| --- | --- |
| **複製圖片** | 把表格畫成白底 PNG 放進剪貼簿，可直接貼到聊天軟體、簡報或文件 |
| **複製表格** | 同時放入 HTML 與 TSV：Word、Excel、Google 試算表等會貼成表格，純文字編輯器會貼成以 tab 分隔的文字 |
| **存成圖片** | 把同樣的圖片存成 PNG 檔，位置與檔名規則和 CSV 相同（副檔名為 `.png`） |
| **存成 CSV** | 存到使用者資料夾下的 `Downloads`（沒有的話存到使用者資料夾），檔名為 `table-<第一欄標題>-<日期時間>.csv`，UTF-8 含 BOM，Excel 可直接開啟 |
| **複製純文字** | 用空格對齊欄位的純文字表格，中文與 emoji 以兩格寬計算，適合貼到等寬字型的地方 |
| **複製為 JSON** | 物件陣列：每列一個物件，以標題為 key，值一律是字串。標題空白時用「欄位 N」，重複時加上 `_2`、`_3` |

- 每則回覆各自記住選過的表格與動作，不影響其他回覆。
- 程式碼區塊裡的表格不會列入。
- **右鍵選單**（僅桌面版）：在含表格的回覆上按右鍵，會多出「複製表格圖片」與「複製表格」。有多個表格時逐一列出並標上第一欄標題與編號，例如「複製表格：水果（表格 2）」；先選取文字再按右鍵，就只列出選到的表格。選取只用來指定表格，輸出的一律是整個表格。
- 粗體、連結、行內程式碼等標記：「複製表格」會保留格式，其他輸出只留文字。
- 圖片中的 emoji 是單色的，只有 ✅、❌、⚠️、🟢、🔴 等常見狀態符號會上色。

## 系統需求

「複製圖片」「存成圖片」與「複製表格」使用 Windows 內建的 Windows PowerShell 5.1（`powershell.exe`），只支援 Windows。「存成 CSV」不需要 PowerShell；「複製純文字」與「複製為 JSON」會先用 Claude Code 的剪貼簿功能，無法使用時才改用 PowerShell。

## 安裝

```bash
claude plugin install table-export --marketplace homTsai/claude-mods
```

## 開發

從本機資料夾載入（在 repo 根目錄執行）：

```bash
claude --plugin-dir mods/table-export
```

檢查與測試：

```bash
claude plugin validate mods/table-export
```

```bash
claude plugin test mods/table-export
```

- `hooks/register.tsx`：匯出列、右鍵選單與動作
- `hooks/table.ts`：表格解析與 HTML／TSV／CSV／JSON／純文字輸出
- `scripts/clipboard.ps1`：繪製圖片、寫入剪貼簿。檔案內容必須維持純 ASCII，否則 PowerShell 5.1 會讀錯編碼
