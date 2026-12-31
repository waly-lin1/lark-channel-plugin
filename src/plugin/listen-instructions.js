import { RETURN_FULL } from './settings.js';

const forward = (path) => path.replaceAll('\\', '/');

export function waitCommand({ pluginRoot, dataDir, sessionId, reset }) {
  const command = `node "${forward(pluginRoot)}/scripts/lark-wait.js" --data "${forward(dataDir)}" --session ${sessionId}`;
  return reset ? `${command} --reset` : command;
}

const LISTENER_LABELS = { this: '本会话监听中', other: '其他会话占用', none: '空闲' };

export function choiceInstructions(choices) {
  return [
    'Nothing is being listened to yet: the user has to choose a bot. Ask in Chinese and never choose for them.',
    'With at most 4 bots use AskUserQuestion (with a single bot, add a second option "不监听"). With more, show the numbered list, ask for a number and start that answer with [rearm].',
    ...choices.map(({ bot, listener }, index) =>
      `${index + 1}. ${bot || '默认机器人'} · ${LISTENER_LABELS[listener]} (bot: "${bot}")`),
    'Choosing a bot held by another session takes it over; say so in that option.',
    'Then call start_listening again with the same session_id and bot set to the quoted value of the chosen line, including "" for the default bot.',
  ].join('\n');
}

export function listenInstructions({ pluginRoot, dataDir, bot, sessionId, returnContent }) {
  const answering = returnContent === RETURN_FULL
    ? 'Do not call reply: a Stop hook sends your final answer to Lark automatically.'
    : 'Lark only receives a fixed completion notice from the Stop hook, so send your answer to each inbound message with the reply tool, then start your final answer with [rearm] to avoid a second notice.';
  return [
    bot ? `Listening is bound to this session on bot ${bot}.` : 'Listening is bound to this session.',
    'Now run this in the background (run_in_background: true):',
    waitCommand({ pluginRoot, dataDir, sessionId, reset: true }),
    'It exits when messages arrive, printing one JSON line per message. Handle them, then run this in the background again:',
    waitCommand({ pluginRoot, dataDir, sessionId, reset: false }),
    'If it exits with no output, listening was stopped or replaced: do not run it again.',
    answering,
    'When you have nothing to report, start your answer with [rearm] so nothing is sent.',
  ].join('\n');
}
