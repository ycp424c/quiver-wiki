---
name: quiver-wiki-ingest
description: Use when ingesting Quiver notes or external documents into this repository's wiki by directly editing markdown pages, index.md, log.md, and sources-state.json instead of calling the web server.
---

# Quiver Wiki Ingest

## Overview

这个 skill 用于在 `quiver-wiki` 仓库里直接做 ingest。

它的核心约束是：
- 直接操作 `wiki/` 下的 Markdown 页面
- 按 [schema.md](../../schema.md) 做增量整理与归类
- 同步维护 `index.md`、`log.md`，必要时更新 `sources-state.json`
- 完成后运行 `npm run validate:ingest`

不要先启动 Web 服务，也不要调用 `/api/ingest/*`。

## When to Use

- 用户要求“ingest / 导入 / 归类 / 整理”新的 Quiver 笔记或外部文档到 Wiki
- 用户希望通用 agent 直接维护文档，而不是走服务接口
- 需要把新 source 合并进已有主题页、实体页或派生页

不要用于：
- 只做 Query 回答
- 只做 Lint 报告
- 只做结构校验且不改内容

## Workflow

1. 读取 [config.json](../../config.json) 和 [schema.md](../../schema.md)，确认 `wikiPath`、`quiverPath`、`externalPath`
2. 明确本次 source 范围：单篇 note、指定 UUID、外部文档，或一批变更
3. 先做 planning：
   - 哪些页面更新
   - 哪些页面新建
   - 哪些结论存在冲突或 open question
4. 直接编辑 `wiki/` 下页面，不通过 HTTP 接口
5. 同步维护：
   - `wiki/index.md`
   - `wiki/log.md`
   - `sources-state.json`（如果本次 ingest 已确认落盘）
6. 运行 `npm run validate:ingest`

详细规则见 [references/workflow.md](./references/workflow.md)。

## Quick Commands

```bash
npm run validate:ingest
npm run validate:ingest -- --json
npm run validate:ingest -- --paths topics/fitness.md,entities/running.md
npm run validate:ingest -- --changed-only --strict
```

## Non-Negotiables

- 不要静默覆盖已有结论
- 旧结论被新 source 推翻时，要显式写明新旧关系
- `index.md` 必须和页面实际状态一致
- `log.md` 必须追加结构化记录，而不是随手写一句自然语言
- validator 只负责确定性校验，不替代你的内容判断
