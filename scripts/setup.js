import { parseArgs } from 'node:util';
import { parseBotName } from '../src/plugin/bot.js';
import { describeChoices, listBotChoices } from '../src/plugin/bot-choices.js';
import { optionValue } from '../src/plugin/settings.js';
import { checkPrerequisites, describeStatus, formatCheck, pair, pairingCode, readStatus } from '../src/plugin/setup.js';

// Windows 上经 shell 调用 lark-cli 会触发 DEP0190，参数都已校验过，不让它干扰用户
process.noDeprecation = true;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(['data', 'lark-cli', 'code', 'bot', 'session', 'return-content']
    .map((name) => [name, { type: 'string' }])),
});
const savedBin = optionValue(values['lark-cli']);
const bin = savedBin || 'lark-cli';

const actions = {
  async check() {
    const results = await checkPrerequisites({ bin, bot: parseBotName(values.bot) });
    results.forEach((result) => console.log(formatCheck(result)));
    if (results.some((result) => !result.ok)) process.exitCode = 1;
  },
  async bots() {
    if (!values.data) throw new Error('bots needs --data');
    const choices = await listBotChoices({ dataDir: values.data, sessionId: values.session, bin });
    describeChoices(choices).forEach((line) => console.log(line));
  },
  async status() {
    if (!values.data) throw new Error('status needs --data');
    const bot = parseBotName(values.bot);
    const status = readStatus({ dataDir: values.data, bot, sessionId: values.session });
    describeStatus(status, { bot, returnContent: optionValue(values['return-content']) }).forEach((line) => console.log(line));
  },
  async code() {
    console.log(pairingCode());
  },
  async pair() {
    if (!values.data || !/^\d{6}$/.test(values.code ?? '')) throw new Error('pair needs --data and a 6 digit --code');
    await pair({ dataDir: values.data, bot: parseBotName(values.bot), bin, savedBin, code: values.code });
    console.log('OK 配对成功，验证消息已发送');
  },
};

try {
  const action = actions[positionals[0]];
  if (!action) throw new Error('usage: setup.js bots|check|status|code|pair');
  await action();
} catch (error) {
  console.error(`FAIL ${error.message.replace(/(ou_|oc_|om_|cli_)[A-Za-z0-9]+/g, '$1***')}`);
  process.exitCode = 1;
}
