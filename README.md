# Quiver Wiki

`quiver-wiki` 是一个面向 Quiver 笔记库的本地知识整理工具。它会把 Quiver 里的原始笔记和额外导入的外部资料整理成结构化 Wiki，并提供浏览、全文搜索、基于 Wiki 的问答、以及一致性质检能力。

## 灵感来源

这个项目受到 Andrej Karpathy 的 [LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) 思路启发：与其在每次查询时重新从原始文档做一次 RAG，不如让 LLM 持续维护一个可累积、可修订、可交叉引用的持久化 Wiki artifact。

`quiver-wiki` 是这个模式在 Quiver 笔记工作流中的一个具体实现，重点放在：

- 从 Quiver 与外部资料做增量 ingest
- 用 schema 约束 Wiki 的结构和维护方式
- 通过 query 与 lint 持续复用并校正已有知识
- 提供一套本地优先、可直接运行的 Web 界面与工具链

项目当前以本地工作流为主：

- `Ingest`：扫描 Quiver 与外部文档变化，增量写入 `wiki/`
- `Wiki Browser`：浏览 `index.md` 和具体 Wiki 页面
- `Query`：基于现有 Wiki 回答问题，并返回引用页面
- `Lint`：检查 orphan page、坏链、缺失关联、陈旧内容与潜在冲突

## 适用场景

- 希望把 Quiver 笔记持续沉淀为可维护的个人 Wiki
- 想让 LLM 基于结构化知识而不是原始碎片笔记回答问题
- 需要对知识库做增量 ingest，而不是每次重建摘要
- 想把 query 结果按规则回写成长期可复用的派生页面

## 技术栈

- Server: Hono + Node.js
- Web: React + Vite
- Search: MiniSearch
- Testing: Vitest
- LLM Provider: OpenAI-compatible API、Claude、Ollama

## 目录说明

- `src/server/`: 服务端入口、路由、核心 ingest/query/lint 逻辑
- `src/web/`: 前端界面
- `schema.md`: Wiki schema 与 ingest/query/lint 的行为约束
- `scripts/validate-ingest.ts`: ingest 校验脚本
- `skills/quiver-wiki-ingest/`: 让 agent 直接操作本仓库 Wiki 的配套 skill
- `test/`: 单元测试和 fixture

## 环境要求

- Node.js 20+
- npm 10+
- 可访问的 LLM 服务
- 可选：本地 Quiver 资料库（用于 ingest Quiver 笔记）

## 快速开始

1. 安装依赖

```bash
npm install
```

2. 复制示例配置并填写真实值

```bash
cp config.example.json config.json
```

3. 按需修改 `config.json`

- `llm.provider` 支持 `openai`、`claude`、`ollama`
- `llm.baseUrl` 可用于 OpenAI-compatible 服务
- `quiverPath` 指向本地 Quiver 资料库
- `wikiPath` 和 `externalPath` 默认使用仓库内目录

4. 启动开发环境

```bash
npm run dev
```

5. 打开 [http://localhost:3000](http://localhost:3000)

## 配置说明

默认读取仓库根目录下的 `config.json`。也可以通过环境变量 `QUIVER_WIKI_CONFIG_PATH` 指向其他配置文件。

示例配置见 [`config.example.json`](./config.example.json)。

字段说明：

- `llm.provider`: `openai` | `claude` | `ollama`
- `llm.model`: 模型名
- `llm.apiKey`: API Key；使用本地 Ollama 时通常可留空
- `llm.baseUrl`: 自定义 API Base URL；接 OpenAI-compatible 或 Ollama 时常用
- `llm.contextWindowTokens`: 模型上下文窗口估计值
- `llm.enableThinking`: 是否启用模型的 reasoning/thinking 模式
- `quiverPath`: Quiver 资料库目录
- `wikiPath`: 生成的 Wiki 根目录
- `externalPath`: 外部资料导入目录
- `port`: Web 服务端口

## 常用命令

```bash
npm run dev
npm run build
npm run start
npm run test
npm run validate:ingest
```

## 典型工作流

### 1. 初始化 Wiki

- 配置好 `config.json`
- 启动 `npm run dev`
- 进入 `Ingest` 页面先执行扫描，再执行摄入

### 2. 基于 Wiki 查询

- 在 `Query` 页面输入问题
- 系统只基于现有 Wiki 页面回答
- 高价值的综合结论可回写为派生页面

### 3. 质检与修复

- 在 `Lint` 页面运行检查
- 查看历史报告和可自动修复项
- 必要时配合 `schema.md` 调整知识结构

## 开源仓库约定

本仓库默认不提交以下本地或敏感内容：

- `config.json`、`.env*`：本地密钥与私有配置
- `wiki/`、`external/`：个人知识内容与外部资料
- `sources-state.json`：本地 ingest 状态
- `dist/`、`coverage/`、`node_modules/`：构建和依赖产物

如果你要公开 fork 或派生仓库，建议继续遵守这些忽略规则，不要把真实 API Key、私人笔记内容或导出的知识库直接提交到远端。

## 相关文档

- [`schema.md`](./schema.md)
- [`docs/skills/quiver-wiki-ingest.md`](./docs/skills/quiver-wiki-ingest.md)
- [Karpathy: LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)

## 状态说明

当前项目更偏向本地知识工作流工具，而不是面向 npm 发布的通用包，因此 `package.json` 中仍保留了 `private: true` 设置，避免误发布。
