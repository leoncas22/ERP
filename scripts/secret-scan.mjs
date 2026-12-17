#!/usr/bin/env node
// Secret scan of every file that git would commit (tracked + untracked, not ignored).
// Fails on credential patterns and on committed .env files. A line can be exempted
// only with an explicit "secret-scan:allow" marker and a reason.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';

// Values that are clearly not secrets: documented placeholders, or shell/compose
// variable interpolation such as ${POSTGRES_PASSWORD} (the value comes from the environment).
const PLACEHOLDER =
  /^(?:CHANGE_ME|changeme|example|placeholder|<[^>]+>|x+|\*+)$|\$\{[A-Za-z_][^}]*\}/i;

const RULES = [
  { name: 'private key block', re: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/ },
  { name: 'AWS access key id', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/ },
  { name: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'Stripe secret key', re: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}/ },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  {
    name: 'credentials in connection URL',
    re: /\b[a-z][a-z0-9+.-]*:\/\/[^:\s/@'"]+:([^@\s'"]+)@/i,
    check: (m) => !PLACEHOLDER.test(m[1]),
  },
  {
    name: 'hard-coded secret assignment',
    re: /\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)\b["']?\s*[:=]\s*["']([^"'\s]{8,})["']/i,
    check: (m) => !PLACEHOLDER.test(m[1]),
  },
];

const files = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
  {
    encoding: 'utf8',
  },
)
  .split('\0')
  .filter(Boolean);

const findings = [];
for (const file of files) {
  const name = basename(file);
  if (/^\.env(\..+)?$/.test(name) && name !== '.env.example') {
    findings.push(`${file}: environment file must not be committed`);
    continue;
  }
  let st;
  try {
    st = statSync(file);
  } catch {
    continue; // deleted in working tree
  }
  if (st.size > 2_000_000) continue;
  const text = readFileSync(file, 'utf8');
  if (text.includes('\0')) continue; // binary
  text.split(/\r?\n/).forEach((line, i) => {
    if (line.includes('secret-scan:allow')) return;
    for (const rule of RULES) {
      const m = line.match(rule.re);
      if (m && (!rule.check || rule.check(m))) findings.push(`${file}:${i + 1}  ${rule.name}`);
    }
  });
}

if (findings.length > 0) {
  console.error(`Secret scan FAILED (${findings.length} finding(s)):`);
  for (const f of findings) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`Secret scan passed: ${files.length} file(s) scanned, 0 findings.`);
