import { DEFAULT_BOT, parseBotName } from './bot.js';
import { issueTicket, releaseSessionBindings, UNCHOSEN_BOT } from './session-binding.js';

export const SETUP_COMMAND = 'lark-channel:setup';
export const LISTEN_COMMAND = 'lark-channel:listen';
export const STOP_COMMAND = 'lark-channel:stop';

export function handleHookEvent(event, dataDir) {
  if (event.hook_event_name === 'SessionEnd' || event.command_name === STOP_COMMAND) {
    releaseSessionBindings(dataDir, event.session_id);
  } else if (event.command_name === SETUP_COMMAND) {
    parseBotName(event.command_args);
  } else if (event.command_name === LISTEN_COMMAND) {
    const named = parseBotName(event.command_args);
    issueTicket(dataDir, event.session_id, Date.now(), named === DEFAULT_BOT ? UNCHOSEN_BOT : named);
  }
}
