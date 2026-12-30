#!/usr/bin/env node
/**
 * Lightweight static checks for the zero-dependency frontend:
 * - every getElementById used in app.js exists in index.html
 * - no duplicate ids, no inline event handlers, single module script
 * - local assets referenced by index.html exist on disk
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');

const errors = [];
const allIds = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
const idSet = new Set(allIds);
if (idSet.size !== allIds.length) {
  const seen = new Set();
  const duplicates = allIds.filter((id) => (seen.has(id) ? true : (seen.add(id), false)));
  errors.push(`duplicate ids: ${[...new Set(duplicates)].join(', ')}`);
}

const usedIds = [...appJs.matchAll(/getElementById\('([^']+)'\)/g)].map((match) => match[1]);
const missingIds = [...new Set(usedIds)].filter((id) => !idSet.has(id));
if (missingIds.length) errors.push(`missing ids in index.html: ${missingIds.join(', ')}`);

const htmlPath = path.join(publicDir, 'index.html');
for (const [label, value] of [['index.html', htmlPath], ['app.js', path.join(publicDir, 'app.js')], ['styles.css', path.join(publicDir, 'styles.css')], ['favicon.svg', path.join(publicDir, 'favicon.svg')], ['filters.js', path.join(publicDir, 'lib', 'filters.js')]]) {
  if (!fs.existsSync(value)) errors.push(`missing file: ${label}`);
}
if (!html.includes('href="/styles.css"')) errors.push('index.html does not reference /styles.css');
if (!html.includes('type="module" src="/app.js"')) errors.push('index.html does not reference module /app.js');
if (!html.includes('href="/favicon.svg"')) errors.push('index.html does not reference /favicon.svg');
if (html.includes('<script>') || html.includes('</script>\n<script')) errors.push('index.html contains unexpected inline script');
if (/\son(?:click|change|input|submit|load|error|keydown|keyup)\s*=/i.test(html)) {
  errors.push('index.html contains inline event handler attributes');
}
if (appJs.includes('eval(') || appJs.includes('new Function(')) errors.push('app.js uses eval/new Function');

if (errors.length) {
  console.error('public checks failed:');
  for (const error of errors) console.error(` - ${error}`);
  process.exitCode = 1;
} else {
  console.log(`public checks passed: ${idSet.size} ids, ${usedIds.length} id references, no inline handlers, assets present`);
}
