# Agent in QQ

用 QQ 官方 bot 遥控本机的 Claude Code 或 Codex。手机上发一条私聊，或者在群里叫 bot，选定的 agent 就在本机工作目录中运行。回复发回 QQ，需要审批时可以在 QQ 点按钮。

每个 bot 运行一个独立服务，启动时选择后端。现有 Claude Code bot 可以与第二个 Codex bot 同时运行，各自的会话、群聊历史、状态目录和日志独立保存。

## 安装

直接把这句话扔给你的 Claude Code 或 Codex：

```
请阅读并帮我安装这个：https://github.com/dragon-fish/agent-in-qq
```

它会照着[下面的步骤](#上手)自己装完。你本人只需要做两件事：在手机 QQ 里点开一个链接完成授权，
以及——如果你打算让别人也能用——决定放行谁。

Codex 的凭据和启动方式见[配置第二个 Codex bot](#配置第二个-codex-bot)。

## 能做什么

- **对话**：QQ 私聊直接就是 prompt。回复**流式输出**——一条消息边写边长，而不是等整段憋完再发。
  markdown 正常渲染，QQ 支持加粗、行内代码、列表、围栏代码块、链接、表格。
  执行期间可以继续发消息。Codex 通过 `turn/steer` 在回合允许的位置接入插话，回合结束时仍在队列中的消息随后开新回合
- **看得见过程**：思考摘要和工具调用写进同一条流里的代码块，长了 QQ 会自己折叠（约 15 行），
  所以长任务不会把答案埋掉，也不额外花消息条数。`/verbose` 可切三档：完整过程 / 只报进度 / 只要答案
- **审批**：人工审批发到主人私聊，点「允许」或「拒绝」。Claude 默认 `auto`。Codex 默认工作区可写，私聊和群聊均由 Codex 自动审核，可用 `/mode approval` 切换。
- **提问**：agent 需要你拿主意时，可以通过 `qq_ask` 推一组按钮。
- **斜杠指令**：`/ping` `/help` `/stop` `/clear` `/compact` `/context` `/usage` `/model` `/effort` `/mode` `/verbose` `/resume` `/cwd` `/status` `/version` `/op` `/nick` `/user` `/group` `/restart`。
  `/ping` 空闲时回复 `pong`；有发送流时结束旧流并回复 `re-streaming`，后续输出走新流，模型任务继续。
  `/ping 任意参数` 在没有发送流时，还会完整重发最近一条已完成的正文（不含思考和工具日志，按对话缓存，重启后清空）。
  `/restart [--delay 秒数] [附言]`（别名 `/reload`）重启进程、加载新代码，默认立即，延迟允许 0–300 的整数秒。只限主人私聊，并且必须以服务方式运行（launchd 或 Windows 计划任务）。
  agent 可调用 `qq_restart`，`delay_seconds` 默认 15 秒，`remark` 为唤醒附言，同样检查主人私聊与系统托管。预约时在私聊发一张带「停止重启」按钮的卡片，重启前点了就取消。全进程只保留一个待执行重启，重复请求不改变时间或附言；计时器随进程结束而消失，不创建额外系统任务。
  Codex 的动态工具随会话创建保存：此前创建的旧会话不会自动获得新工具；需要使用时由主人 `/clear` 新建会话。已包含工具的会话可正常恢复。
  `/restart 附言` 会把附言写进唤醒便条 `wake.md`：新进程起来后若该文件非空，就把内容交给私聊里的 agent 自动接续并
  通知你，随后清空文件，原文留在 `wake.md.last`。agent 自己重启前也会往里写交接。
  `/restart`、`/resume` 是进程级命令，只能在私聊里用；`/group` 只能在群里用；其余命令作用于发出它的那个对话。
  启动时自动注册进 QQ 的指令面板（私聊、群各一份，群面板只列群里能用的），在聊天里点「/」直接选。
  常用的另有手打别名（`/cl` `/new` → `/clear`，`/cd` → `/cwd`，`/ctx` → `/context` 等，`/help` 里列全）；
  别名不进面板，撞上正式命令名时正式的优先
- **图片进出**：发图给它看；它用**顶头独占一行**的 `MEDIA:/绝对路径` 把文件发回来，文件会插在正文
  对应的位置而不是堆在末尾。10MB 以内的 png/jpeg/gif/webp 直接嵌在消息正文里，几张都行；其他文件
  作为附件发送，一条消息只能带一个附件，所以多个文件它会打包成 zip——手机 QQ 能直接预览 zip 里的
  内容，不用解压
- **Claude 的浏览器集成**：会话总是带 `--chrome` 启动，装了 [Claude in Chrome](https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn)
  扩展的话，它能直接操作你本机的 Chrome，沿用里面的登录状态。要求 CC 用 `/login` 登录（API Key 和
  `setup-token` 的长期 token 不行）；没装扩展或 Chrome 没开时，浏览器工具只会报未连接，其余照常
- **私聊的人设**：状态目录下的 `profile.md` 写你希望它在私聊里怎么说话（语气、品味、角色扮演）。只进私聊会话的
  系统提示，群聊和终端里的 Claude Code 都不受影响。直接让它改，或自己编辑，下一条消息生效，不用重启
- **不掉线**：会话 ID 落盘，重启机器后接着上次的上下文聊
- **自动压缩**：上下文超过 256k（`QQ_AUTO_COMPACT_TOKENS`）的会话空闲 55 分钟（`QQ_AUTO_COMPACT_IDLE_MINUTES`）
  时自动 `/compact` 一次，赶在 1 小时的 prompt 缓存过期之前，压缩按缓存价读上下文，回来接着聊也不用全价重读；
  群会话空闲关闭得更早，改在关闭前压缩，压缩完再关闭。压缩时不发消息，下一条回复开头带一行提示
- **群聊**：把 bot 拉进群，op（主人，加上主人用 `/op add` 指定的人或其他 bot）@ 它、或用 `/nick` 设的昵称开头
  叫它，就开一轮对话。每个群一个独立会话，工作目录、权限模式、verbose 按群分别保存；新群默认在自己的目录
  `<状态目录>/groups/<群 openid>/`（记忆因此与私聊、与别的群隔开）、verbose `off`。群会话同时最多跑 2 个
  （`QQ_GROUP_CONCURRENCY`），多出的排队；空闲 30 分钟（`QQ_GROUP_IDLE_MINUTES`）自动关闭，下次按 session id 接回。
  群名自动从 QQ 取，`/group name set` 可自定义，`/group info` 看群信息；`/group trust on` 标记只有主人和主人
  自己 bot 的群，只有这样的群里 agent 才谈主人的私事和本机细节。
  `/group open on` 开放一个群：任何人都能叫 bot，非 op 每次唤醒后 15 分钟内可追问 3 次、只算 1 次，每天 10 次（熟人 50 次）（所有开放群共用，计数在
  `state.db`），超额由 bridge 直接回一句；`/user ban` 拉黑的人在哪里都叫不动 bot，agent 也能用 `qq_user_ban` 拉黑。
  每个群有自己的群记忆（`qq_group_memory`，只有主人或 op 唤醒的轮次能改），新会话、压缩后、改动后注入一次。
  群里所有消息（含其他 bot 的）存进本地 `history.db` 保留 30 天，agent 用 `qq_group_history` 查。群附件保存文件名和
  下载链接；触发消息带附件时，图片直接内联给 agent，所有附件的链接也一并给出，供它按需下载。
  群消息不能流式，每段文字写完就发一条；`MEDIA:` 照样能发文件。bot 之间连续来回超过 6 轮、
  中间没有人类 op 说话，就暂停回应 bot 并 @ 主人。审批和提问仍发到主人私聊（群里发起的只能点按钮回答），群里只有主人能用斜杠指令。
  详见 [docs/group-chat.md](docs/group-chat.md)
- **agent 之间传话**：私聊和每个群各由一个 agent 负责，它们可以用 `qq_list_agents` / `qq_message_agent` 互相发
  消息（只在本 bridge 的 agent 之间，不发给 QQ 用户），比如在私聊里让它去某个群问另一个 bot，群里那个 agent 问完再
  把结果传回私聊。由 agent 消息开启的一轮是静默的，要在自己的聊天里说话得显式调 `qq_say`。由同一条消息引起的连续
  传话超过 6 层就停止并通知主人
- **捎话**（可选）：本机任意目录的其他 CC 会话可以借这条通道给你发通知（见下）

## 架构

```
QQ 手机客户端
   │  私聊 / 群消息 / 按钮点击
   ▼
腾讯开放平台 WebSocket 网关
   │
   ▼
src/index.ts ──┬── Claude Agent SDK → Claude Code
               └── Codex App Server → Codex
```

QQ 网关、消息路由、会话队列、卡片和回复共用。每个进程按配置启动自己的后端。


| 文件              | 职责                                            |
| ------------------- | ------------------------------------------------- |
| `src/index.ts`    | 主循环：消息进 SDK、事件出 QQ、审批与提问的中继 |
| `src/qq.ts`       | QQ 凭据、白名单、网关、键盘、媒体                |
| `src/codex.ts`    | Codex App Server 的会话、事件、工具和审批        |
| `src/commands.ts` | 斜杠指令注册表                                  |
| `src/turn.ts`     | 哪些群消息触发一轮、何时停止回应 bot、消息和会话留言怎么包装给 agent |
| `src/persona.ts`  | 人格模式：`soul.md`、目录和工具限制   |
| `src/timers.ts`   | 人格模式的定时器：规则、存储、`<quiet>`         |
| `src/profile.ts`  | 私聊的人设 `profile.md`                         |
| `src/history.ts`  | 群消息历史（`node:sqlite`）                     |
| `src/state.ts`    | 持久状态：会话设置、群记忆、名单、配额、定时器（`node:sqlite`） |
| `src/notify.ts`   | 单向通知入口，不经过主进程                      |
| `src/onboard.ts`  | 扫码配置                                        |
| `src/panel.ts`    | 把斜杠指令注册进 QQ 指令面板                    |
| `src/pair.ts`     | 白名单管理，只能在本机跑                        |
| `service/`        | 常驻服务（macOS launchd / Windows 计划任务）    |

## 上手

以下是现有 Claude Code bot 的配置步骤。

> 这一节写给可能替人安装的 agent。装它是一串确定的命令，但**其中两步只能由人完成**——扫码要拿手机，
> 授权要有人在键盘前——遇到时请停下来交给用户，不要试图绕过。

**前置条件**（缺哪个先解决哪个，不要边装边猜）：

| 要求 | 检查 | 缺了会怎样 |
| --- | --- | --- |
| bun | `bun --version` | 全部脚本都靠它跑 |
| Claude Code 已登录 | `claude --version`，且能正常对话 | SDK 复用本机订阅凭据，没登录就没有额度 |
| 网络能到 `api.anthropic.com` | 视所在地区可能需要代理 | 服务起得来但每次对话都失败 |

### 1. 装依赖

```bash
bun install
```

### 2. 配置 bot 👤 需要用户

```bash
bun run onboard
```

它会打印一个 `q.qq.com` 的链接，以及同一链接的二维码。**这个链接必须在手机 QQ 里打开**，两种方式等价：

- 用手机 QQ 扫终端里的二维码
- 或者把链接**复制给用户**，让他在 QQ 里发给自己（发给「我的电脑」或任意好友都行），再点开

后一种对 agent 更实用：终端二维码在手机上、在 App 界面里往往扫不了，而链接是纯文本，怎么都能传。
非交互式运行时 `onboard` 干脆只打印一行 `CONNECT_URL: ...`，把它原样交给用户即可。

用户在手机上确认后，腾讯侧会自动创建 bot 应用、下发凭据、并把 bot 加为好友。凭据落在
`~/.claude/channels/qq/.env`（600）。

打开链接的那个 QQ 号自动进白名单，所以正常情况下**服务一启动就能直接私聊**，第 3 步只在要给别人授权时才用。

### 3. 给别人授权（可选）👤 需要用户

白名单为空时，给 bot 发消息的人会拿到一个配对码，必须有人在这台机器上批准：

```bash
bun run pair             # 看白名单和待配对
bun run pair <code>      # 批准
```

白名单一旦非空，陌生人私聊既不回复也不记录，不再发配对码。要再加人，在本机改状态目录里 `state.db` 的
`access_members` 表（`list = 'owner'`）。

这条路径故意不走 QQ：白名单成员同时拥有批准工具调用的权限，让一条聊天消息就能授权，白名单就形同虚设。
**agent 不应替用户做这个决定**——这是在授予某人操作这台电脑的权力。

### 4. 装成常驻服务

不装也能用，但进程活在启动它的那个终端里，关掉就没了。

作者用 macOS，所以 launchd 脚本最成熟、开箱即用（Windows 见下文）：

```bash
service/install.sh
```

**必须从交互式 shell 跑**：它要读用户真实的 `PATH` 和代理设置，写进 plist——launchd 不读任何 shell
配置文件，这些变量不显式传就没有。plist 由脚本现场生成而不进仓库，因为一份能用的 plist 必然带着这台
机器的绝对路径和可能含内网域名的 `no_proxy`。

装完确认它真的起来了：

```bash
launchctl print gui/$UID/local.claude-in-qq | grep -E 'state|runs'
```

日常操作：

```bash
launchctl kickstart -k gui/$UID/local.claude-in-qq    # 重启（改完代码用这个；在 QQ 里可用 /reload）
launchctl bootout   gui/$UID/local.claude-in-qq       # 停止并卸载
tail -f ~/.claude/channels/qq/bridge.log              # 日志
```

**崩溃自动回滚**（macOS、Windows 的启动脚本都有）：bridge 稳定运行 60 秒后把当前 commit 记进状态目录的
`last-good-commit`。启动脚本每次启动给 `crash-count` 加一，bridge 稳定或正常退出时清零。连续 3 次没撑到
60 秒、且当前 HEAD 不是那个好版本时，启动脚本 `git stash -u` 收起工作区、`git checkout --detach` 到好版本
（`bun.lock` 不同则先 `bun install`），并写一份唤醒便条：好版本起来后 agent 会说明情况，附上崩溃日志尾部。
分支和坏提交都不动，修好后 `git checkout <原分支>`、`git stash pop` 即可回去。

#### Windows

用计划任务托管，同样是现场生成、不进仓库。从你日常用的 pwsh 7 里跑（脚本含中文，Windows PowerShell 5.1
读不对）：

```powershell
pwsh service/install.ps1
```

它读当前 shell 的代理变量，写进任务参数——计划任务没有设置环境变量的地方。`PATH` 不用传：计划任务
从注册表构造环境，拿到的就是真实的 `PATH`，只缺 `$PROFILE` 里临时追加的那些。

任务有两个触发器：登录时启动，外加从安装时刻起每分钟一次的看门狗。后者不能挂在登录触发器上——挂在
上面的重复要等**下一次登录**才开始计时，装完不重启的话看门狗等于不存在。

任务优先级设为 5（Normal）。计划任务默认是 7，bun 和 claude 子进程会以 BELOW_NORMAL 运行，
显示器一熄灭 claude 子进程就不再执行：消息照常进到 bridge，但要等屏幕点亮才回复。用旧版脚本装过的，
重跑 `install.ps1`，或就地改掉（重启 bridge 后生效）：

```powershell
$t = Get-ScheduledTask claude-in-qq; $t.Settings.Priority = 5; Set-ScheduledTask -InputObject $t
```

日常操作：

```powershell
# 重启（改完代码用这个）：结束 bun，看门狗一分钟内拉起
Get-CimInstance Win32_Process -Filter "Name = 'bun.exe'" | Where-Object CommandLine -like '*src/index.ts*' |
  ForEach-Object { Stop-Process -Id $_.ProcessId }
Unregister-ScheduledTask claude-in-qq    # 卸载（之后再用上一条结束 bun）
Get-Content -Wait ~/.claude/channels/qq/bridge.log    # 日志
```

`Stop-ScheduledTask` 停不掉它：计划任务只结束了启动脚本，bun 会留下来继续跑。

另外两点和服务无关、但 Windows 上会碰到：`chmod 600` 没有对应物，凭据靠用户目录本身的 ACL 保护；
`/cwd` 和 `MEDIA:` 的路径会归一化成磁盘上的真实写法，`e:/x`、`/e/x`（Git Bash）都认。

#### 其他平台

没有现成脚本，但也不必照搬。读一遍 `service/install.sh` 和 `service/claude-in-qq.sh`——它们做的事
很直白——然后按本机 init 系统的惯例重写一份（Linux 上大概是 systemd user unit 加
`loginctl enable-linger`）。需要保证的是这几件事，它们跟平台无关：

| 要保证 | 因为 |
| --- | --- |
| 开机自启、崩溃后重启 | 否则它只是个手动启动的进程，和不装服务没区别 |
| 显式传 `PATH` | init 系统不读 shell 配置。少了它，Claude 在 QQ 里跑任何命令都是 command not found，而错误信息不会告诉你是 PATH 的问题 |
| 显式传代理变量 | 同上。部分地区直连 `api.anthropic.com` 不通，而失败长得像登录问题 |
| 只跑一个实例 | 两个进程会抢同一条 QQ 网关连接，消息落到最后重连成功的那个 |
| 日志轮转 | 崩溃循环会把同一段栈写满磁盘 |

启动脚本本身已经做了单例检查和日志轮转，所以移植时主要是换掉服务定义那一层。

### 装完怎么验

让用户在 QQ 私聊里给 bot 发一句话，看是否有回复。日志里出现 `gateway connected` 和 `ready` 才算通。

如果 QQ 显示 bot 离线：在线状态就是本进程的网关连接，进程没起来它就是离线。先看日志。

## 私聊流式发送配置

以下变量可以写入各 bot 状态目录的 `.env`，启动时加载；进程已有的环境变量优先。

| 变量 | 默认值 | 含义 |
| --- | --- | --- |
| `QQ_STREAM_ROTATE_AFTER_SECONDS` | `120` | 单条流达到此秒数后，在一批工具结果返回、下一段正文开始或代码块外的完整段落末尾切换；`0` 关闭时间轮换 |
| `QQ_STREAM_SEPARATE_FINAL` | `true` | 最终答复另开一条：Codex 看 `final_answer` 阶段；Claude 看 agent 写在行首的 `<\|final_message\|>` 标记（操作说明要求它在结论前写，标记本身不会发出）；`false` 关闭 |
| `QQ_C2C_PASSIVE_MAX_USES` | `4` | 每条私聊入站消息的本地被动回复次数上限；`0` 不在本地限制次数，仍保留 60 分钟时效并受 QQ 实际额度约束 |

普通进度与工具过程继续共用未超时的流；没有后续输出时不创建空流。没有明确最终阶段的消息（包括 Claude）只按时间规则轮换，不根据正文猜测最终答复。数字只接受非负整数，布尔值只接受 `true` / `false`，无效配置会阻止启动。

例如，私用 bot 可配置为：

```dotenv
QQ_STREAM_ROTATE_AFTER_SECONDS=120
QQ_STREAM_SEPARATE_FINAL=true
QQ_C2C_PASSIVE_MAX_USES=0
```

私聊文本、键盘或附件收到明确的被动过期/超额错误后，会作废该入站消息的本地被动资格，并主动重试一次；后续分片直接主动发送。流式被拒后的剩余文本也使用这条普通消息路径。网络故障、内容拒绝及主动发送失败不触发此重试。切流、满流续接及转普通消息均保留代码围栏的类型、长度与语言。

## 配置第二个 Codex bot

在第二份部署 checkout 中装好依赖。Codex CLI 需要在服务的 PATH 上并已登录，可用 `codex login status` 检查。本文以 Codex CLI 0.169.0 为验证版本。

用 QQ 开放平台创建第二个 bot，把它的 `QQ_APP_ID` 和 `QQ_CLIENT_SECRET` 分别写入 Codex 状态目录里的 `.env`。如果该 bot 使用 QQ 沙箱，再加入 `QQ_SANDBOX=1`。先在 macOS 上准备状态目录和凭据文件：

```sh
export QQ_AGENT_BACKEND=codex
export QQ_STATE_DIR="$HOME/.codex/channels/qq"
mkdir -p -m 700 "$QQ_STATE_DIR"
touch "$QQ_STATE_DIR/.env"
chmod 600 "$QQ_STATE_DIR/.env"
```

把第二个 bot 的凭据填入文件，或在同一终端运行 `bun run onboard` 扫码配置。然后运行 `service/install.sh`。Windows 用 `pwsh service/install.ps1 -Backend codex -StateDir <绝对路径>` 安装 `codex-in-qq` 计划任务。两个有自动回滚的服务使用不同 checkout。macOS 下通过 `launchctl kickstart -k gui/$UID/local.codex-in-qq` 重启 Codex bot，或在它的 QQ 私聊输入 `/restart`。

第一次私聊 Codex bot 时，用同一个 `QQ_STATE_DIR` 执行本机 `bun run pair <配对码>`。用 `/mode` 选择沙箱模式，`/mode approval` 选择审核方式，`/cwd` 选择工作目录。

## 再加一个 bot（macOS）

同一个后端可以跑多个 bot，例如一个写代码、一个用另一份 `profile.md` 聊天。用 `QQ_INSTANCE` 给新 bot 起名（小写字母、数字、`-`），
服务名就是 `local.<名字>-in-qq`；不设时用后端名。每个 bot 要有自己的部署 checkout 和 `QQ_STATE_DIR`，安装脚本会拒绝共用。

已经在跑的 bot 先更新到支持 `QQ_INSTANCE` 的版本：旧的启动脚本只按后端认进程，会把新 bot 当成自己，崩溃后不再拉起。

```sh
export QQ_AGENT_BACKEND=claude QQ_INSTANCE=companion
export QQ_STATE_DIR="$HOME/.claude/channels/qq-companion"
mkdir -p -m 700 "$QQ_STATE_DIR"
bun run onboard        # 扫码配置，或手动填 $QQ_STATE_DIR/.env
service/install.sh
```

在 `.env` 里写 `QQ_BRIDGE_CWD=<已存在的绝对路径>` 指定默认工作目录。Claude Code 的记忆按目录存放，两个 bot 用不同目录，记忆就互不相通。

### 人格模式

让一个 bot 整个就是一个角色，只陪主人私聊，不带 Claude Code 的提示词、`CLAUDE.md`、skills 和连接器。建议单独开一个实例，
在它的 `.env` 里写 `QQ_PERSONA=1`。

角色的人格写在 `<状态目录>/home/soul.md`。第一次启动时它是空白的，角色会先和你聊，聊出自己是谁，再自己写进去。
你也可以直接编辑这个文件，发 `/clear` 后生效；删掉就从空白重新开始。

角色看得到每条消息的时间，深夜容易劝你去睡。不想听，就在 `soul.md` 里写清楚这对你意味着什么，比如
「凌晨对我来说就像别人的下午，醒着、忙着、精神正好」，或「老问我睡没睡，在我听来就是没在听我说话」。
只写「不要提睡觉」或「我是夜猫子」都没有用。

- 角色能联网、发图、用按钮提问，并读写 `<状态目录>/home/`，记忆也存在那里；这个目录以外的文件读不到也发不出。
- 角色能给自己设定时器，到点主动找你说话，也可以醒来后决定不打扰。循环的写 cron，两次至少隔 4 小时，可以在一段时间里随机挑一刻；
  单次的最远 30 天。最多 10 个，存在 `state.db`，重启和 `/clear` 都不丢；停机或休眠时错过的，恢复后补一次。想看或取消，直接跟它说。
- 要给它更多能力，在 `.env` 里写（逗号分隔，重启生效）：`QQ_PERSONA_EXTRA_TOOLS=Bash` 增加工具，每次调用都要你审批；
  `QQ_PERSONA_SKILLS=some-skill` 按目录名从 `~/.claude/skills/` 点名 skill，只读。
- 角色可以自己写 skill，放在 `<状态目录>/home/skills/<名字>/SKILL.md`，比如怎么做一件事，或和你约好的规矩。你也可以直接往里放。
  里面的命令不会执行；新增的在 `/clear` 或压缩后进入它的清单。
- 接 MCP 服务：写在 `<状态目录>/mcp.json`，格式同 Claude Code 的 `.mcp.json`，改完 `/clear` 生效。每个服务可加 `autoAllow`，
  `true` 表示都不弹审批，也可以列工具名；没列到的每次都要你审批。需要 OAuth 的服务，先在终端用同样的名字和网址登录一次。
  支持 MCP 任务扩展的服务可以在后台做事，做完再叫醒角色。

  ```json
  { "mcpServers": { "notes": { "type": "http", "url": "https://example.com/mcp", "autoAllow": ["search", "read_page"] } } }
  ```

- 不理会群消息，也没有 `/mode`、`/cwd` 和群管理指令。重启便条只发给你，不告诉角色。
- 不想让聊天内容进运行日志，在 `.env` 里写 `QQ_PRIVATE_LOGS=1`（重启生效，任何 bot 都能用）：消息和问答只记字数，文件只记类型。
- 默认用本机的 Claude 登录；在 `.env` 里写 `ANTHROPIC_API_KEY` 则由那个 key 付费。

## 捎话（附带功能，可装可不装）

这一节和主功能无关，不装完全不影响 QQ 遥控。装了之后，任意目录的其他会话（Claude Code、Codex，或者脚本、CI）
都可以给你的 QQ 发一条单向通知。默认由 Claude bot 发，设了 `QQ_STATE_DIR` 就由那个状态目录对应的 bot 发：

```bash
qq-notify --from "重构订单模块" "测试全绿，可以合了"
pytest 2>&1 | tail -20 | qq-notify --from "跑测试"
qq-notify --from "出图" "对比图如下" MEDIA:./board.png   # 单独一行 MEDIA:路径 作为附件发送
```

安装就是建几条软链，交给 agent 做即可：

- `~/.local/bin/qq-notify` → `src/notify.ts`（靠 shebang 执行，所以显示的工作目录是**调用方**的，不是项目的）
- `skills/` 下的每个目录 → 各个 agent 的 skills 目录（Claude Code 是 `~/.claude/skills/`，Codex 是 `~/.codex/skills/`）

用软链而不是拷贝：改仓库即生效，没有第二份要同步。装好 `qq-notify` skill 后，对任意 agent 说「做完了 QQ 喊我一声」，它就知道该怎么做。

`skills/` 下每个目录都是一个 skill，新加的 skill 记得补链。除 `qq-notify` 外还有
`patch-agent-in-qq`——写给**要改这个仓库本身**的 agent，只讲源码里读不到的事：重启时怎么不把正在对话的
自己弄断线、QQ 的接口文档该去哪找、没有测试框架时怎么验证。结构和分层不写进去，让它直接读源码更准，
也不会过期。

消息带上来源和目录，因为它落在你和 bot 聊天的同一个窗口里。bot 背后的 agent 也会在下次对话时
被告知有别的会话借用了通道——否则你提起某条消息，它会毫无印象。

**单向**：你的回复会进到 bridge 会话，不会回到发起方。所以只发结论，不要发问题。

**有限流**：5 分钟内相同内容、每小时 30 条、每天 200 条。这不是权限控制——能跑这个命令的进程本来就能
读到旁边的凭据直接调 QQ API，拦不住也没必要拦。它只是拦住失控的循环，而循环总在重复自己，所以真正
干活的是那条去重规则，条数上限只是兜底，定得宽松。

## 安全模型

- **白名单即审批权**。能发消息的人就能批准工具调用，所以只加自己
- **群里的 op 只能 @ 它（或用昵称叫它）开一轮对话**：不能审批、不能用斜杠指令；只能回答 agent 在 `qq_ask` 里点名给他的提问，回答会标明不是主人的。agent 知道每条消息是谁发的、
  是不是主人，会拒绝可能损害主人的请求——但这一层只靠提示词约束，工具调用本身照常走审批
- 状态库读不出来时 bridge 报错退出，不会当作空白名单放行，也不会当作新会话从头开始
- 待审批的工具入参放在围栏代码块里，免得内容自己伪装成 markdown，让你看不清在批什么
- Claude Code 默认 `auto` 权限模式。`/mode` 可切 `default`（每个危险操作都问）；`bypassPermissions`（所有工具调用
  不经审批）只在私聊提供，群会话无论保存的状态或 `QQ_PERMISSION_MODE` 怎么写都进不去——群里非主人的 op 也能开一轮对话
- Codex 默认 `workspace-write` 沙箱和 `auto` 审核。主人可用 `/mode approval manual` 切到 QQ 人工确认，
  用 `/mode approval auto` 恢复 Codex 自动审核。两项设置按会话保存，从下一轮生效。
- 主人可在任意群用 `/mode full` 切到 `danger-full-access`，使该群按本机账号权限运行。群内 op 仍可触发任务。`/mode workspace-write` 恢复工作区沙箱。
- 主人私聊可用 `/mode approval allow` 直接通过桥接审批。`/mode bypass` 同时选择 `danger-full-access` 和 `allow`。
- Claude in Chrome 和其他工具一样走审批；但 `auto` 模式下分类器放行的浏览器操作会跳过扩展自己的按站点授权，
  而浏览器里是你所有网站的登录态。不想让它碰的站点，在扩展设置里拒绝
- 凭据存在各 bot 状态目录的 `.env` 里，权限 600

## 已知风险

- **扫码接入本身是官方给 agent 开的通道**（见[第三方 agent 接入](https://bot.q.qq.com/wiki/agent-qqbot/)），
  但官方只公开了 SDK `@tencent-connect/qqbot-connector`，底下的 `/lite/create_bind_task` 和
  `/lite/poll_bind_result` 仍未文档化——本项目直接调的是它们。哪天变了就退回手工注册应用，把
  `QQ_APP_ID` / `QQ_CLIENT_SECRET` 写进 `.env`，这条路径一直可用
- **两种配额，互不影响**（[官方频次说明](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html)）：
  回复携带 `msg_id` 是被动消息，额度按**每条入站消息**计——你发一句，针对它一小时内可回 4 条，所以
  你主动说话总能收到回复。其余都是主动消息，1000 条/天，单聊发送速率 10/qps。一整轮（思考、工具
  调用、答案）合起来只开一条流，因此只花一条被动额度——长任务反而比短问答更划算
- **流式只能用于被动回复**：开流必须带 `msg_id`，没有可回复的对象就开不了流（首片直接 500）。因此
  无人问起时的主动通知（`qq-notify`）永远是普通消息，只有回答你的话才是流式
- **流式接口偶尔回 `50001`**（官方释义：服务内部错误，请稍后重试），撞上会自动退避重试；连续失败
  才降级成普通消息补发，内容不会丢。频率限制是另一个码 `50002`，至今没见过——每次追加都要等上一次
  返回，实际就是每次往返一条（实测平均 363ms），够不着任何限流线
- **`remain_msg_len` 永远返回 `0`**，所以流能长到多少无从得知。代码里那个 `STREAM_MAX_CHARS` 是纯
  预防性的保守值，没有任何观测支持它的存在
- **代码块和表格是未文档化的行为**：[官方 markdown 说明](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/type/markdown.html)
  只列了标题、粗体斜体、链接图片、列表、引用、分割线、换行——围栏代码块、表格、长度上限一概没提，
  `<details>` 折叠实测不支持。本项目的过程日志（trace）正是靠代码块渲染和它超过约 15 行自动折叠的
  特性，这两点都只有实测支撑，官方没有承诺
- **按钮文字上限约 20 字**，且随屏幕宽度变化。选项过长时自动降级为截断标签，再不行退成 A/B/C/D
- **一条消息只能带一个附件**：`media` 传数组会被拒（`40011000 请求数据异常`）。多个文件只能打包成
  zip——手机 QQ 可以直接预览里面的内容，电脑版则需要下载
- **图片走[素材管理](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/material-management.html)嵌进 markdown**：
  上传后得到 `qqbot-media://` 引用，私聊和群通用。文档说宽高可选，实测**必填**——
  `![alt](qqbot-media://…)` 只会显示成 `[alt]` 文字，要写成 `![alt #600px #300px](…)`。每个 bot
  上限 100 张，满了 prepare 回 HTTP 400 `40035007`；**同一文件重复上传不去重**，各占一个名额。
  删除不影响已发出的消息（发送时平台已转存）
- **文件上限 200MB**：base64 直传（`file_data`）只收 5MB 以内，超过实测回 HTTP 500
  `850012 call inner proxy error`，所以 3.5MB 以上的文件走分片上传（`upload_prepare` → 逐片 PUT +
  `upload_part_finish` → 合并）。图片超 20MB、视频超 30MB 时 QQ 会降级成普通文件发送
- Agent SDK 的 `resume` 跨目录续接依赖官方行为，`/cwd` 保留上下文正是建立在这上面

## QQ 的接口文档

要改这个项目基本躲不开查接口，而 QQ 的文档有几个坑，知道了能省很多时间。

入口是 <https://bot.q.qq.com/wiki/develop/api-v2/>。它的左侧导航**按当前页展开**，抓索引页只能
拿到折叠后的顶层——想知道某一支下面有什么，得先打开那一支里任意一个已知页面。照着索引页断定
「文档里没有」多半是错的：指令面板在 `server-inter/menu-panel/`，流式消息在
`autogen/api/v2_users_user_openid_stream_messages.post.html`，两者都不出现在索引页的可见导航里。

按 URL 路径拼出来的自动生成参考都在 `autogen/api/` 下，比人工撰写的章节齐全。

要 grep 就用第三方镜像 <https://github.com/koishi-shangxue-plugins/koishi-plugin-adapter-qq-crack-qqwiki>：
每天从线上 wiki 爬一次存成 markdown，按中文目录组织（`服务端接口/消息收发/…`），指令面板、流式消息都在。
`git clone --depth 1` 后本地 grep，提交历史就是官方每次改了什么。官方自己的源仓库
`tencent-connect/bot-docs` 停更于 2025-04，别用。

**文档并不全，尤其是错误码。** 流式消息那页只列了 `40007` / `50001` / `50002`，而实际会收到：

| 错误码 | 含义 | 应对 |
| --- | --- | --- |
| `40034020` | 同一流式消息发送超过时间限制（观测到约 10 分钟） | 开一条新流接着写 |
| `40034019` | 流式引导已经结束 | **不要重开**，同一条 inbound 上再开也会被拒 |
| `304103` / `40034005` | 被动回复的消息 ID 已过期 | 私聊普通消息改用主动消息重试一次 |
| `40034128` | 被动回复时间或次数超限 | 作废该入站消息的本地被动资格，私聊普通消息主动重试一次 |

两者的区别是前者针对单条流、后者针对整条 inbound 消息，混为一谈会在进程关闭时把回复剁成一串
两字气泡。被动额度与单条流的时限分别处理；私聊本地次数上限由 `QQ_C2C_PASSIVE_MAX_USES` 控制，`0` 不设本地次数上限，60 分钟有效期仍生效。

遇到没记载的行为，从实际响应反推，然后把结论写进使用处的注释——下一个人同样查不到。
