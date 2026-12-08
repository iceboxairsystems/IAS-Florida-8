/**
 * `npm run local`: the whole platform on one computer, with one command.
 *
 *   Demo mode (default)   embedded PostgreSQL 17 (.local/pg-embedded) + migrations
 *                         + demo data, the API, the background worker and both apps.
 *                         No accounts, no internet after `npm install`.
 *   Supabase mode         `--supabase`: the API talks to the production database
 *                         in Supabase (credentials asked once, kept in
 *                         apps/api/.env.supabase). Never seeds, never resets.
 *
 * Flags: --reset (demo: wipe and reload the demo data), --no-open (don't open the
 * browser), --api-port, --team-port, --client-port, --db-port, --supabase, --help.
 * Exit codes: 0 stopped cleanly, 1 something failed, 2 computer/installation,
 * 3 a port or another copy is in the way, 4 database.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import {
  SUPABASE_PROJECT_REF,
  SUPABASE_URL,
  composeApiEnv,
  ensureApiEnv,
  isKey32,
  readEnvFile,
  supabaseDatabaseUrl,
  supabaseEnvProblems,
  writeSupabaseEnv,
} from './env.mjs';
import { embeddedPostgres } from './pg.mjs';
import { LauncherError, isAlive, openBrowser, portAnswers, portFree, reapPreviousRun, savePids, sleep, spawnLogged, stopAll, waitForHttp } from './procs.mjs';
import { G, ask, askHidden, box, c, confirm, done, fail, formatPhone, interactive, out, say, step, warn } from './ui.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PATHS = {
  root: ROOT,
  api: path.join(ROOT, 'apps', 'api'),
  team: path.join(ROOT, 'apps', 'team'),
  client: path.join(ROOT, 'apps', 'client'),
  apiEnv: path.join(ROOT, 'apps', 'api', '.env'),
  supabaseEnv: path.join(ROOT, 'apps', 'api', '.env.supabase'),
  local: path.join(ROOT, '.local', 'local-launcher'),
  pgData: path.join(ROOT, '.local', 'pg-embedded'),
  tsx: path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
  vite: path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'),
  embeddedPostgres: path.join(ROOT, 'node_modules', 'embedded-postgres'),
};
PATHS.pidsFile = path.join(PATHS.local, 'pids.json');
PATHS.lockFile = path.join(PATHS.local, 'lock.json');
PATHS.pgPassword = path.join(PATHS.local, 'pg-password');

const DEFAULT_PORTS = { api: 4000, team: 5174, client: 5173, db: 54331 };
const DATABASE = 'ias';

const USAGE = `Usage: npm run local [-- options]

  (no options)        demo mode: everything on this computer, with demo data
  --supabase          connect the apps to the real database in Supabase (production data)
  --reset             demo mode only: wipe the local demo data and load it again
  --no-open           do not open the browser
  --api-port <n>      API port (default ${DEFAULT_PORTS.api})
  --team-port <n>     IAS Team app port (default ${DEFAULT_PORTS.team})
  --client-port <n>   IAS Florida customer app port (default ${DEFAULT_PORTS.client})
  --db-port <n>       embedded PostgreSQL port (default ${DEFAULT_PORTS.db})
  -h, --help          this help

Uso: npm run local [-- opciones]. Sin opciones arranca la versión de prueba con datos de ejemplo.
Guía completa: docs/LOCAL.md`;

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

function parsePort(value, flag) {
  if (value === undefined) return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new LauncherError(`${flag} must be a number between 1024 and 65535 (got "${value}").`, { es: `${flag} debe ser un número entre 1024 y 65535.`, code: 2 });
  }
  return port;
}

export function parseOptions(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        reset: { type: 'boolean', default: false },
        'no-open': { type: 'boolean', default: false },
        supabase: { type: 'boolean', default: false },
        'api-port': { type: 'string' },
        'team-port': { type: 'string' },
        'client-port': { type: 'string' },
        'db-port': { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    throw new LauncherError(`${error.message}\n\n${USAGE}`, { es: 'Opción no reconocida.', code: 2 });
  }
  return {
    help: values.help,
    reset: values.reset,
    open: !values['no-open'],
    mode: values.supabase ? 'supabase' : 'demo',
    ports: {
      api: parsePort(values['api-port'], '--api-port') ?? DEFAULT_PORTS.api,
      team: parsePort(values['team-port'], '--team-port') ?? DEFAULT_PORTS.team,
      client: parsePort(values['client-port'], '--client-port') ?? DEFAULT_PORTS.client,
      db: parsePort(values['db-port'], '--db-port') ?? DEFAULT_PORTS.db,
    },
  };
}

// ---------------------------------------------------------------------------
// Checks: installation, another copy, ports
// ---------------------------------------------------------------------------

function npmCli() {
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.resolve(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  return candidates.find((file) => file && existsSync(file)) ?? null;
}

async function ensureInstalled(mode) {
  const missing = [];
  if (!existsSync(PATHS.tsx) || !existsSync(PATHS.vite)) missing.push('node_modules');
  if (mode === 'demo' && !existsSync(PATHS.embeddedPostgres)) missing.push('embedded-postgres');
  if (!missing.length) return;
  warn('The project\'s packages are not installed yet (node_modules is missing or incomplete).', 'Los paquetes del proyecto aún no están instalados.');
  const cli = npmCli();
  if (!interactive() || !cli) {
    throw new LauncherError('Run `npm install` in this folder first, then `npm run local` again.', { es: 'Ejecuta primero `npm install` en esta carpeta y luego `npm run local`.', code: 2 });
  }
  if (!(await confirm('Install them now? It takes a few minutes and needs internet. / ¿Instalarlos ahora?', { defaultYes: true }))) {
    throw new LauncherError('Run `npm install` in this folder first, then `npm run local` again.', { es: 'Ejecuta primero `npm install` en esta carpeta y luego `npm run local`.', code: 2 });
  }
  step('Running npm install…', 'Ejecutando npm install…');
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, 'install', '--no-fund', '--no-audit'], { cwd: PATHS.root, stdio: 'inherit', windowsHide: true });
    child.once('error', () => resolve(1));
    child.once('exit', (exitCode) => resolve(exitCode ?? 1));
  });
  if (code !== 0) throw new LauncherError('npm install failed. Check the messages above (internet connection?) and try again.', { es: 'npm install falló. Revisa los mensajes de arriba (¿hay internet?) e inténtalo de nuevo.', code: 2 });
  done('Packages installed.', 'Paquetes instalados.');
}

function takeLock() {
  mkdirSync(PATHS.local, { recursive: true });
  if (existsSync(PATHS.lockFile)) {
    try {
      const lock = JSON.parse(readFileSync(PATHS.lockFile, 'utf8'));
      if (lock.pid && lock.pid !== process.pid && isAlive(lock.pid)) {
        throw new LauncherError('IAS Florida is already running in another Terminal window. Use that window, or press Ctrl+C there first.', {
          es: 'IAS Florida ya está corriendo en otra ventana de Terminal. Usa esa ventana, o pulsa Ctrl+C allí primero.',
          code: 3,
        });
      }
    } catch (error) {
      if (error instanceof LauncherError) throw error;
      /* unreadable lock: take over */
    }
  }
  writeFileSync(PATHS.lockFile, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
}

