import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach } from 'node:test';

export function useTempDir() {
  const context = {};
  beforeEach(() => (context.dir = mkdtempSync(join(tmpdir(), 'lark-plugin-'))));
  afterEach(() => rmSync(context.dir, { recursive: true, force: true }));
  return context;
}
