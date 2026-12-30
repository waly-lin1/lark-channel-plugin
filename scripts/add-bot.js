import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import { addBot, assertAppId, assertBotName, BRANDS } from '../src/plugin/add-bot.js';
import { checkPrerequisites, formatCheck } from '../src/plugin/setup.js';

// Windows 上经 shell 调用 lark-cli 会触发 DEP0190，参数都已校验过，不让它干扰用户
process.noDeprecation = true;

const { values } = parseArgs({ options: { 'lark-cli': { type: 'string' } } });
const bin = values['lark-cli'] || 'lark-cli';

let hidden = false;
const output = new Writable({
  write(chunk, encoding, callback) {
    if (!hidden) process.stdout.write(chunk, encoding);
    callback();
  },
});

async function askUntilValid(prompts, question, parse) {
  for (;;) {
    try {
      return parse((await prompts.question(question)).trim());
    } catch (error) {
      console.log(error.message);
    }
  }
}

const checked = (assert) => (value) => {
  assert(value);
  return value;
};

function parseBrand(value) {
  const brand = BRANDS[Number(value) - 1];
  if (!brand) throw new Error('请输入 1 或 2');
  return brand;
}

async function askSecret(prompts) {
  const answer = prompts.question('App Secret（输入时不显示）: ');
  hidden = true;
  try {
    return (await answer).trim();
  } finally {
    hidden = false;
    process.stdout.write('\n');
  }
}

async function main() {
  if (!process.stdin.isTTY) throw new Error('请在自己的终端里直接运行这条命令');
  const prompts = createInterface({ input: process.stdin, output, terminal: true });
  try {
    const name = await askUntilValid(prompts, '机器人名字: ', checked(assertBotName));
    const brand = await askUntilValid(prompts, '版本 (1=Lark 国际版 2=飞书): ', parseBrand);
    const appId = await askUntilValid(prompts, 'App ID: ', checked(assertAppId));
    await addBot({ bin, name, brand, appId, secret: await askSecret(prompts) });
    console.log('已添加，正在检查权限和事件订阅…');
    const results = await checkPrerequisites({ bin, bot: name });
    results.forEach((result) => console.log(formatCheck(result)));
    if (results.every((result) => result.ok)) {
      console.log(`下一步：回到 Claude Code 运行 /lark-channel:setup ${name}`);
    } else {
      process.exitCode = 1;
      console.log(`如果是填错了，运行 lark-cli profile remove ${name} 后重新添加；如果是后台没配好，改完直接运行 /lark-channel:setup ${name}`);
    }
  } finally {
    prompts.close();
  }
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  process.exitCode = 1;
});