function releaseLock() {
  try {
    const lock = JSON.parse(readFileSync(PATHS.lockFile, 'utf8'));
    if (lock.pid === process.pid) rmSync(PATHS.lockFile, { force: true });
  } catch {
    /* nothing to release */
  }
}

async function checkPorts(ports, { skipDb }) {
  const wanted = [
    { port: ports.api, what: 'the API', flag: '--api-port', hint: 'another copy of this program or `npm run dev:api`' },
    { port: ports.team, what: 'the IAS Team app', flag: '--team-port', hint: 'another copy of this program or `npm run dev:team`' },
    { port: ports.client, what: 'the IAS Florida app', flag: '--client-port', hint: 'another copy of this program or `npm run dev:client`' },
    ...(skipDb ? [] : [{ port: ports.db, what: 'the local database', flag: '--db-port', hint: 'another PostgreSQL' }]),
  ];
  for (const item of wanted) {
    if (await portFree(item.port)) continue;
    throw new LauncherError(
      `Port ${item.port} (${item.what}) is already in use, probably by ${item.hint}. Close it, or run: npm run local -- ${item.flag} ${item.port + 100}`,
      {
        es: `El puerto ${item.port} ya está ocupado (probablemente otra copia de este programa). Ciérrala, o ejecuta: npm run local -- ${item.flag} ${item.port + 100}`,
        code: 3,
      },
    );
  }
}

// ---------------------------------------------------------------------------
// Database step (tsx helper)
// ---------------------------------------------------------------------------

