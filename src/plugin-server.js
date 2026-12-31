import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { MESSAGE_TOOLS } from './message-tools.js';
import { botDir } from './plugin/bot.js';
import { choiceInstructions, listenInstructions } from './plugin/listen-instructions.js';
import { Listener } from './plugin/listener.js';
import { installShutdown } from './shutdown.js';

const INSTRUCTIONS =
  'lark-channel links a session to the owner\'s Lark chat only after the user runs /lark-channel:listen. ' +
  'Do not call notify, reply or start_listening unless the user asked for it or this session is listening.';

const START_TOOL = {
  name: 'start_listening',
  description: 'Bind inbound Lark messages to this session. Only valid right after the user runs /lark-channel:listen.',
  inputSchema: {
    type: 'object',
    properties: {
      session_id: { type: 'string', description: 'Current Claude Code session id' },
      bot: {
        type: 'string',
        description: 'Bot name typed after /lark-channel:listen. Omit when the user typed none; after the user chose from the returned list, the chosen value ("" is the default bot).',
      },
    },
    required: ['session_id'],
  },
};

const log = (line) => process.stderr.write(`[lark-channel] ${line}\n`);
const pluginRoot = process.env.CLAUDE_PLUGIN_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.CLAUDE_PLUGIN_DATA;

async function main() {
  if (!dataDir) throw new Error('CLAUDE_PLUGIN_DATA must be set');
  const listener = new Listener({ dataDir, env: process.env, log });
  const handlers = {
    reply: async ({ text }) => {
      await listener.reply(String(text ?? ''));
      return 'sent';
    },
    notify: async ({ text }) => {
      await listener.notify(String(text ?? ''));
      return 'sent';
    },
    start_listening: async ({ session_id: sessionId, bot: requestedBot }) => {
      const { choices, bot, settings } = await listener.listen(sessionId, requestedBot);
      if (choices) return choiceInstructions(choices);
      const { returnContent } = settings;
      return listenInstructions({ pluginRoot, dataDir: botDir(dataDir, bot), bot, sessionId, returnContent });
    },
  };

  const mcp = new Server({ name: 'lark', version: '0.2.0' }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [...MESSAGE_TOOLS, START_TOOL] }));
  mcp.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const handler = Object.hasOwn(handlers, params.name) ? handlers[params.name] : undefined;
    if (!handler) throw new Error(`unknown tool: ${params.name}`);
    try {
      return { content: [{ type: 'text', text: await handler(params.arguments ?? {}) }] };
    } catch (error) {
      log(`${params.name} failed: ${error.message}`);
      return { isError: true, content: [{ type: 'text', text: `failed: ${error.message}` }] };
    }
  });

  const transport = new StdioServerTransport();
  const shutdown = installShutdown({ stop: () => listener.stop(), log });
  transport.onclose = () => shutdown('transport closed');
  await mcp.connect(transport);
  process.on('exit', () => listener.stop());
}

process.on('unhandledRejection', (reason) => log(`unhandled rejection: ${reason?.message ?? reason}`));
process.on('uncaughtException', (error) => log(`uncaught exception: ${error.message}`));

main().catch((error) => {
  log(`fatal: ${error.message}`);
  process.exit(1);
});
