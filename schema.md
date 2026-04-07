# Quiver Wiki Schema

## Purpose

这个 Wiki 不是原始笔记集合，也不是一次性摘要输出，而是一个持续累积、持续修订的知识工件。

系统必须把新的 source 信息增量合并进已有 Wiki，而不是每次从头生成一份新的总结。

## Language Rules

- 主要使用中文
- 技术术语保留英文，如 React、TypeScript、API、RAG
- 如果原始 source 中的重要英文术语影响理解，保留原文并给出中文解释

## Source Integration Rules

### General

- 原始 source 永远视为事实输入，Wiki 是对 source 的持续整理结果
- 新 source 到来时，优先判断应该更新哪个已有页面，而不是盲目创建新页面
- 只有在现有页面无法合理承载新信息时，才创建新页面

### Update vs Create

- 如果新 source 只是补充已有主题、实体或 ongoing topic，应更新现有页面
- 如果新 source 形成了新的稳定概念、实体、专题或长期值得保留的分析结论，应创建新页面
- Query 产生的高价值综合结果可以创建派生页面，例如：
  - `analyses/`
  - `comparisons/`
  - 或其他明确表示“派生知识”的目录

### Merge Safety

- 不要静默覆盖已有结论
- 更新已有页面时，优先保留既有结论与结构，并把新信息整合进去
- 如果新信息推翻旧说法，必须显式记录：
  - 旧说法是什么
  - 新证据是什么
  - 当前更可信的判断是什么
- 如果无法判断哪一方更可信，保留冲突并标记为 open question，而不是强行统一

## Page Types

### Topics (`topics/`)

每个主题页应包含：
- 一级标题：主题名称
- 概述：主题的长期意义或总览
- 按时间 / 子主题组织的累积事实
- 相关页面链接
- 如有冲突，单独的“冲突 / 待确认”段落

### Entities (`entities/`)

每个实体页应包含：
- 一级标题：实体名称
- 基本信息
- 与该实体相关的重要事实
- 与其他主题或实体的关系
- 相关页面链接

### Derived Pages (`analyses/`, `comparisons/`, etc.)

派生页用于保存 Query 或综合分析得到的耐久知识。

这类页面应包含：
- 一级标题
- 结论摘要
- 分析依据
- 明确列出引用来源页面
- 说明它是分析结果，而不是原始 source 转录

## Index Rules (`index.md`)

- `index.md` 是 Wiki 的结构化目录，不是 append-only 清单
- 每次 ingest / query writeback 后，允许按 section 重写 `index.md`
- `index.md` 应按目录分区，例如：
  - Topics
  - Entities
  - Analyses
  - Comparisons
- 每个条目格式固定为：
  - `- [页面标题](路径) — 一行摘要`
- 如果页面被删除、迁移或降级为不再重要的页面，`index.md` 必须同步更新

## Log Rules (`log.md`)

- `log.md` 是机器可读的操作历史，不只是展示文本
- 每条记录使用稳定标题格式：

```md
## [2026-04-07T12:00:00.000Z] ingest | 健身记录 2024
- source: NOTE-001
- pages: topics/fitness.md
- summary: 更新了健身页面
```

- 支持的操作类型至少包括：
  - `ingest`
  - `query`
  - `lint`
  - `lint-fix`

## Ingest Contract

处理一篇 source 时：

1. 先做 planning
   - 识别相关页面
   - 判断哪些页面是 `create`、`update`、`no-change`
   - 标记潜在冲突
   - 规划 `index.md` 应如何变化

2. 再做 apply
   - 只对 planning 阶段指定要变更的页面加载完整正文
   - 返回更新后的完整页面内容

3. 写入时遵循：
   - 未变化页面不重写
   - 只重写实际变化的页面
   - 同步更新 `index.md`
   - 追加结构化 `log.md`

## Query Contract

回答用户问题时：

1. 必须基于 Wiki 页面回答
2. 每个关键结论应在正文内附带 citation，例如 `[topics/fitness.md]`
3. 如果没有足够依据，明确说明不知道或证据不足
4. 如果 Query 产出了耐久知识，应决定：
   - 更新现有页面
   - 或创建新的派生页面

## Lint Contract

Lint 分两层：

### Rule-based checks

- orphan page：页面未被 `index.md` 收录
- broken / missing wiki link：页面引用了不存在的 Wiki 页面
- missing entity/topic page：正文显式引用了概念但缺页面
- stale structure：页面结构不符合 schema 的基本要求

### LLM-assisted review

- 在全局目录、摘要和近期 log 的基础上，先找 suspicious areas
- 再对可疑页面对 / 主题做深度检查
- 重点发现：
  - contradictions
  - stale claims superseded by newer sources
  - missing cross-references
  - duplicated pages that should be merged

## Output Discipline

- 所有 pipeline prompt 都应优先返回结构化 JSON
- 所有 page rewrite 都必须返回完整页面内容
- 不要返回解释性废话
- 不要生成与 source 无关的猜测性知识
