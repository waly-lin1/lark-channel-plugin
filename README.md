# lark-channel

自建 Lark 双向 Channel（MCP server）：Claude Code 的消息推到手机 Lark，Lark 里的回复推回正在运行的会话。Lark 事件走长连接（WebSocket），无需公网地址。

## Claude Code 插件（从零安装）

同一个仓库就是插件和本地 marketplace。插件默认不接收任何消息；只有用户在某个会话里执行 `/lark-channel:listen` 后，该会话才接收该机器人的入站消息，也只有监听中会话的回答会被回传。不依赖 channels，组织未开启 channels 也可用。

### 前置条件

- Claude Code 2.1.271 或更高
- Node.js 18 或更高，`node` 在 PATH 上
- lark-cli：`npm install -g @larksuite/cli`，然后自己在终端运行 `lark-cli config init --new`
- 飞书应用：启用机器人能力；事件订阅方式为长连接，添加 `im.message.receive_v1`；开通 `im:message.p2p_msg:readonly`、`im:message:send_as_bot`；发布版本

插件不需要 `npm install`：MCP server 已打包在 `dist/plugin-server.js`。

### 安装

```
/plugin marketplace add <本仓库的本地路径>
/plugin install lark-channel@lark-channel-local
```

只想临时试用、不写用户配置：`claude --plugin-dir <本仓库的本地路径>`。两种方式的数据目录不同，需要各自配对一次。

### 使用

| 命令 | 作用 |
|---|---|
| `/lark-channel:setup [名字]` | 检查环境；已配对的机器人只显示状态（配对、监听、返回内容），要求重配才继续。未配对时生成 6 位配对码；你在手机上把码发给该机器人，插件记下你的 open_id 并回一条验证消息 |
| `/lark-channel:listen [名字]` | 本会话开始接收该机器人收到的你的私聊；别的会话监听同一个机器人会接管。一个会话同时只绑定一个机器人，换一个即离开原来的 |
| `/lark-channel:stop` | 停止本会话的监听和回传。本会话没有在监听时什么都不改，别的会话不受影响 |

不带名字就是默认机器人；只有 `setup` 不带名字时会先列出 lark-cli 里已有的机器人供选择。

### 多个机器人

一个机器人 = 一个飞书应用 = 一个同名的 lark-cli profile。每个应用都要按上面的前置条件单独开通并发布。

1. 在开放平台建好应用后，在自己的终端运行 `node <插件路径>/scripts/add-bot.js`，按提示输入名字、版本、App ID 和 App Secret。也可以直接用 lark-cli（App Secret 从标准输入读入；国际版用 `--brand lark`；不加 `--use`，默认 profile 不变）：
   ```
   lark-cli profile add --name work --app-id <App ID> --brand lark --app-secret-stdin
   ```
2. `/lark-channel:setup work` 配对一次。
3. 在要用它的会话里执行 `/lark-channel:listen work`。

- 名字只能用小写字母、数字、`_`、`-`，以字母或数字开头，最长 32 个字符；已有 profile 名不符合时用 `lark-cli profile rename` 改名。
- 不同机器人可以同时给不同会话监听，互不影响。
- 配对信息、收件箱、监听绑定、去重记录、待补发队列和审批请求按机器人分开：默认机器人在插件数据目录根下（原有配对继续可用），命名机器人在 `bots/<名字>/`。
- 回复、完成通知和手机审批走本会话绑定的机器人；没有监听的会话调用 `notify` 时用默认机器人。
- 默认机器人跟随 lark-cli 当前 profile。命名机器人不能和它是同一个应用；`lark-cli profile use` 切换当前 profile 后，默认机器人需要重新 `setup`。
- `/config` 里的 `Owner open_id` 只对默认机器人生效（open_id 按应用区分）。

`/config` 里的 `Return content`：`notice`（默认，长任务结束只发固定提醒，对飞书消息的回答由 Claude 用 `reply` 发）或 `full`（整段回答发到飞书，含代码块；超长分段时每段的代码围栏保持完整）。

### 手机审批权限（默认关闭）

在 `/config` 打开 `Phone approval`。之后只有执行过 `listen` 的会话，在需要授权时把工具名和完整命令/参数发到你的飞书，回复 `允许 P123456` 或 `拒绝 P123456`（编号每次不同，只认本人单聊）。

- 超过 `Phone approval wait`（默认 120 秒）、发送失败、内容超过 10 段或出现任何异常时，插件不做决定，回到终端确认；不会默认放行。
- 带编号的回复不会进入任务收件箱，过期编号只回一句“已失效”。
- 命令和参数原文会经过飞书服务器，含密钥的操作请在终端处理。

### 发送可靠性

每段消息带 `--idempotency-key`，重试和补发沿用同一个键；超时等可能已送达的情况只用相同方式重试，只有服务端明确拒绝才改用纯文本。未发出的内容存入 `outbox`，下次回传时补发，55 分钟后丢弃（飞书幂等键有效期 1 小时）。

### 权限提示