/** Friendly rendering of the helper's progress lines (the seed's own wording stays in the log file). */
function renderSetupLine(text) {
  if (text.startsWith('Price book: Housecall Pro exports not found')) {
    step('Price list: starter list (the full Housecall Pro list is not on this computer; that is fine).', 'Lista de precios: lista inicial (la lista completa de Housecall Pro no está en esta computadora; es normal).');
    return;
  }
  const known = {
    'Business settings: defaults saved': ['Business settings: defaults saved.', 'Configuración del negocio: valores iniciales.'],
    'Business settings: already set (kept)': ['Business settings: kept.', 'Configuración del negocio: se mantiene.'],
    'Price book: business plans seeded': ['Price list: plans and services ready.', 'Lista de precios: planes y servicios listos.'],
    'Demo data: created': ['Demo data: created (customers, jobs, estimates, invoices, memberships).', 'Datos de ejemplo: creados (clientes, trabajos, presupuestos, facturas, membresías).'],
    'Demo data: already present (kept)': ['Demo data: already there.', 'Datos de ejemplo: ya estaban.'],
    'Database: created': ['Database: created.', 'Base de datos: creada.'],
    'Database: found': ['Database: found.', 'Base de datos: encontrada.'],
    'Database: previous data removed': ['Database: previous data removed (--reset).', 'Base de datos: datos anteriores borrados (--reset).'],
    'Migrations: up to date': ['Database structure: up to date.', 'Estructura de la base de datos: al día.'],
  };
  if (known[text]) {
    step(known[text][0], known[text][1]);
    return;
  }
  if (text.startsWith('Migrations: ')) {
    step(`Database structure: ${text.slice('Migrations: '.length)}.`, 'Estructura de la base de datos: actualizada.');
    return;
  }
  if (text.startsWith('  !')) {
    out(c.dim(`    ${text.trim()}`));
    return;
  }
  step(text);
}

