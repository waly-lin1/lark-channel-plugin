# lark-channel

Claude Code 插件：用 Lark / 飞书机器人和正在运行的会话对话。Claude 的回答推到手机，手机回复推回会话。长连接接收事件，无需公网地址，不依赖 channels。

插件默认不接收任何消息。只有执行过 `/lark-channel:listen` 的会话才接收机器人的消息，也只有它的回答会回传。

## 快速上手

需要 Claude Code 2.1.271+、Node.js 18+。

**1. 装 lark-cli**（在终端）

```
npm install -g @larksuite/cli
```

**2. 装插件**（在 Claude Code 里）

```
/plugin marketplace add waly-lin1/lark-channel-plugin
/plugin install lark-channel@lark-channel-local
```

装完运行 `/reload-plugins`。

**3. 准备一个机器人**，三选一：

| 你的情况 | 做法 |
|---|---|
| lark-cli 里已经配过应用 | 直接进第 4 步 |
| 从没用过 lark-cli | 在终端运行 `lark-cli config init --new`，按提示在浏览器里建应用 |
| 要接入开发者后台里已有的应用 | 第 4 步选“添加机器人”，按它给的命令在终端填 App ID 和 App Secret |

一个应用只能给一个程序收事件。别选正在被其他服务使用的应用，否则消息会被分流。

**4. 配对**（在 Claude Code 里）

```
/lark-channel:setup
```

选机器人，按提示把 6 位配对码私聊发给它。检查项报 FAIL 时按提示到开发者后台处理，改完要发布版本。

**5. 开始监听**

```
/lark-channel:listen
```

只配对了一个机器人且它空闲时直接开始监听；否则先列出已配对的机器人让你选。也可以带名字跳过选择，例如 `/lark-channel:listen work`。现在给机器人发消息即可。

**配对不等于监听**：没有执行 `listen` 时，手机发的消息不会有任何回应。`/clear`、退出或切换会话后要重新执行。

默认只推送完成提醒。想在手机上看完整回答，在 `/config` 里把 `Return content` 设为 `full`。

## 详细说明

### 应用需要的配置

`config init --new` 之外的应用，请确认：

- 飞书应用：启用机器人能力；事件订阅方式为长连接，添加 `im.message.receive_v1`；开通 `im:message.p2p_msg:readonly`、`im:message:send_as_bot`；发布版本

插件不需要 `npm install`：MCP server 已打包在 `dist/plugin-server.js`。只想临时试用、不写用户配置：`claude --plugin-dir <仓库路径>`，它和安装版的数据目录不同，需要各自配对。

### 使用

| 命令 | 作用 |
|---|---|
| `/lark-channel:setup [名字]` | 检查环境；已配对的机器人只显示状态（配对、监听、返回内容），要求重配才继续。未配对时生成 6 位配对码；你在手机上把码发给该机器人，插件记下你的 open_id 并回一条验证消息 |
| `/lark-channel:listen [名字]` | 本会话开始接收该机器人收到的你的私聊。不带名字时列出已配对的机器人（空闲 / 本会话监听中 / 其他会话占用）让你选；只有一个且没被别的会话占用时直接监听。选中或点名被占用的机器人会接管。一个会话同时只绑定一个机器人，换一个即离开原来的 |
| `/lark-channel:stop` | 停止本会话的监听和回传。本会话没有在监听时什么都不改，别的会话不受影响 |

带名字的命令指向该机器人。不带名字时，`setup` 列出 lark-cli 里已有的机器人供选择，`listen` 列出已配对的机器人供选择；默认机器人没有名字，只能从列表里选（只配对了它时直接监听）。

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

## 其他

- 不装插件、直接运行独立 MCP server 的旧用法见 [docs/legacy-server.md](docs/legacy-server.md)。
