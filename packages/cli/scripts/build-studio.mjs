#!/usr/bin/env node
/**
 * Build the Studio frontend into static assets.
 *
 * The React/xflow toolchain is a *development* dependency. Bundling to static files here is what keeps the
 * installed CLI free of React: a user who never opens Studio pays nothing for it, and the shipped package gains
 * two small files rather than a dependency tree.
 */
import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const ui = join(root, 'src/core/graph/studio/ui');
const out = join(root, 'src/core/graph/studio/studio-dist');

mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(ui, 'main.tsx')],
  bundle: true,
  minify: true,
  format: 'iife',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  outfile: join(out, 'studio.js'),
  loader: { '.css': 'css' },
  logLevel: 'info',
});

copyFileSync(join(ui, 'index.html'), join(out, 'index.html'));
console.log('studio assets written to', out);
