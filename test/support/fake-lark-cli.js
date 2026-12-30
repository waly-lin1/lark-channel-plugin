import { appendFileSync, chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SCRIPT = `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const record = (entry) => fs.appendFileSync(path.join(__dirname, 'calls.ndjson'), JSON.stringify(entry) + '\\n');
if (args[0] === 'event') {
  record({ args });
  process.stderr.write('[event] ready event_key=im.message.receive_v1\\n');
  setTimeout(() => process.stdout.write(JSON.stringify({
    message_id: 'om_fake1', chat_id: 'oc_fake', chat_type: 'p2p', sender_id: 'ou_fakeowner',
    sender_type: 'user', message_type: 'text', content: process.env.FAKE_LARK_TEXT || 'ping from fake',
  }) + '\\n'), Number(process.env.FAKE_LARK_DELAY_MS || 300));
  const answered = new Set();
  setInterval(() => {
    const word = process.env.FAKE_LARK_APPROVAL;
    if (!word) return;
    const calls = fs.readFileSync(path.join(__dirname, 'calls.ndjson'), 'utf8');
    for (const [code] of calls.matchAll(/P\\d{6}/g)) {
      if (answered.has(code)) continue;
      answered.add(code);
      process.stdout.write(JSON.stringify({
        message_id: 'om_' + code, chat_id: 'oc_fake', chat_type: 'p2p', sender_id: 'ou_fakeowner',
        sender_type: 'user', message_type: 'text', content: word + ' ' + code,
      }) + '\\n');
    }
  }, 200);
  process.stdin.on('end', () => process.exit(0));
  process.stdin.resume();
} else if (args[0] === 'profile') {
  record({ args });
  process.stdout.write(JSON.stringify([
    { name: 'main', appId: 'cli_fakemain', active: true, effective: true },
    { name: 'work', appId: 'cli_fakework', active: false },
  ]));
} else {
  let input = '';
  process.stdin.on('data', (chunk) => (input += chunk));
  process.stdin.on('end', () => {
    record({ args, input });
    process.stdout.write('{"ok": true, "data": {"message_id": "om_sent"}}');
  });
}
`;

export function installFakeLarkCli(dir) {
  writeFileSync(join(dir, 'fake-lark-cli.cjs'), SCRIPT);
  appendFileSync(join(dir, 'calls.ndjson'), '');
  if (process.platform === 'win32') {
    const bin = join(dir, 'lark-cli.cmd');
    writeFileSync(bin, `@"${process.execPath}" "%~dp0fake-lark-cli.cjs" %*\r\n`);
    return bin;
  }
  const bin = join(dir, 'lark-cli');
  writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/fake-lark-cli.cjs" "$@"\n`);
  chmodSync(bin, 0o755);
  return bin;
}
