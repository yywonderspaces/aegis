// Builds the Claude Cal page. The gap rules, dates and plan names are lifted from ../index.html at
// build time, so Claude Cal and Aegis always agree on what counts as a gap.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { parse } from 'acorn';

const here = new URL('.', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');
const aegis = read('../index.html');

const src = aegis.match(/<script type="text\/plain" id="aegis-source">([\s\S]*?)<\/script>/)[1];
const build = aegis.match(/<script type="text\/plain" id="aegis-build" data-src-hash="([^"]+)">([\s\S]*?)<\/script>/);
let h = 0x811c9dc5;
for (let i = 0; i < src.length; i++) { h ^= src.charCodeAt(i); h = Math.imul(h, 0x01000193); }
if ((h >>> 0).toString(16) + ':' + src.length !== build[1]) throw new Error('Aegis source changed since its last build. Run `npm run build:aegis` first.');
const code = gunzipSync(Buffer.from(build[2].replace(/\s+/g, ''), 'base64')).toString('utf8');

const ROOTS = ['computeGaps', 'todayISO', 'addMonthsISO', 'fmtDate', 'calcAge', 'nextBirthdayInfo', 'clientAlias',
  'DEFAULT_SETTINGS', 'BASIC_PLAN_OPTIONS', 'RIDER_PLAN_OPTIONS', 'AIA_GAP_PRODUCT_OPTIONS', 'PROJECT_DEFS', 'PROJECT_CLOSED',
  'APPOINTMENT_TYPES', 'appointmentStart', 'appointmentEnd',
  'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_ROW_ID'];
const decls = new Map();
for (const node of parse(code, { ecmaVersion: 'latest', sourceType: 'script' }).body) {
  if (node.type === 'FunctionDeclaration') decls.set(node.id.name, node);
  if (node.type === 'VariableDeclaration') for (const d of node.declarations) if (d.id.type === 'Identifier') decls.set(d.id.name, node);
}
const wanted = new Set();
const visit = (n) => {
  if (!n || typeof n !== 'object') return;
  if (Array.isArray(n)) return n.forEach(visit);
  if (n.type === 'Identifier' && decls.has(n.name)) need(n.name);
  for (const k in n) if (k !== 'type' && k !== 'start' && k !== 'end') visit(n[k]);
};
function need(name) {
  const node = decls.get(name);
  if (!node) throw new Error(`Aegis no longer defines ${name}`);
  if (wanted.has(node)) return;
  wanted.add(node);
  visit(node);
}
ROOTS.forEach(need);
const engine = [...wanted].sort((a, b) => a.start - b.start).map(n => code.slice(n.start, n.end)).join('\n')
  .replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g, '');

const engineJs = `const Aegis = (() => {\n${engine}\nreturn { ${ROOTS.join(', ')} };\n})();\n`;
const core = read('src/core.js');
mkdirSync(new URL('dist/', here), { recursive: true });
writeFileSync(new URL('dist/core.mjs', here), `${engineJs}${core}\nexport { Aegis, Core };\n`);

const page = (extra) => {
  const js = (engineJs + core + extra + read('src/ui.js')).replace(/<\/script/gi, '<\\/script');
  const hash = createHash('sha256').update(js).digest('base64');
  const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; connect-src https://zeylpxzxlvrewcbkpeeo.supabase.co`;
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">\n<meta http-equiv="Content-Security-Policy" content="${csp}">\n<title>Claude Cal</title>\n<style>${read('src/style.css')}</style></head>\n<body><div id="app"></div><script>${js}</script></body></html>\n`;
};
writeFileSync(new URL('dist/index.html', here), page(''));
writeFileSync(new URL('dist/demo.html', here), page(read('src/demo.js'))); // made-up clients, never shipped in the app
console.log(`Built Claude Cal with ${wanted.size} definitions from Aegis (${Math.round(engine.length / 1024)} KB)`);
