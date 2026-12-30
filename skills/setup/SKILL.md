---
name: setup
description: Check prerequisites, show status and pair the plugin with your Lark account
disable-model-invocation: true
argument-hint: "[bot-name]"
allowed-tools: AskUserQuestion Bash(node -v) Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.js" *)
---

Guide the user in Chinese, one step at a time. Never print app secrets, tokens or full ids, and never send a Lark message yourself.

Bot name: `$ARGUMENTS`. A bot is one Lark app and, when named, one lark-cli profile of the same name. A name may only hold lowercase letters, digits, `_` and `-`; if it holds anything else, say so and stop without running any command. Never create, change or remove lark-cli profiles yourself.

If the bot name is empty, let the user choose before step 1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.js" bots --data "${CLAUDE_PLUGIN_DATA}" --session "${CLAUDE_SESSION_ID}" --lark-cli "${user_config.lark_cli_path}"`. With at most 4 entries offer them with AskUserQuestion; with more, show the numbered list and ask for a number. Remind the user not to pick an app that another program or service already receives events from, because messages would be split between them. If the command fails, continue with the default bot. In the steps below, use the chosen bot name wherever the commands show the bot name; the default bot is the empty name.

If the user chooses to add a bot, ask whether the Lark app already exists:
- existing app (recommended): the user runs `node "${CLAUDE_PLUGIN_ROOT}/scripts/add-bot.js"` in their own terminal. It asks for name, brand, App ID and App Secret.
- new app: the user runs `lark-cli config init --new --name <name>` in their own terminal. This path is not verified: ask them to check with `lark-cli profile list` that the current profile did not change.
Then continue with the new name.

1. Run `node -v`. Node 18 or later is required.
2. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.js" check --bot "$ARGUMENTS" --lark-cli "${user_config.lark_cli_path}"` and explain every failed item:
   - profile missing: the user runs `node "${CLAUDE_PLUGIN_ROOT}/scripts/add-bot.js"` in their own terminal and enters the same name
   - lark-cli missing: `npm install -g @larksuite/cli`
   - not configured: the user runs `lark-cli config init --new` in their own terminal
   - event or scope precondition not ok: in the developer console enable the bot capability, use long connection subscription, add event `im.message.receive_v1`, grant `im:message.p2p_msg:readonly` and `im:message:send_as_bot`, then publish a new version
3. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.js" status --bot "$ARGUMENTS" --data "${CLAUDE_PLUGIN_DATA}" --session "${CLAUDE_SESSION_ID}" --return-content "${user_config.return_content}"` and show its output. If the bot is already paired, stop here and add that the user can ask to pair again. Continue only when it is not paired or the user asks to pair again.
4. Pairing needs the only consumer of this app's events. Ask the user to close any other session or tool that is consuming them, and wait for their confirmation.
5. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.js" code` and show the user the 6 digit code.
6. Tell the user: send exactly that code to the bot in a private Lark chat within 3 minutes. Then run in the background:
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.js" pair --bot "$ARGUMENTS" --data "${CLAUDE_PLUGIN_DATA}" --lark-cli "${user_config.lark_cli_path}" --code <code>`
7. On success the bot answers in Lark and the account is saved. Tell the user that one step is left: nothing is received until they run `/lark-channel:listen $ARGUMENTS`. Also tell them that only a fixed notice is sent back unless `Return content` is `full` in `/config`.
