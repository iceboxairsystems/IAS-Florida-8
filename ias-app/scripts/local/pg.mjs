/**
 * The embedded PostgreSQL 17 of `npm run local`: the binaries that `npm install`
 * puts in node_modules (package embedded-postgres → @embedded-postgres/<platform>),
 * driven with their own `initdb` and `pg_ctl`, so nothing has to be installed
 * on the computer. Data lives in .local/pg-embedded and survives between runs.
 *
 * pg_ctl starts the server detached from this process and waits until it
 * accepts connections; `pg_ctl stop -m fast` shuts it down cleanly. A server
 * left running by a crashed launcher is found through its data directory and
 * reused (or stopped), so a second run always works.
 */
import { execFile, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  chownSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LauncherError } from './procs.mjs';

/** npm package with the PostgreSQL binaries for this computer. */
export function binariesPackage() {
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  return `@embedded-postgres/${platform}-${process.arch}`;
}

async function locateBinaries() {
  const name = binariesPackage();
  let mod;
  try {
    mod = await import(name);
  } catch {
    throw new LauncherError(
      `The PostgreSQL binaries for this computer (${name}) are not installed. Run: npm install`,
      {
        es: `Faltan los binarios de PostgreSQL para esta computadora (${name}). Ejecuta: npm install`,
        code: 2,
      },
    );
  }
  const root = path.resolve(path.dirname(mod.postgres), '..', '..');
  for (const bin of [mod.pg_ctl, mod.initdb, mod.postgres]) {
    if (!existsSync(bin)) {
      throw new LauncherError(`PostgreSQL binary missing: ${bin}. Run: npm install`, {
        es: 'Falta un binario de PostgreSQL. Ejecuta: npm install',
        code: 2,
      });
    }
  }
  // Shared libraries ship without their symlinks (npm cannot pack them); the package's own script recreates them.
  const symlinkFile = path.join(root, 'native', 'pg-symlinks.json');
  const hydrate = path.join(root, 'scripts', 'hydrate-symlinks.js');
  if (process.platform !== 'win32' && existsSync(symlinkFile) && existsSync(hydrate)) {
    try {
      const script = await import(pathToFileURL(hydrate).href);
      if (typeof script.hydrateSymlinks === 'function') await script.hydrateSymlinks();
    } catch {
      /* best effort: the binaries report a missing library themselves */
    }
  }
  return { pg_ctl: mod.pg_ctl, initdb: mod.initdb, postgres: mod.postgres };
}

/** PostgreSQL refuses to run as root; as root (Linux containers) we run it as the system's `postgres` user. */
function serviceAccount() {
  if (
    process.platform === 'win32' ||
    typeof process.getuid !== 'function' ||
    process.getuid() !== 0
  )
    return null;
  try {
    const uid = Number(execFileSync('id', ['-u', 'postgres'], { encoding: 'utf8' }).trim());
    const gid = Number(execFileSync('id', ['-g', 'postgres'], { encoding: 'utf8' }).trim());
    if (!Number.isInteger(uid) || !Number.isInteger(gid)) throw new Error('no postgres user');
    return { uid, gid };
  } catch {
    throw new LauncherError(
      'You are running as root and PostgreSQL refuses to run as root. Run `npm run local` as a normal user.',
      {
        es: 'Estás ejecutando como root y PostgreSQL no permite eso. Ejecuta `npm run local` como un usuario normal.',
        code: 2,
      },
    );
  }
}

function run(bin, args, { account, env } = {}) {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      {
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, ...env },
        ...(account ?? {}),
      },
      (error, stdout, stderr) =>
        resolve({
          code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout: String(stdout),
          stderr: String(stderr),
          error,
        }),
    );
  });
}

export function tailOf(file, lines = 20) {
  try {
    return readFileSync(file, 'utf8').trimEnd().split(/\r?\n/).slice(-lines).join('\n');
  } catch {
    return '';
  }
}

/**
 * @param {{ dataDir: string, port: number, passwordFile: string, database: string }} options
 */
