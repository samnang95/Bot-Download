import { spawn } from 'node:child_process';

const MAX_CAPTURE_BYTES = 64 * 1024; // keep only the tail of stdout/stderr
const active = new Set(); // running child processes, for shutdown

/**
 * Minimal environment for child processes.
 * Never pass process.env through: it contains BOT_TOKEN.
 */
export function childEnv(env = process.env) {
  const keep = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR', 'SSL_CERT_FILE', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY'];
  return Object.fromEntries(keep.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));
}

export class ProcessError extends Error {
  constructor(message, { code, stdout, stderr, timedOut = false, notFound = false, cause } = {}) {
    super(message, { cause });
    this.name = 'ProcessError';
    Object.assign(this, { code, stdout, stderr, timedOut, notFound });
  }
}

/**
 * Run a binary with an argument array (never a shell).
 * The child gets its own process group, so on timeout we kill it AND anything it
 * started (yt-dlp starts ffmpeg). Resolves { stdout, stderr } on exit code 0.
 */
export function runProcess(binary, args, { timeoutMs, cwd, env } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(binary, args, {
        cwd,
        env: { ...childEnv(), ...env }, // env: extra variables (never secrets)
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
        detached: true, // new process group -> killable as a whole
      });
    } catch (err) {
      return reject(new ProcessError(`failed to start ${binary}`, { cause: err }));
    }

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const cap = (buf, chunk) => (buf + chunk).slice(-MAX_CAPTURE_BYTES);
    child.stdout.on('data', (d) => (stdout = cap(stdout, d)));
    child.stderr.on('data', (d) => (stderr = cap(stderr, d)));
    active.add(child);

    const settle = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(hardStop);
      active.delete(child);
      fn();
    };

    let hardStop;
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          killGroup(child);
          // If grandchildren somehow keep the pipes open, don't wait for 'close' forever.
          hardStop = setTimeout(
            () => settle(() => reject(new ProcessError(`${binary} timed out`, { timedOut: true, stdout, stderr }))),
            2000,
          );
        }, timeoutMs)
      : null;

    child.on('error', (err) =>
      settle(() =>
        reject(
          new ProcessError(err.code === 'ENOENT' ? `${binary} not found` : `${binary} process error`, {
            cause: err,
            notFound: err.code === 'ENOENT',
          }),
        ),
      ),
    );

    child.on('close', (code) =>
      settle(() => {
        if (timedOut) return reject(new ProcessError(`${binary} timed out`, { timedOut: true, stdout, stderr }));
        if (code !== 0) return reject(new ProcessError(`${binary} exited with ${code}`, { code, stdout, stderr }));
        resolve({ stdout, stderr });
      }),
    );

    // After the main process exits, make sure no orphaned children keep running.
    child.on('exit', () => killGroup(child));
  });
}

function killGroup(child) {
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // Group already gone.
  }
}

/** Kill every running child process group (used on shutdown). */
export function killAllProcesses() {
  for (const child of active) killGroup(child);
}
