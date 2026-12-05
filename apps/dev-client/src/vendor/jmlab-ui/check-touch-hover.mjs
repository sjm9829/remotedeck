#!/usr/bin/env node
// Touch-hover guard (2026-12-05). iOS keeps :hover on the element a finger
// just tapped, so a :hover rule that paints (background, color, border,
// shadow) sticks to the tapped button until the next tap elsewhere — the
// black pills, and selected tabs or filled buttons losing their fill once a
// global "(hover: none)" override was layered on top. The rule: a :hover
// selector may only paint inside `@media (hover: hover)` (or any-hover).
// Layout/reveal properties (opacity, visibility, transform...) are not
// checked. Usage: node check-touch-hover.mjs <dir|file.css>... — exits 1 and
// prints file:line per offending rule. Node built-ins only.

import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join, relative} from 'node:path';

export const PAINT_PROPS = new Set([
  'background', 'background-color', 'background-image',
  'color', 'fill', 'stroke',
  'border', 'border-color',
  'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'box-shadow', 'outline', 'outline-color', 'text-decoration-color',
]);

const isHoverGuard = (params) => /\(\s*(any-)?hover\s*:\s*hover\s*\)/i.test(params) && !/\bnot\b/i.test(params);

/** Minimal CSS walker: yields {selectors, props, line, guarded} per rule. */
export function scanCss(css) {
  const out = [];
  const stack = []; // {kind: 'at'|'rule', prelude, props, line}
  let buf = '';
  let bufLine = 1;
  let line = 1;
  let i = 0;
  const flushDecl = () => {
    const text = buf.trim();
    buf = '';
    const top = stack[stack.length - 1];
    if (!text || !top || top.kind !== 'rule') return;
    const colon = text.indexOf(':');
    if (colon > 0) top.props.push(text.slice(0, colon).trim().toLowerCase());
  };
  while (i < css.length) {
    const ch = css[i];
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      const stop = end === -1 ? css.length : end + 2;
      for (let j = i; j < stop; j++) if (css[j] === '\n') line++;
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== ch) { if (css[j] === '\\') j++; j++; }
      buf += css.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === '\n') line++;
    if (!buf.trim() && !/\s/.test(ch)) bufLine = line;
    if (ch === '{') {
      const prelude = buf.trim();
      buf = '';
      if (prelude.startsWith('@')) stack.push({kind: 'at', prelude, props: [], line: bufLine});
      else stack.push({kind: 'rule', prelude, props: [], line: bufLine});
    } else if (ch === '}') {
      flushDecl();
      const frame = stack.pop();
      if (frame && frame.kind === 'rule') {
        const chain = stack.filter((f) => f.kind === 'rule').map((f) => f.prelude).concat(frame.prelude);
        const guarded = stack.some((f) => f.kind === 'at' && /^@media\b/i.test(f.prelude) && isHoverGuard(f.prelude.slice(6)));
        out.push({selector: chain.join(' '), props: frame.props, line: frame.line, guarded});
      }
    } else if (ch === ';') {
      flushDecl();
    } else {
      buf += ch;
    }
    i++;
  }
  return out;
}

export function findTouchHoverProblems(css) {
  return scanCss(css).filter((r) => /:hover\b/.test(r.selector) && !r.guarded && r.props.some((p) => PAINT_PROPS.has(p)));
}

function listCss(path, out = []) {
  const st = statSync(path);
  if (st.isFile()) { if (path.endsWith('.css')) out.push(path); return out; }
  for (const entry of readdirSync(path, {withFileTypes: true})) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    listCss(join(path, entry.name), out);
  }
  return out;
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const roots = process.argv.slice(2);
  if (!roots.length) {
    console.error('usage: node check-touch-hover.mjs <dir|file.css>...');
    process.exit(2);
  }
  const problems = [];
  let files = 0;
  for (const root of roots) {
    for (const file of listCss(root)) {
      files++;
      for (const rule of findTouchHoverProblems(readFileSync(file, 'utf8'))) {
        problems.push(`${relative(process.cwd(), file)}:${rule.line}: ${rule.selector.replace(/\s+/g, ' ').slice(0, 120)}`);
      }
    }
  }
  if (problems.length) {
    for (const p of problems) console.error(`check-touch-hover: ${p}`);
    console.error(`check-touch-hover: ${problems.length} :hover rule(s) paint outside @media (hover: hover) — iOS keeps :hover on the tapped element. Move the paint declarations into an @media (hover: hover) block right after the rule.`);
    process.exit(1);
  }
  console.log(`check-touch-hover: OK (${files} css file(s))`);
}
