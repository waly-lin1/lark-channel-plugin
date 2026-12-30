import { parseArgs } from 'node:util';
import { waitForMessages } from '../src/plugin/inbox-waiter.js';

const { values } = parseArgs({
  options: { data: { type: 'string' }, session: { type: 'string' }, reset: { type: 'boolean', default: false } },
});
if (!values.data || !values.session) {
  process.stderr.write('usage: lark-wait.js --data <dir> --session <id> [--reset]\n');
  process.exit(2);
}
const writeOut = (text) =>
  new Promise((resolve, reject) => process.stdout.write(text, (error) => (error ? reject(error) : resolve())));

await waitForMessages({ dataDir: values.data, sessionId: values.session, reset: values.reset, deliver: writeOut });
