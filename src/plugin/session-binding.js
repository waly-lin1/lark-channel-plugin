import { botDir, DEFAULT_BOT, listBots } from './bot.js';
import { dataFiles, readJson, removeFile, writeJson } from './data-files.js';

export const TICKET_LIFETIME_MS = 120000;
export const CHOICE_TICKET_LIFETIME_MS = 600000;
export const UNCHOSEN_BOT = null;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export function isValidSessionId(sessionId) {
  return SESSION_ID_PATTERN.test(String(sessionId ?? ''));
}

export function processIsAlive(pid, kill = process.kill) {
  try {
    kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export function issueTicket(dataDir, sessionId, now = Date.now(), bot = DEFAULT_BOT) {
  if (!isValidSessionId(sessionId)) return false;
  writeJson(dataFiles(dataDir).ticket(sessionId), { issuedAt: now, bot });
  return true;
}

const ticketLifetime = ({ bot }) => (bot === UNCHOSEN_BOT ? CHOICE_TICKET_LIFETIME_MS : TICKET_LIFETIME_MS);

export function readTicket(dataDir, sessionId, now = Date.now()) {
  if (!isValidSessionId(sessionId)) return undefined;
  const ticket = readJson(dataFiles(dataDir).ticket(sessionId));
  return ticket && now - ticket.issuedAt <= ticketLifetime(ticket) ? ticket : undefined;
}

export function markChoicesOffered(dataDir, sessionId) {
  const file = dataFiles(dataDir).ticket(sessionId);
  writeJson(file, { ...readJson(file), offered: true });
}

export function redeemTicket(dataDir, sessionId, now = Date.now(), bot = DEFAULT_BOT) {
  if (!isValidSessionId(sessionId)) return false;
  const ticket = readTicket(dataDir, sessionId, now);
  removeFile(dataFiles(dataDir).ticket(sessionId));
  return Boolean(ticket) && (ticket.bot === UNCHOSEN_BOT || ticket.bot === bot);
}

export function readBinding(dataDir) {
  return readJson(dataFiles(dataDir).binding);
}

export function claimBinding(dataDir, sessionId, serverPid = process.pid) {
  writeJson(dataFiles(dataDir).binding, { sessionId, serverPid });
}

export function releaseBinding(dataDir) {
  removeFile(dataFiles(dataDir).binding);
}

export function isSessionListening(dataDir, sessionId, kill) {
  const binding = readBinding(dataDir);
  return Boolean(binding) && binding.sessionId === sessionId && processIsAlive(binding.serverPid, kill);
}

export function releaseBindingOfSession(dataDir, sessionId) {
  if (readBinding(dataDir)?.sessionId === sessionId) releaseBinding(dataDir);
}

export function releaseBindingOfServer(dataDir, serverPid = process.pid) {
  if (readBinding(dataDir)?.serverPid === serverPid) releaseBinding(dataDir);
}

export function findSessionBot(dataDir, sessionId, isListening = isSessionListening) {
  return listBots(dataDir).find((bot) => isListening(botDir(dataDir, bot), sessionId));
}

export function releaseSessionBindings(dataDir, sessionId) {
  listBots(dataDir).forEach((bot) => releaseBindingOfSession(botDir(dataDir, bot), sessionId));
}

export function releaseServerBindings(dataDir, serverPid = process.pid) {
  listBots(dataDir).forEach((bot) => releaseBindingOfServer(botDir(dataDir, bot), serverPid));
}
