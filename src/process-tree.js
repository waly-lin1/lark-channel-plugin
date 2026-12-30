import { spawnSync as nodeSpawnSync } from 'node:child_process';

export function killProcessTree(pid, { platform = process.platform, spawnSync = nodeSpawnSync, kill = process.kill } = {}) {
  if (!pid) return;
  if (platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    return;
  }
  try {
    kill(-pid, 'SIGKILL');
  } catch {
    try {
      kill(pid, 'SIGKILL');
    } catch {}
  }
}