async function runDbSetup(args, env, { label }) {
  mkdirSync(PATHS.local, { recursive: true });
  const logFile = path.join(PATHS.local, `${label}.log`);
  let result = null;
  const stderr = [];
  const child = spawnLogged({
    name: label,
    command: process.execPath,
    args: [PATHS.tsx, path.join(PATHS.root, 'scripts', 'local', 'db-setup.ts'), ...args],
    cwd: PATHS.root,
    env,
    logFile,
    onLine: (line, source) => {
      if (source === 'stderr') {
        if (!line.startsWith('[db] DATABASE_URL uses sslmode=')) stderr.push(line);
        return;
      }
      let payload;
      try {
        payload = JSON.parse(line);
      } catch {
        return;
      }
      if (payload.type === 'log') renderSetupLine(String(payload.text));
      else if (payload.type === 'result') result = payload;
    },
  });
  await child.done;
  if (child.spawnError) throw new LauncherError(`Could not start Node (${child.spawnError.message}).`, { code: 2 });
  if (!result) {
    throw new LauncherError('The database step failed.', {
      es: 'El paso de la base de datos falló.',
      code: 4,
      details: `${stderr.slice(-15).join('\n')}\n(full log: ${path.relative(PATHS.root, logFile)})`.trim(),
    });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Supabase mode: credentials and checks
// ---------------------------------------------------------------------------

async function ensureSupabaseEnv() {
  let env = readEnvFile(PATHS.supabaseEnv);
  const problems = supabaseEnvProblems(env);
  if (!problems.length) return env;
  if (existsSync(PATHS.supabaseEnv)) {
    warn(`apps/api/.env.supabase is incomplete (${problems.join(', ')}). Let's fill it in again.`, 'El archivo apps/api/.env.supabase está incompleto. Vamos a llenarlo de nuevo.');
  }
  if (!interactive()) {
    throw new LauncherError(
      'Supabase mode needs the production credentials. Run this in a Terminal window to enter them, or create apps/api/.env.supabase by hand (see docs/LOCAL.md).',
      { es: 'El modo Supabase necesita las credenciales de producción. Ejecútalo en una ventana de Terminal para escribirlas.', code: 2 },
    );
  }
  out('');
  say(`Connecting to the real database in Supabase (project ${SUPABASE_PROJECT_REF}).`, `Conexión a la base de datos real en Supabase (proyecto ${SUPABASE_PROJECT_REF}).`);
  say('Two secrets from the Supabase dashboard are needed once. They are saved in apps/api/.env.supabase (private) and never shown on screen.', 'Hacen falta dos secretos del panel de Supabase, una sola vez. Se guardan en apps/api/.env.supabase (privado) y nunca se muestran.');
  say(`Dashboard: https://supabase.com/dashboard/project/${SUPABASE_PROJECT_REF}/settings/database`);
  out('');

  let password = '';
  for (let attempt = 0; attempt < 3 && !password; attempt += 1) {
    password = await askHidden('Database password (Project Settings → Database) / Contraseña de la base de datos: ');
    if (!password) warn('The password cannot be empty.', 'La contraseña no puede estar vacía.');
  }
  if (!password) throw new LauncherError('No password entered.', { es: 'No se escribió la contraseña.', code: 2 });

  let serviceKey = '';
  for (let attempt = 0; attempt < 3 && !serviceKey; attempt += 1) {
    const typed = await askHidden('service_role key (Project Settings → API → service_role → Reveal) / Llave service_role: ');
    if (/^(eyJ[\w-]+\.|sb_secret_)/.test(typed) && typed.length > 30) serviceKey = typed;
    else warn('That does not look like the service_role key (it starts with "eyJ" and is very long).', 'Eso no parece la llave service_role (empieza por "eyJ" y es muy larga).');
  }
  if (!serviceKey) throw new LauncherError('No valid service_role key entered.', { es: 'No se escribió una llave service_role válida.', code: 2 });

  out('');
  say('Optional: the server\'s APP_ENCRYPTION_KEY and APP_HMAC_KEY (Render → Environment). With them, two-step verification set up on the server also works here. Press Enter to skip.', 'Opcional: las llaves APP_ENCRYPTION_KEY y APP_HMAC_KEY del servidor (Render → Environment). Enter para omitir.');
  const keys = {};
  const encryptionKey = await askHidden('APP_ENCRYPTION_KEY (Enter to skip): ');
  if (encryptionKey) {
    const hmacKey = await askHidden('APP_HMAC_KEY: ');
    if (isKey32(encryptionKey) && isKey32(hmacKey) && encryptionKey !== hmacKey) Object.assign(keys, { APP_ENCRYPTION_KEY: encryptionKey, APP_HMAC_KEY: hmacKey });
    else warn('Those keys are not valid (32 bytes in base64, different from each other): skipped.', 'Esas llaves no son válidas: se omiten.');
  }

  writeSupabaseEnv(PATHS.supabaseEnv, { DATABASE_URL: supabaseDatabaseUrl(password), SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: serviceKey, ...keys });
  done('Saved to apps/api/.env.supabase (private). Delete that file to enter the values again.', 'Guardado en apps/api/.env.supabase (privado). Borra ese archivo para escribir los valores de nuevo.');
  out('');
  env = readEnvFile(PATHS.supabaseEnv);
  return env;
}

function supabaseFailure(result) {
  const fix = 'Delete apps/api/.env.supabase and run `npm run local -- --supabase` again to enter the values.';
  const fixEs = 'Borra apps/api/.env.supabase y ejecuta `npm run local -- --supabase` de nuevo para escribir los valores.';
  switch (result.error) {
    case 'auth':
      return new LauncherError(`The database password was not accepted. Check it in Supabase → Project Settings → Database ("Reset database password" if you don't have it). ${fix}`, {
        es: `La contraseña de la base de datos no fue aceptada. Revísala en Supabase → Project Settings → Database ("Reset database password" si no la tienes). ${fixEs}`,
        code: 4,
        details: result.message,
      });
    case 'dns':
    case 'unreachable':
      return new LauncherError('Cannot reach the database: check your internet connection and the password. If the Supabase project was paused (free plan, a week without use), open the dashboard and restore it.', {
        es: 'No se puede llegar a la base de datos: revisa la conexión a internet y la contraseña. Si el proyecto de Supabase estaba pausado (plan gratuito, una semana sin uso), ábrelo en el panel para reactivarlo.',
        code: 4,
        details: result.message,
      });
    case 'tls':
      return new LauncherError('The secure connection to the database failed.', { es: 'La conexión segura a la base de datos falló.', code: 4, details: result.message });
    default:
      return new LauncherError(`The database check failed: ${result.message}`, { es: 'La comprobación de la base de datos falló.', code: 4 });
  }
}

async function prepareSupabase(apiEnv) {
  step(`Checking the connection to Supabase (${SUPABASE_PROJECT_REF})…`, 'Comprobando la conexión a Supabase…');
  const result = await runDbSetup(['--mode', 'supabase', '--check'], apiEnv, { label: 'supabase-check' });
  if (!result.ok) throw supabaseFailure(result);
  if (!result.hasSchema) {
    throw new LauncherError(
      'This database has no tables yet (it was never provisioned). Set it up first: npm run db:provision -w @ias/api -- --via pg --owner "Name <email>"  (docs/OPERATIONS.md, section 3).',
      { es: 'Esta base de datos todavía no tiene tablas (nunca se aprovisionó). Primero hay que prepararla: ver docs/OPERATIONS.md, sección 3.', code: 4 },
    );
  }
  done('Supabase: connected (production data).', 'Supabase: conectado (datos de producción).');
  if (result.pending > 0) {
    warn(`The database is ${result.pending} update(s) behind this version of the app.`, `La base de datos está ${result.pending} actualización(es) por detrás de esta versión de la aplicación.`);
    const apply = interactive() && (await confirm('Apply them now? This is what a deploy does; nothing is deleted. / ¿Aplicarlas ahora?', { defaultYes: false }));
    if (apply) {
      const applied = await runDbSetup(['--mode', 'supabase', '--apply-migrations'], apiEnv, { label: 'supabase-migrate' });
      if (!applied.ok) throw new LauncherError(`Could not apply the updates: ${applied.message}`, { es: 'No se pudieron aplicar las actualizaciones.', code: 4 });
      done('Database structure updated.', 'Estructura de la base de datos actualizada.');
    } else {
      warn('Continuing without them: some screens may show errors until the server is deployed.', 'Se continúa sin ellas: algunas pantallas pueden fallar hasta que se despliegue el servidor.');
    }
  }
  if (result.owners === 0) {
    warn('There is no owner account yet. Create one with `npm run db:provision -w @ias/api -- --via pg --owner "Name <email>"` (it prints an invite link).', 'Todavía no hay cuenta de dueño. Créala con db:provision (ver docs/OPERATIONS.md).');
  }
}

// ---------------------------------------------------------------------------
// Live output from the API and the worker
// ---------------------------------------------------------------------------

const CODE_PATTERN = /\b(\d{6})\b/;
const shorten = (text, max = 110) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function makeLineRenderer(label, state) {
  let tlsNoteShown = false;
  return (line) => {
    if (!line.trim() || state.shuttingDown) return;
    let entry;
    try {
      entry = line.startsWith('{') ? JSON.parse(line) : null;
    } catch {
      entry = null;
    }
    if (!entry) {
      if (line.startsWith('[db] DATABASE_URL uses sslmode=')) {
        if (!tlsNoteShown) {
          tlsNoteShown = true;
          out(c.dim('  (the connection to Supabase is encrypted; the certificate is not verified, which is expected here)'));
        }
        return;
      }
      if (/ExperimentalWarning|Use `node --trace-warnings/.test(line)) return;
      out(c.dim(`  [${label}] ${line}`));
      return;
    }
    const msg = String(entry.msg ?? '');
    if (msg === 'SMS (console provider, not sent)') {
      const to = formatPhone(entry.to);
      const body = String(entry.body ?? '');
      const code = CODE_PATTERN.exec(body);
      if (code && /code|código/i.test(body)) {
        out('');
        out(c.bold(c.green(`${G.phone} Sign-in code for ${to}:  ${code[1]}`)));
        out(c.green(`   Código para entrar (app de clientes) ${to}:  ${code[1]}`));
        out('');
      } else {
        out(c.dim(`  ${G.chat} Text to ${to}: ${shorten(body)}`));
      }
      return;
    }
    if (msg === 'Email (console provider, not sent)') {
      const subject = String(entry.subject ?? '');
      const code = CODE_PATTERN.exec(`${subject}\n${entry.text ?? ''}`);
      if (code && /code|código/i.test(subject)) {
        out('');
        out(c.bold(c.green(`${G.mail} Sign-in code for ${entry.to}:  ${code[1]}`)));
        out(c.green(`   Código para entrar (correo) ${entry.to}:  ${code[1]}`));
        out('');
      } else {
        out(c.dim(`  ${G.mail} Email to ${entry.to}: ${shorten(subject)}`));
      }
      return;
    }
    if (msg.startsWith('Push (console provider')) return;
    if (Number(entry.level) >= 50) {
      const detail = entry.err?.message ? `: ${entry.err.message}` : '';
      out(c.red(`  [${label}] ${msg}${detail}`));
    }
  };
}

function makeViteRenderer(label) {
  return (line) => {
    if (/\b(error|failed)\b/i.test(line) && !/HMR|hmr/.test(line)) out(c.red(`  [${label}] ${line.trim()}`));
  };
}

// ---------------------------------------------------------------------------
// The final box
// ---------------------------------------------------------------------------

function printBox({ mode, ports, setup }) {
  const teamUrl = `http://localhost:${ports.team}`;
  const clientUrl = `http://localhost:${ports.client}`;
  const lines = [
    c.bold(mode === 'demo' ? 'IAS Florida is running on this computer (demo data)' : 'IAS Florida is running on this computer (Supabase: REAL data)'),
    c.dim(mode === 'demo' ? 'IAS Florida está funcionando en esta computadora (datos de ejemplo)' : 'IAS Florida está funcionando en esta computadora (Supabase: datos REALES)'),
    '',
    `${c.bold('IAS Team')}     staff app / app del equipo        ${c.cyan(teamUrl)}`,
    `${c.bold('IAS Florida')}  customer app / app de clientes    ${c.cyan(clientUrl)}`,
    '',
  ];
  if (mode === 'demo') {
    const credentials = setup?.credentials ?? [];
    const password = credentials[0]?.password ?? 'IAS-Demo-Pass-2026';
    const roleLabel = { owner: 'owner / dueño', dispatcher: 'dispatcher / despacho', technician: 'technician / técnico' };
    lines.push(`${c.bold('Sign in to IAS Team')} — password / contraseña: ${c.bold(password)}`);
    for (const cred of credentials) {
      const mfa = cred.role === 'owner' || cred.role === 'dispatcher' ? c.dim('  two-step verification / verificación en dos pasos') : '';
      lines.push(`  ${cred.email.padEnd(32)} ${(roleLabel[cred.role] ?? cred.role).padEnd(23)}${mfa}`);
    }
    lines.push(c.dim('  First sign-in of owner/dispatcher: scan the QR code with Google Authenticator (or any authenticator app).'));
    lines.push(c.dim('  Primera entrada del dueño/despacho: escanea el código QR con Google Authenticator (o cualquier app autenticadora).'));
    lines.push('');
    lines.push(`${c.bold('Sign in to IAS Florida (customers)')} with one of these phone numbers:`);
    for (const user of setup?.portalUsers ?? []) {
      const status = user.status === 'active' ? 'customer / cliente' : 'new sign-up waiting for approval / registro por aprobar';
      lines.push(`  ${formatPhone(user.phone).padEnd(16)} ${(user.customer ?? user.name).padEnd(24)} ${c.dim(status)}`);
    }
    lines.push(c.bold(`  The 6-digit code appears HERE, in this window (no phone needed).`));
    lines.push(c.bold(`  El código de 6 dígitos aparece AQUÍ, en esta ventana (no hace falta teléfono).`));
  } else {
    lines.push(c.bold('Sign in to IAS Team') + ' with your own account (password + authenticator app).');
    lines.push(c.dim('Entra a IAS Team con tu propia cuenta (contraseña + app autenticadora).'));
    lines.push('Changes you make here are real: they go to the production database.');
    lines.push(c.dim('Los cambios que hagas aquí son reales: van a la base de datos de producción.'));
    lines.push('Texts and emails (including customer sign-in codes) are sent by the server, not by this computer.');
    lines.push(c.dim('Los mensajes de texto y correos (incluidos los códigos de clientes) los envía el servidor, no esta computadora.'));
  }
  lines.push('');
  lines.push(`${c.bold('To stop everything: press Ctrl+C in this window.')}  ${c.dim('Para detener todo: Ctrl+C en esta ventana.')}`);
  out('');
  box(lines);
  out(c.dim(`Logs: ${path.relative(PATHS.root, PATHS.local)}${path.sep}`));
  out('');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export async function main(argv) {
  process.stdout.on('error', () => {});
  process.stderr.on('error', () => {});

  const options = parseOptions(argv);
  if (options.help) {
    out(USAGE);
    return 0;
  }
  if (options.mode === 'supabase' && options.reset) {
    throw new LauncherError('Refusing --reset with --supabase: that would wipe the production database and load demo data into it.', {
      es: 'No se permite --reset con --supabase: borraría la base de datos de producción y cargaría datos de ejemplo en ella.',
      code: 2,
    });
  }

  const state = { shuttingDown: false, children: [], pg: null, exitCode: 0 };
  const stopAndExit = async (code, { reason } = {}) => {
    if (state.shuttingDown) return;
    state.shuttingDown = true;
    out('');
    if (reason) say(reason.en, reason.es);
    step('Stopping…', 'Deteniendo…');
    try {
      await stopAll(state.children);
      if (state.pg) await state.pg.stop();
    } catch (error) {
      fail(`Problem while stopping: ${error.message}`);
      code = code || 1;
    }
    rmSync(PATHS.pidsFile, { force: true });
    releaseLock();
    done('Stopped. See you next time!', 'Detenido. ¡Hasta la próxima!');
    process.exit(code);
  };
  let signals = 0;
  const onSignal = () => {
    signals += 1;
    if (signals >= 2) {
      for (const child of state.children) if (!child.exited) child.child.kill('SIGKILL');
      if (state.pg) state.pg.stop({ immediate: true }).finally(() => process.exit(130));
      else process.exit(130);
      return;
    }
    void stopAndExit(0);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
    try {
      process.on(signal, onSignal);
    } catch {
      /* not on this platform */
    }
  }

  out('');
  out(c.bold(options.mode === 'demo' ? 'IAS Florida — local version (demo)' : 'IAS Florida — local version connected to Supabase'));
  out(c.dim(options.mode === 'demo' ? 'Versión local con datos de ejemplo' : 'Versión local conectada a Supabase (producción)'));
  out('');

  await ensureInstalled(options.mode);
  takeLock();
  const reaped = reapPreviousRun(PATHS.pidsFile);
  if (reaped) {
    step('Stopped leftovers of a previous run.', 'Se cerraron procesos que quedaron de una ejecución anterior.');
    await sleep(1500);
  }

  // Keys and the rest of apps/api/.env.
  const apiEnvFile = ensureApiEnv(PATHS.apiEnv);
  if (apiEnvFile.created) done('Created apps/api/.env with new application keys (private file).', 'Se creó apps/api/.env con llaves nuevas (archivo privado).');
  else if (apiEnvFile.filled.length) done(`Added missing application keys to apps/api/.env (${apiEnvFile.filled.join(', ')}).`, 'Se agregaron las llaves que faltaban en apps/api/.env.');

  let pg = null;
  let reusedDb = false;
  if (options.mode === 'demo') {
    pg = embeddedPostgres({ dataDir: PATHS.pgData, port: options.ports.db, passwordFile: PATHS.pgPassword, database: DATABASE });
    await pg.prepare();
    const status = await pg.status();
    if (status === 0) {
      if (pg.runningPort() === options.ports.db && pg.hasPassword() && (await portAnswers(options.ports.db))) {
        reusedDb = true;
      } else {
        step('Stopping a local database left running by a previous run…', 'Deteniendo una base de datos que quedó de una ejecución anterior…');
        await pg.stop();
      }
    }
  }
  await checkPorts(options.ports, { skipDb: options.mode === 'supabase' || reusedDb });

  let supabaseEnv = {};
  if (options.mode === 'supabase') supabaseEnv = await ensureSupabaseEnv();

  // The database.
  let databaseUrl;
  if (options.mode === 'demo') {
    state.pg = pg;
    if (pg.initialized() && !pg.hasPassword()) {
      warn('The local database password file is missing: the local database will be created again.', 'Falta el archivo con la contraseña de la base local: se creará de nuevo.');
      await pg.stop();
      pg.wipe();
    }
    if (!pg.initialized()) {
      step('Creating the local database (first time only, about 10 seconds)…', 'Creando la base de datos local (solo la primera vez, unos 10 segundos)…');
      await pg.init();
    }
    if (reusedDb) {
      done(`Local database: already running on port ${options.ports.db}.`, `Base de datos local: ya estaba corriendo en el puerto ${options.ports.db}.`);
    } else {
      step(`Starting PostgreSQL 17 (embedded) on port ${options.ports.db}…`, `Arrancando PostgreSQL 17 (incluido) en el puerto ${options.ports.db}…`);
      await pg.start();
      done('Local database: running.', 'Base de datos local: en marcha.');
    }
    databaseUrl = pg.url(DATABASE);
  } else {
    databaseUrl = supabaseEnv.DATABASE_URL;
  }

  const apiEnv = composeApiEnv({ mode: options.mode, base: apiEnvFile.env, supabase: supabaseEnv, ports: options.ports, databaseUrl, localDir: PATHS.local });
  const childEnv = { ...process.env, ...apiEnv };

  let setup = null;
  if (options.mode === 'demo') {
    step(options.reset ? 'Preparing the database again (--reset)…' : 'Preparing the database…', options.reset ? 'Preparando la base de datos de nuevo (--reset)…' : 'Preparando la base de datos…');
    setup = await runDbSetup(['--mode', 'demo', '--database', DATABASE, ...(options.reset ? ['--reset'] : [])], { ...childEnv, ADMIN_DATABASE_URL: pg.adminUrl() }, { label: 'db-setup' });
    if (!setup.ok) {
      throw new LauncherError(`The database could not be prepared: ${setup.message}`, { es: 'No se pudo preparar la base de datos.', code: 4, details: `log: ${path.relative(PATHS.root, path.join(PATHS.local, 'db-setup.log'))}` });
    }
  } else {
    await prepareSupabase(childEnv);
  }

  // The servers.
  const apiUrl = `http://127.0.0.1:${options.ports.api}`;
  const teamUrl = `http://localhost:${options.ports.team}`;
  const clientUrl = `http://localhost:${options.ports.client}`;
  step('Starting the API and the apps…', 'Arrancando la API y las aplicaciones…');
  const start = (name, args, cwd, env, renderer) => {
    const child = spawnLogged({ name, command: process.execPath, args, cwd, env, logFile: path.join(PATHS.local, `${name}.log`), onLine: renderer });
    state.children.push(child);
    child.done.then(() => {
      if (state.shuttingDown || !state.ready) return;
      fail(`${name} stopped unexpectedly.`, `${name} se detuvo de forma inesperada.`);
      for (const line of child.recent.slice(-8)) out(c.dim(`  ${line}`));
      out(c.dim(`  (full log: ${path.relative(PATHS.root, child.logFile)})`));
      void stopAndExit(1);
    });
    return child;
  };
  const viteEnv = { ...process.env, IAS_API_PROXY: apiUrl, VITE_API_URL: '', FORCE_COLOR: '0' };
  start('api', [PATHS.tsx, path.join(PATHS.api, 'src', 'server.ts')], PATHS.api, childEnv, makeLineRenderer('api', state));
  if (options.mode === 'demo') start('worker', [PATHS.tsx, path.join(PATHS.root, 'scripts', 'local', 'worker.ts')], PATHS.root, childEnv, makeLineRenderer('worker', state));
  start('team', [PATHS.vite, '--port', String(options.ports.team), '--strictPort'], PATHS.team, viteEnv, makeViteRenderer('team'));
  start('client', [PATHS.vite, '--port', String(options.ports.client), '--strictPort'], PATHS.client, viteEnv, makeViteRenderer('client'));
  savePids(PATHS.pidsFile, state.children);

  const failed = () => {
    const dead = state.children.find((child) => child.exited);
    if (!dead) return null;
    return {
      en: `${dead.name} stopped before it was ready.`,
      es: `${dead.name} se detuvo antes de estar listo.`,
      code: 1,
      details: `${dead.recent.slice(-12).join('\n')}\n(full log: ${path.relative(PATHS.root, dead.logFile)})`,
    };
  };
  await Promise.all([
    waitForHttp(`${apiUrl}/api/v1/health`, { failed }),
    waitForHttp(`${teamUrl}/`, { failed }),
    waitForHttp(`${clientUrl}/`, { failed }),
  ]);
  state.ready = true;
  done('Everything is up.', 'Todo está en marcha.');

  printBox({ mode: options.mode, ports: options.ports, setup });
  if (options.mode === 'demo') {
    out(c.dim('Messages the system "sends" (texts, emails) show up below as they happen; sign-in codes stand out in green.'));
    out(c.dim('Los mensajes que el sistema "envía" aparecen abajo; los códigos para entrar se ven en verde.'));
    out('');
  }
  if (options.open) openBrowser([clientUrl, teamUrl]);

  // Runs until Ctrl+C (handled above) or a child dies (handled in start()).
  await new Promise(() => {});
  return 0;
}

export async function run(argv) {
  try {
    const code = await main(argv);
    if (typeof code === 'number' && code !== 0) process.exit(code);
    if (code === 0 && (argv.includes('--help') || argv.includes('-h'))) process.exit(0);
  } catch (error) {
    out('');
    if (error instanceof LauncherError) {
      fail(error.message, error.es);
      if (error.details) out(c.dim(error.details.split('\n').map((line) => `  ${line}`).join('\n')));
    } else if (error?.message === 'interrupted') {
      process.exit(130);
    } else {
      fail(`Unexpected problem: ${error?.message ?? error}`, 'Ocurrió un problema inesperado.');
      if (error?.stack) out(c.dim(error.stack.split('\n').slice(1, 6).join('\n')));
    }
    out('');
    say('Help: docs/LOCAL.md (troubleshooting section).', 'Ayuda: docs/LOCAL.md (sección de problemas).');
    await cleanupAfterFailure();
    process.exit(error instanceof LauncherError ? error.exitCode : 1);
  }
}

/** Stops whatever a failed start left behind (children listed in pids.json, the embedded database). */
async function cleanupAfterFailure() {
  try {
    reapPreviousRun(PATHS.pidsFile);
    const pg = embeddedPostgres({ dataDir: PATHS.pgData, port: DEFAULT_PORTS.db, passwordFile: PATHS.pgPassword, database: DATABASE });
    if (existsSync(path.join(PATHS.pgData, 'PG_VERSION')) && existsSync(PATHS.embeddedPostgres)) {
      const status = await pg.status().catch(() => 3);
      if (status === 0) await pg.stop().catch(() => undefined);
    }
  } catch {
    /* best effort */
  }
  releaseLock();
}

// Interactive prompts need `ask` to be referenced for tree-shaking-free linting in some editors.
void ask;
