# AGENTS.md

## Scope

This file applies to the `quiver-wiki/` repository only.

## Default Language

- 默认使用中文沟通
- 代码、命令、路径、类型名保持原文

## Project Map

- `src/server/index.ts`: 服务端入口，组装 config、store、search、queue 和各类 routes
- `src/server/routes`: API 路由层，负责请求解析和响应拼装
- `src/server/core`: 主要业务逻辑，如 ingest、query、lint、search、wiki-store
- `src/server/llm`: LLM provider 的发现、工厂和具体接入实现
- `src/server/sources*`: source 状态和外部数据来源相关逻辑
- `src/web`: 前端应用，包含 pages、components、hooks 和基础样式
- `schema.md`: Wiki schema 与 ingest/query/lint 的行为约束参考
- `test`: Vitest 测试

## Working Rules

- 修改 API 行为时，先看对应的 `src/server/routes/*`，再定位到 `src/server/core/*`
- 修改业务规则时，优先放在 `src/server/core/*`，不要把核心逻辑散落到 route 层
- 修改模型接入或配置时，优先使用 `src/server/llm/*` 和 `src/server/config.ts` 现有结构
- 修改界面时，优先落在 `src/web/pages/*`、`src/web/components/*`、`src/web/hooks/*`
- 保持现有项目结构，不做与当前任务无关的重构、重命名或搬迁
- 如果改动会影响 Wiki 行为约束，先检查 `schema.md` 是否也需要同步更新

## Commands

- `npm run dev`: 同时启动 server 和 web 开发环境
- `npm run build`: 构建前端并编译服务端 TypeScript
- `npm run test`: 运行 Vitest
- `npm run validate:ingest`: 校验 ingest 相关输入或流程

## Validation

- 改动后至少运行与改动直接相关的命令
- 涉及 server、route、构建入口或类型边界变更时，优先运行 `npm run build`
- 涉及 ingest、schema 或知识写入流程时，额外运行 `npm run validate:ingest`
- 如果未运行验证命令，必须在最终说明中明确指出

## Guardrails

- 不要跳过现有的 config、LLM factory、store/search 抽象直接硬编码
- 不要在没有必要的情况下修改 `schema.md` 中已经约定的 contract
- 不要把前端展示逻辑塞进 server core，也不要把后端规则塞进前端页面组件
