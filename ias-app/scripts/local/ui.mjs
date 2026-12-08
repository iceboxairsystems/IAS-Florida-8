/**
 * Terminal output for `npm run local`: colors, bilingual lines (English, then
 * the Spanish version dimmed underneath), the final box and the prompts.
 * Plain ANSI codes, switched off when the output is not a terminal.
 */
import readline from 'node:readline';
import { stdin, stdout, stderr } from 'node:process';

const colorOn = Boolean(stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
const ESC = String.fromCharCode(27);
const ANSI_PATTERN = new RegExp(`${ESC}\\[[0-9;]*m`, 'g');
const paint = (open, close) => (text) =>
  colorOn ? `${ESC}[${open}m${text}${ESC}[${close}m` : String(text);

export const c = {
  bold: paint(1, 22),
  dim: paint(2, 22),
  red: paint(31, 39),
  green: paint(32, 39),
  yellow: paint(33, 39),
  cyan: paint(36, 39),
  magenta: paint(35, 39),
};

/** Box-drawing characters and emoji look right on macOS, Linux and Windows Terminal; the old Windows console gets ASCII. */
export const fancy =
  process.platform !== 'win32' ||
  Boolean(process.env.WT_SESSION) ||
  process.env.TERM_PROGRAM === 'vscode';
const glyph = (nice, plain) => (fancy ? nice : plain);
export const G = {
  ok: glyph('✓', 'OK'),
  bad: glyph('✗', 'X'),
  dot: glyph('•', '*'),
  warn: glyph('!', '!'),
  phone: glyph('📱', '[SMS]'),
  mail: glyph('✉️ ', '[EMAIL]'),
  chat: glyph('💬', '[SMS]'),
  arrow: glyph('→', '->'),
};

function write(stream, text) {
  try {
    stream.write(`${text}\n`);
  } catch {
    /* the terminal is gone */
  }
}

export const out = (text = '') => write(stdout, text);
export const err = (text = '') => write(stderr, text);

/** An English line, with its Spanish version dimmed under it. */
export function say(en, es) {
  out(en);
  if (es) out(c.dim(`  ${es}`));
}
export function step(en, es) {
  say(`${c.cyan(G.dot)} ${en}`, es);
}
export function done(en, es) {
  say(`${c.green(G.ok)} ${en}`, es);
}
export function warn(en, es) {
  say(`${c.yellow(G.warn)} ${c.yellow(en)}`, es);
}
export function fail(en, es) {
  err(`${c.red(G.bad)} ${c.red(en)}`);
  if (es) err(c.dim(`  ${es}`));
}

export function stripAnsi(text) {
  return String(text).replace(ANSI_PATTERN, '');
}

/** Draws `lines` inside a box. Lines may carry colors; emoji are avoided inside boxes because their width varies. */
export function box(lines) {
  const inner = Math.max(...lines.map((line) => stripAnsi(line).length), 10);
  const [tl, tr, bl, br, h, v] = fancy
    ? ['┌', '┐', '└', '┘', '─', '│']
    : ['+', '+', '+', '+', '-', '|'];
  out(`${tl}${h.repeat(inner + 2)}${tr}`);
  for (const line of lines) out(`${v} ${line}${' '.repeat(inner - stripAnsi(line).length)} ${v}`);
  out(`${bl}${h.repeat(inner + 2)}${br}`);
}

/** "+13055550110" → "(305) 555-0110"; anything else is returned as is. */
export function formatPhone(e164) {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(String(e164 ?? ''));
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : String(e164 ?? '');
}

export const interactive = () => Boolean(stdin.isTTY && stdout.isTTY);

function question(prompt, { hidden = false } = {}) {
  return new Promise((resolve, reject) => {
    const rl = readline.createInterface({ input: stdin, output: stdout, terminal: true });
    let muted = false;
    const original = rl._writeToOutput.bind(rl);
    rl._writeToOutput = (text) => {
      if (!muted) original(text);
    };
    rl.on('SIGINT', () => {
      rl.close();
      out('');
      reject(new Error('interrupted'));
    });
    rl.question(prompt, (answer) => {
      muted = false;
      rl.close();
      if (hidden) out('');
      resolve(answer.trim());
    });
    muted = hidden;
  });
}

export const ask = (prompt) => question(prompt);
/** Like `ask`, but what is typed is not shown (passwords, keys). */
export const askHidden = (prompt) => question(prompt, { hidden: true });

/** Yes/no question. Enter picks the default. */
export async function confirm(prompt, { defaultYes = false } = {}) {
  const answer = (await ask(`${prompt} ${defaultYes ? '[Y/n]' : '[y/N]'} `)).toLowerCase();
  if (!answer) return defaultYes;
  return ['y', 'yes', 's', 'si', 'sí'].includes(answer);
}