export function embeddedPostgres(options) {
  const { dataDir, port, passwordFile, database } = options;
  const logFile = path.join(dataDir, 'server.log');
  let bins = null;
  let account = null;

  const prepare = async () => {
    if (bins) return;
    bins = await locateBinaries();
    account = serviceAccount();
  };

  const own = (target) => {
    if (account) {
      try {
        chownSync(target, account.uid, account.gid);
      } catch {
        /* best effort */
      }
    }
  };

  const readPassword = () =>
    existsSync(passwordFile) ? readFileSync(passwordFile, 'utf8').trim() : null;

  const createPassword = () => {
    const password = randomBytes(18).toString('base64url');
    mkdirSync(path.dirname(passwordFile), { recursive: true });
    writeFileSync(passwordFile, `${password}\n`, { mode: 0o600 });
    try {
      chmodSync(passwordFile, 0o600);
    } catch {
      /* Windows */
    }
    return password;
  };

  /** 0 running, 3 stopped, 4 no cluster here. */
  const status = async () => {
    await prepare();
    if (!existsSync(path.join(dataDir, 'PG_VERSION'))) return 4;
    const result = await run(bins.pg_ctl, ['-D', dataDir, 'status'], { account });
    return result.code;
  };

  /** Port of the server running from this data directory (line 4 of postmaster.pid), or null. */
  const runningPort = () => {
    try {
      const lines = readFileSync(path.join(dataDir, 'postmaster.pid'), 'utf8').split(/\r?\n/);
      const value = Number(lines[3]);
      return Number.isInteger(value) ? value : null;
    } catch {
      return null;
    }
  };

  const wipe = () => {
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(passwordFile, { force: true });
  };

  const init = async () => {
    await prepare();
    mkdirSync(path.dirname(dataDir), { recursive: true });
    own(path.dirname(dataDir));
    const password = createPassword();
    // initdb reads the password from a file: it never appears on a command line.
    const pwfile = `${dataDir}.pw`;
    writeFileSync(pwfile, `${password}\n`, { mode: 0o600 });
    own(pwfile);
    try {
      const result = await run(
        bins.initdb,
        [
          '-D',
          dataDir,
          '-U',
          'postgres',
          `--pwfile=${pwfile}`,
          '--auth=scram-sha-256',
          '--encoding=UTF8',
          // The builtin C.UTF-8 locale (PostgreSQL 17) behaves the same on macOS, Windows and Linux.
          '--locale=C',
          '--locale-provider=builtin',
          '--builtin-locale=C.UTF-8',
        ],
        { account },
      );
      if (result.code !== 0) {
        wipe();
        throw new LauncherError('Could not create the local database (initdb failed).', {
          es: 'No se pudo crear la base de datos local (falló initdb).',
          code: 4,
          details: `${result.stdout}\n${result.stderr}`.trim(),
        });
      }
    } finally {
      rmSync(pwfile, { force: true });
    }
  };

  const start = async () => {
    await prepare();
    const serverOptions = [
      `-p ${port}`,
      '-c listen_addresses=127.0.0.1',
      process.platform === 'win32' ? '' : '-k /tmp',
    ]
      .filter(Boolean)
      .join(' ');
    const result = await run(
      bins.pg_ctl,
      ['-D', dataDir, '-l', logFile, '-w', '-t', '90', '-o', serverOptions, 'start'],
      { account },
    );
    if (result.code !== 0) {
      throw new LauncherError(`The local database did not start (port ${port}).`, {
        es: `La base de datos local no arrancó (puerto ${port}).`,
        code: 4,
        details: `${result.stderr.trim()}\n${tailOf(logFile, 15)}`.trim(),
      });
    }
  };

  const stop = async ({ immediate = false } = {}) => {
    await prepare();
    if ((await status()) !== 0) return;
    await run(
      bins.pg_ctl,
      ['-D', dataDir, '-m', immediate ? 'immediate' : 'fast', '-w', '-t', '60', 'stop'],
      { account },
    );
  };

  const url = (db = database) => {
    const password = readPassword();
    if (!password)
      throw new LauncherError('The local database password file is missing.', {
        es: 'Falta el archivo con la contraseña de la base local.',
        code: 4,
      });
    return `postgres://postgres:${encodeURIComponent(password)}@127.0.0.1:${port}/${db}`;
  };

  return {
    dataDir,
    logFile,
    port,
    prepare,
    status,
    runningPort,
    init,
    start,
    stop,
    wipe,
    url,
    adminUrl: () => url('postgres'),
    initialized: () => existsSync(path.join(dataDir, 'PG_VERSION')),
    hasPassword: () => readPassword() !== null,
    binDir: async () => {
      await prepare();
      return path.dirname(bins.postgres);
    },
  };
}
