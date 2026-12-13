#!/usr/bin/env node
/**
 * Copy the built Studio assets into `dist/`, where the compiled server looks for them.
 *
 * tsc emits only JavaScript; a static asset has to be copied explicitly or `eamilos studio` starts a server that
 * serves an API and a 404 for its own page. That failure is worth a script rather than a manual step.
 */
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const source = join(root, 'src/core/graph/studio/studio-dist');
const target = join(root, 'dist/core/graph/studio/studio-dist');

if (!existsSync(source)) {
  console.error('studio assets are missing; run src/build-studio first (see scripts/build-studio.mjs)');
  process.exit(1);
}
mkdirSync(target, { recursive: true });
cpSync(source, target, { recursive: true });
console.log('studio assets copied to dist');