监听命令当轮的后台等待脚本已预授权；之后每次重挂和 `reply` 可能弹授权，选择“不再询问”即可。也可以事先在自己的 settings 里添加允许规则：

```
mcp__plugin_lark-channel_lark__reply
Bash(node "<插件路径>/scripts/lark-wait.js" *)
```

未开启手机审批时，没有授权过的操作会停在终端等待确认。

### 注意

- 同一个飞书应用同一时间只应有一个 `event consume` 消费者，否则消息会被分流。监听前关掉该应用的其他消费者（含本仓库的独立 MCP server 且 `LARK_INBOUND` 未关闭的会话）。不同应用各有自己的事件 bus，可以同时消费。
- `/clear`、退出或切换会话会解除监听，需要重新执行 `listen`。
- 消息缓存在插件数据目录的 `inbox.ndjson`，含聊天内容。
- 仅单聊。
- lark-cli 发 markdown 时会合并代码块里的连续空行，并会处理其中的图片链接。

### 开发

修改 `src/` 后运行 `npm run build` 并提交 `dist/`；`npm test` 会校验打包产物是否过期。

## 能力

- 入站：`im.message.receive_v1` -> 授权发送者的消息作为 channel 事件推进会话（meta 带 `sender`、`chat_id`、`message_id`）
- 工具：`reply(text)` 回复最近一个授权会话；`notify(text)` 主动私聊第一个授权用户
- 白名单按发送者 open_id；未授权者只收到一条带其 open_id 的提示，不进会话
- message_id 去重、忽略非用户（机器人自己）消息、超 4000 字符自动分段、断线自动重连
- Permission relay：工具审批弹窗转到 Lark，回复 `yes <id>` / `no <id>`（仅白名单发送者、仅响应已发出的 id；白名单为空时不声明该能力）

## 备选：SDK 传输的操作步骤（LARK_TRANSPORT=sdk）

1. 打开 https://open.larksuite.com/app（国内版 open.feishu.cn/app），创建企业自建应用，添加“机器人”能力。
2. 权限管理开通（以控制台当前名称为准）：`im:message`（获取与发送单聊、群组消息）、`im:message:send_as_bot`（以应用身份发消息）、`im:message.p2p_msg:readonly`（读取用户发给机器人的单聊消息）。
3. 事件与回调 -> 订阅方式选“使用长连接接收事件”，添加事件 `im.message.receive_v1`。
4. 创建版本并发布，租户内可用。若卡在管理员审批：找租户管理员在管理后台“应用审核”批准；没有审批通过就无法使用。每次改权限/事件都要重新发布。
5. 凭证页取 App ID / App Secret，设为用户环境变量（新开终端生效）：
   ```
   setx LARK_APP_ID cli_xxx
   setx LARK_APP_SECRET xxx
   ```
   国内版再加 `setx LARK_DOMAIN feishu`（默认 `lark`）。
6. 先不设白名单，在 Lark 里给机器人发一条消息，回复里会有你的 open_id；然后：
   ```
   setx LARK_ALLOWED_OPEN_IDS ou_xxx
   ```
   多人用逗号分隔，第一个人是 `notify` 的接收者。
7. 安装依赖：`cd D:\project\lark-channel && npm install`
8. 在 Claude Code 项目目录的 `.mcp.json`（或 `~/.claude.json`）注册，node 用绝对路径：
   ```json
   {
     "mcpServers": {
       "lark-channel": {
         "command": "C:\\Program Files\\nodejs\\node.exe",
         "args": ["D:\\project\\lark-channel\\src\\server.js"]
       }
     }
   }
   ```
   （node 路径以 `where node` 为准；凭证从系统环境变量继承，不写进配置。）
9. 启动：
   ```
   claude --dangerously-load-development-channels server:lark-channel
   ```
   首次按提示确认 "I am using this for local development"。恢复会话：
   ```
   claude --resume <session-id> --dangerously-load-development-channels server:lark-channel
   ```
10. 让 Claude 长任务结束后 `notify`；在手机上直接回复即可。

## 最终步骤（lark-cli + 机器人身份，已实测定案）

实测：机器人身份发的消息手机会弹提醒，用户身份自发不弹，所以用 `LARK_TRANSPORT=cli`、`LARK_CLI_IDENTITY=bot`。lark-cli 1.0.101 装在 `D:\npm-global`；`config init --new --brand lark` 和 `auth login` 已由本人完成。

1. 一次性写环境变量（只写传输方式、lark-cli 路径、你的 open_id，不含密钥）：
   ```
   D:\project\lark-channel\setup-env.cmd
   ```
   先看效果可加 `/dry`。完成后新开终端。
2. 在 Claude Code 项目目录的 `.mcp.json`（或 `~/.claude.json`）注册：
   ```json
   {
     "mcpServers": {
       "lark-channel": {
         "command": "C:\\Program Files\\nodejs\\node.exe",
         "args": ["D:\\project\\lark-channel\\src\\server.js"]
       }
     }
   }
   ```
