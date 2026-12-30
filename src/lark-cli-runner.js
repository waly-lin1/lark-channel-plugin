import { spawn as nodeSpawn } from 'node:child_process';
import { killProcessTree } from './process-tree.js';

const OPEN_PLATFORM_ID_PATTERN = /^o[cu]_[A-Za-z0-9]+$/;
const USES_SHELL_SHIM = process.platform === 'win32';

export function assertOpenPlatformId(id) {
  if (!OPEN_PLATFORM_ID_PATTERN.test(id)) {
    throw new Error(`invalid chat or user id: ${id}`);
  }
}

export const profileArgs = (profile) => (profile ? ['--profile', profile] : []);

export function quoteForShell(bin, usesShell = USES_SHELL_SHIM) {
  return usesShell && /\s/.test(bin) && !bin.startsWith('"') ? `"${bin}"` : bin;
}

export function spawnLarkCli(bin, args, spawn = nodeSpawn) {
  return spawn(quoteForShell(bin), args, { shell: USES_SHELL_SHIM, detached: !USES_SHELL_SHIM, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
}

export function runLarkCli({ bin, args, stdinText, timeoutMs, spawn = nodeSpawn, killTree = killProcessTree }) {
  return new Promise((resolve, reject) => {
    const child = spawnLarkCli(bin, args, spawn);
    let stdout = '';
    let stderr = '';
    const timer = timeoutMs && setTimeout(() => {
      killTree(child.pid);
      reject(Object.assign(new Error(`lark-cli timed out after ${timeoutMs}ms`), { timedOut: true }));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(Object.assign(new Error(`lark-cli exited with code ${code}: ${stderr.trim().slice(0, 500)}`), { stderr }));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(stdinText ?? '');
  });
}
