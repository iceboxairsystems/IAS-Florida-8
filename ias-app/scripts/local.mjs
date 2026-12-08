#!/usr/bin/env node
/**
 * `npm run local` — starts the whole IAS Florida platform on this computer:
 * database, API, background worker, IAS Team and IAS Florida. Owner's guide
 * (Spanish): docs/LOCAL.md. Options: `npm run local -- --help`.
 *
 * Only the Node.js version check lives here, so that an old Node prints a
 * readable message instead of a syntax error from the rest of the code.
 */
const REQUIRED_NODE = 22;
const major = Number(process.versions.node.split('.')[0]);
if (!Number.isInteger(major) || major < REQUIRED_NODE) {
  process.stderr.write(
    [
      '',
      `This program needs Node.js ${REQUIRED_NODE} or newer; this computer has Node.js ${process.versions.node}.`,
      `Download the "LTS" version from https://nodejs.org, install it, close this window, open a new one and run \`npm run local\` again.`,
      '',
      `  Este programa necesita Node.js ${REQUIRED_NODE} o más nuevo; esta computadora tiene Node.js ${process.versions.node}.`,
      '  Descarga la versión "LTS" en https://nodejs.org, instálala, cierra esta ventana, abre una nueva y ejecuta `npm run local` otra vez.',
      '',
    ].join('\n'),
  );
  process.exit(2);
}

const { run } = await import('./local/main.mjs');
await run(process.argv.slice(2));
