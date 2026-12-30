# turn-duration

Claude Code mod：在每輪的最後一則回覆下方，以淡色小字顯示這一輪花了多少時間，例如「耗時 1 分 4 秒」。全部在本機執行，不經過模型，也不花 token。

## 說明

- 耗時是 Claude Code 在該輪結束時回報的實際經過時間，包含執行工具的時間。
- 只標示每輪的最後一則回覆，中途的說明文字與 subagent 不會標示。
- 只有 mod 載入後完成的回覆才會顯示，載入前的舊回覆沒有資料。
- 耗時會隨對話紀錄保存，每個對話保留最近 200 輪。
- 介面沒有提供可對應的訊息識別碼時，會改用回覆文字比對；此時若多輪的回覆文字完全相同，這些回覆都不會顯示耗時。

## 安裝

```bash
claude plugin install turn-duration --marketplace homTsai/claude-mods
```

## 開發

從本機資料夾載入（在 repo 根目錄執行）：

```bash
claude --plugin-dir mods/turn-duration
```

檢查與測試：

```bash
claude plugin validate mods/turn-duration
```

```bash
claude plugin test mods/turn-duration
```
