# quiver-wiki-ingest

这个 skill 的版本化源文件在：

- `skills/quiver-wiki-ingest/SKILL.md`

它的目标是让通用 agent 在这个仓库里直接做 ingest，而不是依赖 Web 服务接口。

## 发现方式

很多 agent 不会自动扫描任意仓库下的 `skills/` 目录，因此需要把这个 skill 暴露到 agent 的技能目录。

对 Codex，可使用：

```bash
mkdir -p ~/.agents/skills
ln -s /Users/justynchen/Documents/quiver/quiver-wiki/skills/quiver-wiki-ingest ~/.agents/skills/quiver-wiki-ingest
```

如果已有旧链接，先删除再重新链接：

```bash
rm -f ~/.agents/skills/quiver-wiki-ingest
ln -s /Users/justynchen/Documents/quiver/quiver-wiki/skills/quiver-wiki-ingest ~/.agents/skills/quiver-wiki-ingest
```

## 运行方式

skill 本身负责教 agent 如何直接编辑 `wiki/` 文档。

校验命令由仓库提供：

```bash
npm run validate:ingest
```

可选参数：

```bash
npm run validate:ingest -- --json
npm run validate:ingest -- --paths topics/fitness.md,entities/running.md
npm run validate:ingest -- --changed-only --strict
```

## 边界

- skill 负责 ingest workflow 和文档归类
- validator CLI 只做确定性校验
- 不需要先启动 `quiver-wiki` 服务
