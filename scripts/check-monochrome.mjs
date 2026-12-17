#!/usr/bin/env node
// Monochrome design-system guard (PRD §11, Deliverable 07, SR-09).
// Fails when web sources use any colour other than white, black or neutral opacity of them.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOTS = ['apps/web/src', 'apps/web/public', 'apps/web/index.html'];
const EXTENSIONS = /\.(tsx?|css|html|svg)$/;

const PALETTE =
  'slate|gray|grey|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
const RULES = [
  {
    name: 'non-monochrome hex colour',
    re: /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi,
    allow: (m) => /^#(?:f{3}|f{6}|0{3}|0{6})$/i.test(m),
  },
  {
    name: 'colour function (use white/black tokens with opacity instead)',
    re: /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi,
  },
  {
    name: 'Tailwind palette colour utility',
    re: new RegExp(`\\b[a-z-]+-(?:${PALETTE})-\\d{2,3}\\b`, 'g'),
  },
  {
    name: 'gradient utility (gradients are not allowed)',
    re: /\b(?:bg-gradient-to|bg-linear|bg-radial|bg-conic)-?[a-z0-9-]*/g,
  },
  {
    name: 'named CSS colour',
    re: new RegExp(
      `(?:color|background(?:-color)?|border(?:-color)?|fill|stroke)\\s*:\\s*(?:${PALETTE}|crimson|gold|navy|maroon|olive|aqua|magenta)\\b`,
      'gi',
    ),
  },
];

function* walk(path) {
  const st = statSync(path);
  if (st.isFile()) {
    if (EXTENSIONS.test(path)) yield path;
    return;
  }
  for (const entry of readdirSync(path)) yield* walk(join(path, entry));
}

const violations = [];
let files = 0;
for (const root of ROOTS) {
  for (const file of walk(root)) {
    files += 1;
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      for (const rule of RULES) {
        for (const m of line.matchAll(rule.re)) {
          if (rule.allow?.(m[0])) continue;
          violations.push(`${relative('.', file)}:${i + 1}  ${rule.name}: "${m[0]}"`);
        }
      }
    });
  }
}

if (violations.length > 0) {
  console.error(`Monochrome check FAILED (${violations.length} violation(s)):`);
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}
console.log(`Monochrome check passed: ${files} file(s), 0 violations.`);
