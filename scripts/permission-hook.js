import { readHookInput } from '../src/plugin/hook-input.js';
import { decidePermission } from '../src/plugin/permission-request.js';

try {
  const output = await decidePermission(await readHookInput(), { dataDir: process.env.CLAUDE_PLUGIN_DATA, env: process.env });
  if (output) process.stdout.write(JSON.stringify(output));
} catch (error) {
  process.stderr.write(`[lark-channel] phone approval failed: ${error.message}\n`);
}
