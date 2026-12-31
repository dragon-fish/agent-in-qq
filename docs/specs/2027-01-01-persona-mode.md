# 人格模式：整个 bot 就是一个角色

## 目标
让一个 bot 实例只扮演一个角色，用于私聊陪伴。它不自称 Claude Code，也不带编程助手的说话方式。写代码由另一个实例负责。

## 范围
- 包含：Claude 后端、主人私聊、单个角色。
- 不包含：群聊、Codex 后端、同一个 bot 内切换角色。

## 决定
1. 在实例的 `.env` 里写 `QQ_PERSONA=1` 开启，角色定义在 `<状态目录>/persona.md`。开启后文件缺失或写坏时，每条私聊消息都回复原因，不投递；改好后下一条消息恢复。
   原因：如果靠文件是否存在来判断，误删文件会让这个 bot 变成权限完整的 Claude Code。
   Codex 后端开启时拒绝启动。
2. `persona.md` 是带 frontmatter 的 Markdown，字段为 `name`、`description`、`tools`、`extra-tools`、`skills`、`model`，正文是人设。
   原因：沿用 Claude Code agent 文件的格式，容易搬运。
3. 系统提示词由人设加一份简短的 QQ 聊天说明组成，放进 SDK 的 `agent` 定义，不用 `systemPrompt` 的 `append`。不附加 operator context 和 `profile.md`。
   原因：用了 `append`，SDK 会在开头写上“You are Claude Code”。
   聊天说明里写明：自我介绍时不提 Claude Agent SDK，被认真问到是不是 AI 时如实回答。
   原因：SDK 仍会写一句自己的身份，角色会顺口说出来。
4. 不加载 settings、`CLAUDE.md`、claude.ai 连接器和未点名的 skills，不启动 Chrome 集成。指令记录、重启、捎话这类提醒不写进对话。
   原因：它们会把角色拉出戏。重启便条（含崩溃回滚的说明）改为全文发给主人。
   已知限制：SDK 仍会附带主人邮箱等环境信息。
5. 角色住在 `<状态目录>/home/`，这是工作目录，记忆也在其中。文件工具在目录内免审批，目录外直接拒绝；`MEDIA:` 只能发目录内的文件。`persona.md` 在目录外，角色不能改自己的人设。
6. 默认工具：`WebSearch`、`WebFetch`、`Read`、`Write`、`Edit`、`Glob`、`Grep`、`mcp__qq__qq_ask`，都不弹审批。`extra-tools` 在此之上增加，`tools` 整份替换；默认清单以外的工具每次调用都走审批。桥的其他 QQ 工具不注册。
7. `skills` 按目录名从 `~/.claude/skills/` 点名，对角色只读，找不到视为文件写坏。
   原因：skill 可以夹带命令，能写 skill 就等于能执行命令。
8. 修改 `persona.md` 后，新会话生效：`/clear`，或等会话压缩。
   原因：系统提示词在会话首次请求时录入快照。
9. 群消息一律忽略。`/mode`、`/cwd` 和群管理类命令回复不支持，也不出现在帮助和指令面板里；其余命令照常。verbose 默认 `off`。
   原因：`/mode` 和 `/cwd` 会绕开第 5、6 条；记忆不区分聊天对象，进群会泄露私聊内容。
10. 默认使用本机的 Claude 订阅登录。在 `.env` 里写 `ANTHROPIC_API_KEY` 则改用该 key 计费。
11. 没有 `QQ_PERSONA` 的实例行为不变。

## 验收
- 问它是谁，回答角色身份，不提 Claude Code。
- 能联网；让它记住一件事，`/clear` 后仍然记得。
- 读取自己目录外的文件被拒绝，不弹审批；默认清单以外的工具弹审批。
- 发目录外文件的 `MEDIA:` 不会送出。
- 删掉 `persona.md` 后收到原因，消息不投递；恢复文件后正常。
- `/mode`、`/cwd` 不可用，群消息没有反应。
- 主 bot 的私聊和群聊行为不变。
