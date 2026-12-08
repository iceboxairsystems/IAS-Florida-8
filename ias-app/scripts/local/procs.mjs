/**
 * Processes for `npm run local`: starting the API, the worker and the two Vite
 * servers with their output captured line by line (to a log file and to the
 * launcher), stopping them as a group, port checks, waiting for an HTTP
 * endpoint, and opening the browser. Everything is spawned without a shell,
 * with absolute paths, so folders with spaces and Windows work the same.
 */
import { spawn } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';

/** An error with a plain-English message, its Spanish version and the exit code it deserves. */
export class LauncherError extends Error {
  constructor(en, { es = '', code = 1, details = '' } = {}) {
    super(en);
    this.name = 'LauncherError';
    this.es = es;
    this.exitCode = code;
    this.details = details;
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** True when nothing listens on 127.0.0.1:port. */
export function portFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () =>
      server.close(() => resolve(true)),
    );
  });
}

/** True when something answers on 127.0.0.1:port (used to recognise a server we left running). */
export function portAnswers(port, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    const finish = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** Ends a child and everything it started (its process group on POSIX, the process tree on Windows). */
export function killTree(pid, signal = 'SIGTERM') {
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(pid), '/t', '/f'], {
        stdio: 'ignore',
        windowsHide: true,
      }).unref();
    } catch {
      /* already gone */
    }
    return;
  }
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, signal);
      return;
    } catch {
      /* no such group: try the pid itself */
    }
  }
}

/**
 * Starts a program with its output captured: every line goes to `logFile` (with
 * a timestamp) and to `onLine(line, stream)`. Detached on POSIX so Ctrl+C in the
 * terminal reaches only the launcher, which stops the children in order.
 */
export function spawnLogged({ name, command, args, cwd, env, logFile, onLine }) {
  mkdirSync(path.dirname(logFile), { recursive: true });
  const log = createWriteStream(logFile, { flags: 'w' });
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
    shell: false,
  });
  const recent = [];
  const handle = (stream, source) => {
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    rl.on('line', (line) => {
      recent.push(line);
      if (recent.length > 40) recent.shift();
      log.write(`${new Date().toISOString()} ${line}\n`);
      try {
        onLine?.(line, source);
      } catch {
        /* a rendering problem must never stop the launcher */
      }
    });
  };
  handle(child.stdout, 'stdout');
  handle(child.stderr, 'stderr');
  const state = {
    name,
    child,
    pid: child.pid,
    logFile,
    exited: false,
    code: null,
    signal: null,
    recent,
    spawnError: null,
  };
  state.done = new Promise((resolve) => {
    child.once('error', (error) => {
      state.spawnError = error;
      state.exited = true;
      log.write(`${new Date().toISOString()} [launcher] could not start: ${error.message}\n`);
      resolve(state);
    });
    child.once('exit', (code, signal) => {
      state.exited = true;
      state.code = code;
      state.signal = signal;
      log.write(`${new Date().toISOString()} [launcher] exited code=${code} signal=${signal}\n`);
      log.end();
      resolve(state);
    });
  });
  return state;
}

/** Stops every child (SIGTERM, then SIGKILL after `graceMs`) and waits for them. */
export async function stopAll(children, graceMs = 8000) {
  for (const child of children) if (!child.exited) killTree(child.pid, 'SIGTERM');
  const deadline = Date.now() + graceMs;
  while (children.some((child) => !child.exited) && Date.now() < deadline) await sleep(100);
  for (const child of children) if (!child.exited) killTree(child.pid, 'SIGKILL');
  await Promise.race([Promise.all(children.map((child) => child.done)), sleep(3000)]);
}

/**
 * Waits until `url` answers with an accepted status (2xx by default). Gives up
 * early when `failed()` returns a message (a child exited).
 */
export async function waitForHttp(
  url,
  {
    timeoutMs = 120_000,
    accept = (status) => status >= 200 && status < 300,
    failed = () => null,
    fatal = () => null,
  } = {},
) {
  const started = Date.now();
  let last = '';
  const seen = new Map();
  while (Date.now() - started < timeoutMs) {
    const problem = failed();
    if (problem)
      throw new LauncherError(problem.en, {
        es: problem.es,
        code: problem.code ?? 1,
        details: problem.details,
      });
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const response = await fetch(url, { signal: controller.signal, redirect: 'manual' });
      clearTimeout(timer);
      if (accept(response.status)) return;
      last = `HTTP ${response.status}`;
      // A status that keeps coming back (e.g. 503: up, but no database) is reported instead of waited out.
      const times = (seen.get(response.status) ?? 0) + 1;
      seen.set(response.status, times);
      const stop = fatal(response.status, times);
      if (stop)
        throw new LauncherError(stop.en, {
          es: stop.es,
          code: stop.code ?? 1,
          details: stop.details,
        });
    } catch (error) {
      if (error instanceof LauncherError) throw error;
      last = error?.cause?.code ?? error?.message ?? String(error);
    }
    await sleep(300);
  }
  throw new LauncherError(`${url} did not answer in time (${last}).`, {
    es: `${url} no respondió a tiempo (${last}).`,
    code: 1,
  });
}

/** Opens URLs in the default browser; silent when no opener is available. */
export function openBrowser(urls) {
  const launch = (command, args) => {
    try {
      const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true });
      child.once('error', () => {});
      child.unref();
    } catch {
      /* no opener on this system */
    }
  };
  if (process.platform === 'darwin') launch('open', urls);
  else if (process.platform === 'win32')
    for (const url of urls) launch('rundll32', ['url.dll,FileProtocolHandler', url]);
  else for (const url of urls) launch('xdg-open', [url]);
}

/** Children of a previous run that is gone (crash, closed window) are stopped before starting new ones. */
export function reapPreviousRun(pidsFile) {
  if (!existsSync(pidsFile)) return 0;
  let stopped = 0;
  try {
    const pids = JSON.parse(readFileSync(pidsFile, 'utf8'));
    for (const pid of Array.isArray(pids) ? pids : []) {
      if (Number.isInteger(pid) && isAlive(pid)) {
        killTree(pid, 'SIGTERM');
        stopped += 1;
      }
    }
  } catch {
    /* unreadable: ignore */
  }
  rmSync(pidsFile, { force: true });
  return stopped;
}

export function savePids(pidsFile, children) {
  mkdirSync(path.dirname(pidsFile), { recursive: true });
  writeFileSync(pidsFile, JSON.stringify(children.map((child) => child.pid).filter(Boolean)));
}
