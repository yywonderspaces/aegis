// Recompiles the copy of the app stored inside ../index.html, so Aegis keeps its fast start after an edit.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { transformSync } from 'esbuild';

const file = new URL('../index.html', import.meta.url);
const html = readFileSync(file, 'utf8');
const src = html.match(/<script type="text\/plain" id="aegis-source">([\s\S]*?)<\/script>/)[1];
let h = 0x811c9dc5;
for (let i = 0; i < src.length; i++) { h ^= src.charCodeAt(i); h = Math.imul(h, 0x01000193); }
const code = transformSync(src, { loader: 'jsx', minify: true, charset: 'utf8', target: 'es2020' }).code;
const packed = gzipSync(code, { level: 9 }).toString('base64').replace(/.{120}/g, '$&\n');
const next = html.replace(/<script type="text\/plain" id="aegis-build" data-src-hash="[^"]+">[\s\S]*?<\/script>/,
  () => `<script type="text/plain" id="aegis-build" data-src-hash="${(h >>> 0).toString(16)}:${src.length}">\n${packed}\n</script>`);
if (next !== html) writeFileSync(file, next);
console.log(`Aegis compiled (${Math.round(code.length / 1024)} KB)`);
