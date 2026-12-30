import { runLarkCli } from '../lark-cli-runner.js';

const PROFILE_LIST_TIMEOUT_MS = 30000;

const addProfileHint = (bot) =>
  `lark-cli 里没有名为 ${bot} 的 profile。运行 /lark-channel:setup 选“添加机器人”，`
  + '或在自己的终端运行插件目录下的 scripts/add-bot.js（App Secret 不要发到聊天里）';

export async function readProfiles(bin, run) {
  try {
    const profiles = JSON.parse(await run({ bin, args: ['profile', 'list'], timeoutMs: PROFILE_LIST_TIMEOUT_MS }));
    if (Array.isArray(profiles)) return profiles;
  } catch {}
  throw new Error('无法读取 lark-cli profile 列表，请在终端运行 lark-cli profile list 检查');
}

export async function assertBotProfile({ bin, bot, run = runLarkCli }) {
  const profiles = await readProfiles(bin, run);
  const profile = profiles.find((candidate) => candidate.name === bot);
  if (!profile) throw new Error(addProfileHint(bot));
  const defaultProfile = profiles.find((candidate) => candidate.effective ?? candidate.active);
  if (profile.appId && profile.appId === defaultProfile?.appId) {
    throw new Error(`机器人 ${bot} 和默认机器人是同一个飞书应用，请使用不带名字的命令，或换一个应用的 profile`);
  }
}
