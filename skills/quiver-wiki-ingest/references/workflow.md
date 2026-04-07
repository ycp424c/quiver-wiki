# Quiver Wiki Ingest Workflow

## 1. Read Context First

开始 ingest 前，至少读这些文件：

- `config.json`
- `schema.md`
- `wiki/index.md`
- `wiki/log.md` 最近几条记录
- 与本次 source 相关的现有页面

如果用户指定单篇 note 或外部文档，优先围绕它读取相关上下文，不要先做全量扫描。

## 2. Plan Before Editing

先明确：

- `update-existing`
- `create-new`
- `no-change`

以及：

- 哪些结论需要合并
- 哪些冲突需要保留为 open question
- 哪些旧页可能已经 stale / superseded

## 3. Edit the Wiki Directly

常见目标目录：

- `wiki/topics/`
- `wiki/entities/`
- `wiki/analyses/`
- `wiki/comparisons/`

页面规则以 `schema.md` 为准。

最低要求：

- 标题清晰
- 摘要/概述能支持 `index.md` 一行摘要
- 必要的 `[[wiki-link]]`
- 如有冲突，显式记录，不要硬合并

## 4. Keep Index and Log in Sync

### `wiki/index.md`

必须体现这次 ingest 后的真实页面状态。

条目格式固定：

```md
- [页面标题](topics/example.md) — 一行摘要
```

### `wiki/log.md`

必须追加结构化记录：

```md
## [2026-04-07T12:00:00.000Z] ingest | 健身记录 2024
- pages: topics/fitness.md, entities/running.md
- summary: 合并了健身训练记录并补充跑步实体页
```

## 5. Update `sources-state.json` Carefully

只有在本次 source 已经成功落盘、并且你确认 ingest 完成时，才更新 `sources-state.json`。

如果只是中途 planning 或用户还没确认是否接受改写，不要提前写状态。

## 6. Validate Before Claiming Completion

完成后运行：

```bash
npm run validate:ingest
```

常用变体：

```bash
npm run validate:ingest -- --json
npm run validate:ingest -- --paths topics/fitness.md
npm run validate:ingest -- --changed-only --strict
```

validator 当前覆盖：

- `index.md` 缺失或无效条目
- `log.md` 缺失或格式错误
- orphan page
- broken wiki link
- rule-based stale/superseded page

validator 不会替你决定内容归类，也不会自动修复页面。
