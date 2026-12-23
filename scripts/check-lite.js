#!/usr/bin/env node
'use strict';
// Run after a Lite build: fails when anything of FreeTV is left in `dist/`, the files the app embeds.
const fs = require('fs');
const path = require('path');

const FORBIDDEN = /freetv|free tv|\bredge|mizrahi/i;
const dist = path.join(__dirname, '..', 'dist');
const bad = [];
for (const name of fs.readdirSync(dist, {recursive: true})) {
  const file = path.join(dist, name);
  if (!fs.statSync(file).isFile()) continue;
  const hit = FORBIDDEN.exec(name) || (/\.(js|css|html|json|map)$/.test(name) && FORBIDDEN.exec(fs.readFileSync(file, 'utf8')));
  if (hit) bad.push(`${name}: ${hit.input.slice(Math.max(0, hit.index - 60), hit.index + 60).replace(/\s+/g, ' ')}`);
}
if (bad.length) {
  console.error(`FreeTV found in the Lite build:\n${bad.join('\n')}`);
  process.exit(1);
}
console.log('Lite build is clean.');
