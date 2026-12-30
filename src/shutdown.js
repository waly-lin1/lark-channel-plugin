const PARENT_CHECK_INTERVAL_MS = 5000;
const FORCE_EXIT_TIMEOUT_MS = 3000;
const SHUTDOWN_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'];

export function parentIsAlive(ppid, kill = process.kill) {
  try {
    kill(ppid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export function installShutdown({
  proc = process,
  stop,
  log,
  parentCheckIntervalMs = PARENT_CHECK_INTERVAL_MS,
  forceExitTimeoutMs = FORCE_EXIT_TIMEOUT_MS,
}) {
  const originalPpid = proc.ppid;
  let shuttingDown = false;
  let parentTimer;

  const shutdown = (reason) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(parentTimer);
    log(`shutting down: ${reason}`);
    const forceTimer = setTimeout(() => proc.exit(0), forceExitTimeoutMs);
    forceTimer.unref?.();
    try {
      stop();
    } catch (error) {
      log(`stop failed: ${error.message}`);
    }
    proc.exit(0);
  };

  proc.stdin.on('end', () => shutdown('stdin end'));
  proc.stdin.on('close', () => shutdown('stdin close'));
  SHUTDOWN_SIGNALS.forEach((signal) => proc.on(signal, () => shutdown(signal)));
  proc.on('disconnect', () => shutdown('disconnect'));
  parentTimer = setInterval(() => {
    if (!parentIsAlive(originalPpid, proc.kill)) shutdown('parent process gone');
  }, parentCheckIntervalMs);
  parentTimer.unref?.();

  return shutdown;
}
