import { readHookInput } from '../src/plugin/hook-input.js';
import { reportStop } from '../src/plugin/stop-report.js';

try {
  await reportStop(await readHookInput(), { dataDir: process.env.CLAUDE_PLUGIN_DATA, env: process.env });
} catch (error) {
  process.stderr.write(`[lark-channel] stop report failed: ${error.message}\n`);
}
