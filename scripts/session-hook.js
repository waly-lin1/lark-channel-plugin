import { handleHookEvent } from '../src/plugin/command-events.js';
import { readHookInput } from '../src/plugin/hook-input.js';

const BLOCK_EXPANSION_EXIT_CODE = 2;

try {
  handleHookEvent(await readHookInput(), process.env.CLAUDE_PLUGIN_DATA);
} catch (error) {
  process.stderr.write(`[lark-channel] ${error.message}\n`);
  process.exitCode = BLOCK_EXPANSION_EXIT_CODE;
}
