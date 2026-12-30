const DOMAINS = ['lark', 'feishu'];
const DEFAULT_DOMAIN = 'lark';
const TRANSPORTS = ['sdk', 'cli'];
const DEFAULT_TRANSPORT = 'sdk';
const CLI_IDENTITIES = ['user', 'bot'];
const DEFAULT_CLI_IDENTITY = 'user';
const DEFAULT_CLI_BIN = 'lark-cli';
const DEFAULT_POLL_INTERVAL_SECONDS = 5;
const MILLIS_PER_SECOND = 1000;
const INBOUND_OFF_VALUES = ['0', 'false'];

export function loadConfig(env) {
  const transport = pickOption(env.LARK_TRANSPORT, DEFAULT_TRANSPORT, TRANSPORTS, 'LARK_TRANSPORT');
  const allowedOpenIds = parseList(env.LARK_ALLOWED_OPEN_IDS);
  const config = { transport, allowedOpenIds, inboxFile: env.LARK_INBOX_FILE || undefined,
    inbound: !INBOUND_OFF_VALUES.includes((env.LARK_INBOUND || '').toLowerCase()) };
  return transport === 'sdk'
    ? { ...config, ...loadSdkSettings(env) }
    : { ...config, ...loadCliSettings(env, allowedOpenIds) };
}

function loadSdkSettings(env) {
  const appId = env.LARK_APP_ID;
  const appSecret = env.LARK_APP_SECRET;
  if (!appId || !appSecret) {
    throw new Error('LARK_APP_ID and LARK_APP_SECRET must be set');
  }
  const domain = pickOption(env.LARK_DOMAIN, DEFAULT_DOMAIN, DOMAINS, 'LARK_DOMAIN');
  return { appId, appSecret, domain };
}

function loadCliSettings(env, allowedOpenIds) {
  const identity = pickOption(env.LARK_CLI_IDENTITY, DEFAULT_CLI_IDENTITY, CLI_IDENTITIES, 'LARK_CLI_IDENTITY');
  if (identity === 'user' && allowedOpenIds.length === 0) {
    throw new Error('LARK_ALLOWED_OPEN_IDS must hold your own open_id when LARK_CLI_IDENTITY=user');
  }
  const pollSeconds = Number(env.LARK_POLL_INTERVAL_SECONDS || DEFAULT_POLL_INTERVAL_SECONDS);
  if (!(pollSeconds > 0)) {
    throw new Error('LARK_POLL_INTERVAL_SECONDS must be a positive number');
  }
  return {
    cliBin: env.LARK_CLI_BIN || DEFAULT_CLI_BIN,
    cliIdentity: identity,
    pollIntervalMs: pollSeconds * MILLIS_PER_SECOND,
  };
}

function pickOption(value, fallback, options, name) {
  const option = (value || fallback).toLowerCase();
  if (!options.includes(option)) {
    throw new Error(`${name} must be one of: ${options.join(', ')}`);
  }
  return option;
}

function parseList(value) {
  return (value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}