3. 启动（首次确认 "I am using this for local development"）：
   ```
   claude --dangerously-load-development-channels server:lark-channel
   ```
   恢复会话：
   ```
   claude --resume <session-id> --dangerously-load-development-channels server:lark-channel
   ```
4. 在 Lark 里给机器人发消息即可对话；Claude 用 `notify` 主动私聊你（机器人身份，会弹提醒），用 `reply` 回复最近的对话。

bot 身份调用（均用 `--dry-run` 验证过）：
- 收：`lark-cli event consume im.message.receive_v1 --as bot`（NDJSON，stderr 出现 `[event] ready` 即就绪）
- 发：`lark-cli im +messages-send --as bot --user-id <ou_> | --chat-id <oc_> --text -`（文本走 stdin）

### 控制台前置条件

`event consume` 的 dry-run 三项前置（凭证、控制台已发布该事件、权限）均为 ok，10 秒实跑已连上 websocket 并 ready，无报错，即 `config init --new` 已自动具备事件订阅。若收不到消息再到开放平台应用后台核对：机器人能力已开启、`im:message.p2p_msg:readonly` 权限已开通、最近一次版本已发布。

### 备选：用户身份（`LARK_CLI_IDENTITY=user`）

以本人身份给自己发，轮询自己的私聊收消息（`LARK_POLL_INTERVAL_SECONDS` 可调，默认 5 秒）。实测自发不弹提醒，不推荐。`im.message.receive_v1` 只有 bot 身份可订阅，用户身份没有消息事件；user token 约 2 小时过期，刷新令牌 7 天。

### 关于 sdk 传输

`LARK_TRANSPORT=sdk`（上一节的 SDK 方案）仍保留，需要自己建应用并设 App ID/Secret。lark-cli 的凭证由它自己保管（Windows 密钥存储），不经环境变量。

## 收件箱文件旁路（`LARK_INBOX_FILE`）

用途：组织策略屏蔽 channels（`channelsEnabled` 未开）时，入站通知会被丢弃；开启本旁路后，通过白名单与去重的**单聊（p2p）**消息会同时追加写入一个 NDJSON 文件，会话里可用 Monitor 工具 tail 该文件接收消息。复用现有唯一的 `event consume` 子进程，不会另起消费者。

- 未设置 `LARK_INBOX_FILE` 时完全不启用，不产生任何文件或日志。
- 值为绝对路径，例如 `/path/to/data/lark-inbox.ndjson`；目录不存在会自动创建。
- 每条消息一行：`{"ts":"<ISO 时间>","text":"<文本，超 2000 字符截断并加 …>","msg":"<message_id 短哈希，前 10 位>"}`；富文本（post）消息的 `text` 为 lark-cli 渲染出的可读文本（标题、段落、链接、代码块等），其中 @ 只保留名字，图片/视频/附件为 `[图片: 网关未下载，此处无法查看]` 之类的占位；其他非文本消息的 `text` 为 `[non-text message type=<类型>]`。不写 open_id、chat_id、完整 message_id、发送者信息。
- 文件超过 1 MB 时改名为 `<文件>.1`（覆盖旧的）后重新写。写失败只记 stderr，不影响 channel 推送。
- 该文件含聊天内容，所在目录应加入 `.gitignore`。

在 Claude 会话里接收：让 Monitor 工具运行下面的命令，每个新行即一条飞书消息。

```bash
tail -n 0 -f "$LARK_INBOX_FILE"
```

## 只发送实例（`LARK_INBOUND=0`）

多个实例同时订阅入站（bot 身份的 `event consume` WebSocket）时，飞书把事件分流给其中一个，其他实例收不到。设 `LARK_INBOUND=0`（或 `false`）的实例不订阅入站，只提供 `notify`（`reply` 因没有入站会话而不可用）。默认（未设置）保持原行为。

## 测试

`npm test`（假 Lark 客户端，不连真实 Lark）。

## 已知限制

- 必须有常驻的交互式 Claude Code 会话；`-p` / Agent SDK 模式下 channel 不生效
- 电脑不能休眠，断网时消息不会推进会话（重连后 Lark 不保证补发）
- 研究预览功能，需开发标志；Team/Enterprise 组织需管理员启用 channels
- 聊天内容经过 Lark 服务器；不要在消息里发密码、凭证
- 仅支持文本消息；其他类型只推一条“不支持的消息类型”占位
- 群聊：只按发送者 open_id 校验，机器人能收到哪些群消息取决于 Lark 权限配置
- 回复消息发纯文本（msg_type=text），无富文本

## 退出行为

服务在以下任一情况下统一 shutdown：stdin 的 `end`/`close`（Claude 会话退出）、MCP 传输关闭、`SIGTERM`/`SIGINT`/`SIGHUP`、`disconnect`，以及父进程消失（每 5 秒用 `process.kill(ppid, 0)` 探测）。shutdown 幂等，只杀自己 spawn 的 `lark-cli event consume` 进程树（Windows `taskkill /PID <pid> /T /F`，其他平台 `kill(-pid)`），随后 `exit(0)`，3 秒内强制退出。不按进程名杀其他进程。
