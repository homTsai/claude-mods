# claude-mods

Claude Code mod 合集。加入這個 marketplace 後，可以各自選擇要安裝的 mod。

| Mod | 用途 |
| --- | --- |
| [commit-button](mods/commit-button/README.md) | 在輸入框上方顯示 Claude 建議的 commit message，按一下就在本機 commit |
| [table-export](mods/table-export/README.md) | 回覆含 markdown 表格時，在回覆下方顯示按鈕，複製成圖片、表格、JSON，或存成圖片檔、CSV |
| [turn-duration](mods/turn-duration/README.md) | 在每輪的最後一則回覆下方顯示這一輪花了多少時間 |

## 安裝

在 shell 執行：

```bash
claude plugin install commit-button --marketplace homTsai/claude-mods
```

```bash
claude plugin install table-export --marketplace homTsai/claude-mods
```

```bash
claude plugin install turn-duration --marketplace homTsai/claude-mods
```

桌面版 app 的安裝方式、功能說明與注意事項，請看各 mod 的 README。

## 結構

- `.claude-plugin/marketplace.json`：marketplace 清單，列出所有 mod
- `mods/<名稱>/`：每個 mod 一個資料夾，各自有 `plugin.json`、版本與 README

## 授權

MIT，詳見 [LICENSE](LICENSE)。
