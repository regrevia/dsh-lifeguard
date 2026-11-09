/**
 * Preflight checks: run the lore's static guards against a plugin source directory
 * before it is installed, so a known crash shape is caught at authoring time.
 * Pure Node, zero dependencies.
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const SOURCE_EXT = /\.(?:mjs|cjs|js|jsx|ts|tsx)$/;
const SKIP_DIR = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', 'test', '__tests__']);
const MAX_FILES = 400;
const MAX_BYTES = 512 * 1024;

function walk(dir, out = [], depth = 0) {
  if (depth > 6 || out.length >= MAX_FILES) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (out.length >= MAX_FILES) break;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIR.has(entry.name) || entry.name.startsWith('.')) continue;
      walk(full, out, depth + 1);
    } else if (entry.isFile() && (SOURCE_EXT.test(entry.name) || entry.name === 'package.json' || entry.name === 'cordis.patch.yml')) {
      out.push(full);
    }
  }
  return out;
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

function guardTargets(guard) {
  if (guard.kind === 'manifest') return /(?:^|[/\\])package\.json$/;
  if (guard.kind === 'config') return /(?:^|[/\\])cordis\.patch\.yml$/;
  return SOURCE_EXT;
}

const NON_ACTIVATION = /^(?:scripts?|bin|tools|test|tests|__tests__|docs?|examples?|bench|benchmarks?|acceptance|skills?)(?:[/\\]|$)|(?:^|[/\\])(?:scripts?|bin|bench|benchmarks?|acceptance|skills?)(?:[/\\]|$)/;

/**
 * @param {string} dir plugin source directory
 * @param {Array} rules lore rules (only those with `guard` and kind source-regex|manifest|config)
 * @returns {Array<{ruleId:string,title:string,severity:string,file:string,line:number,message:string,fix:string}>}
 */
export function checkSource(dir, rules = []) {
  const root = path.resolve(dir);
  const findings = [];
  let stat;
  try {
    stat = fs.statSync(root);
  } catch {
    return [{ ruleId: 'dir', title: '目录不存在', severity: 'lint', file: root, line: 0, message: `找不到 ${root}`, fix: '确认传入的是插件源码目录' }];
  }
  if (!stat.isDirectory()) return [{ ruleId: 'dir', title: '不是目录', severity: 'lint', file: root, line: 0, message: `${root} 不是目录`, fix: '传插件源码目录' }];

  /* Some rules are about a profile manifest, not about a plugin: R016 ("profile must not install a
   * second copy of a core package") reads a plugin's own dependencies as if it were a profile. A
   * directory only counts as a profile when its package.json marks it as one. */
  const isProfile = (() => {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
      return Boolean(pkg && pkg.dsh && pkg.dsh.profile) && fs.existsSync(path.join(root, 'cordis.patch.yml'));
    } catch {
      return false;
    }
  })();
  const PROFILE_SCOPED = new Set(['R016']);
  const guarded = rules.filter((rule) => rule?.guard?.pattern && ['source-regex', 'manifest', 'config'].includes(rule.guard.kind))
    .filter((rule) => (!(rule.guard.scope === 'profile' || PROFILE_SCOPED.has(rule.id)) || isProfile));
  if (!guarded.length) return findings;

  const files = walk(root);
  for (const file of files) {
    const rel = path.relative(root, file) || file;
    const extMatch = rel.endsWith('package.json') || rel.endsWith('cordis.patch.yml') ? rel : SOURCE_EXT.test(rel) ? rel : null;
    if (!extMatch) continue;
    let text = '';
    try {
      const size = fs.statSync(file).size;
      if (size > MAX_BYTES) continue;
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const rule of guarded) {
      const { pattern, message, exclude } = rule.guard;
      if (!guardTargets(rule.guard).test(file)) continue;
      if (exclude) {
        let skip = false;
        try {
          skip = new RegExp(exclude, 'i').test(rel) || new RegExp(exclude, 'i').test(text);
        } catch {
          skip = false;
        }
        if (skip) continue;
      }
      let re;
      try {
        re = new RegExp(pattern, 'im');
      } catch {
        continue;
      }
      const m = re.exec(text);
      if (!m) continue;
      findings.push({
        ruleId: rule.id,
        title: rule.title,
        severity: rule.severity ?? 'lint',
        file: rel,
        line: lineOf(text, m.index),
        message: message || rule.cause || rule.title,
        fix: rule.fix || '',
      });
    }
  }
  return findings;
}

export function renderAll(findings, dir) {
  const order = { fatal: 0, boot: 1, lint: 2 };
  const sorted = [...findings].sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3));
  const fatal = sorted.filter((item) => item.severity === 'fatal').length;
  const boot = sorted.filter((item) => item.severity === 'boot').length;
  if (!sorted.length) return `预检通过：${dir} 没有发现会导致崩溃或激活失败的形态。`;
  const lines = [`预检发现 ${sorted.length} 处问题（${dir}）：致命 ${fatal} · 起不来 ${boot} · 建议 ${sorted.length - fatal - boot}`, ''];
  for (const item of sorted.slice(0, 24)) {
    lines.push(`- [${item.severity}] ${item.ruleId} ${item.title} · ${item.file}${item.line ? `:${item.line}` : ''}`);
    if (item.message) lines.push(`  ${item.message}`);
    if (item.fix) lines.push(`  改法：${item.fix}`);
  }
  if (sorted.length > 24) lines.push(`… 还有 ${sorted.length - 24} 处，先修致命项再复查。`);
  if (fatal || boot) lines.push('', '装之前先把 fatal / boot 清零，否则装上去就是一次 harness 崩溃。');
  return lines.join('\n');
}

export function renderFindings(findings, dir) {
  if (!findings.length) return `预检通过：${dir} 没有命中已知崩溃形态。`;
  const lines = [`预检发现 ${findings.length} 处已知崩溃形态（${dir}）：`];
  for (const finding of findings.slice(0, 20)) {
    lines.push(`- [${finding.ruleId}] ${finding.title} · ${finding.file}:${finding.line}`);
    if (finding.message) lines.push(`  ${finding.message}`);
    if (finding.fix) lines.push(`  改法：${finding.fix}`);
  }
  return lines.join('\n');
}

/* ------------------------------------------------------------ structural preflight */

const TOOL_NAME_RE = /^[a-z][a-z0-9_]*$/;

function readText(file) {
  try {
    if (fs.statSync(file).size > MAX_BYTES) return null;
    return fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
  } catch {
    return null;
  }
}

/** Index just past the call that opens at `start` (which points at '('). */
function matchParen(text, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end;
    } else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 1;
    } else if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (!depth) return i;
    }
  }
  return -1;
}

function toolRegistrations(text) {
  const out = [];
  const re = /tools\.register\s*\(/g;
  let m;
  while ((m = re.exec(text))) {
    const open = text.indexOf('(', m.index);
    const close = matchParen(text, open);
    if (close === -1) {
      out.push({ start: m.index, end: text.length, open, close: -1, body: text.slice(m.index), broken: true });
      break;
    }
    out.push({ start: m.index, end: close, open, close, body: text.slice(m.index, close + 1), broken: false });
    re.lastIndex = close + 1;
  }
  return out;
}

/** Bracket matching depth-1 split for `[...]` — the shape a tool array constant is written in. */
function matchBrace(text, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end;
    } else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 1;
    } else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (!depth) return i;
    }
  }
  return -1;
}

function skipSpace(text, index) {
  let i = index;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  return i;
}

const IDENT_TOKEN = /^[A-Za-z_$][\w$]*/;

function objectLiteralAt(text, index) {
  const at = skipSpace(text, index);
  if (text[at] !== '{') return null;
  const close = matchBrace(text, at);
  return close === -1 ? null : { body: text.slice(at, close + 1), start: at, end: close };
}

/** Top-level element spans of an array literal beginning at `index`; null when it is not one. */
function arrayElementsAt(text, index) {
  const at = skipSpace(text, index);
  if (text[at] !== '[') return null;
  const items = [];
  let depth = 0;
  let quote = null;
  let from = at + 1;
  for (let i = at; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 1;
      continue;
    }
    if (ch === '(' || ch === '{' || ch === '[') depth += 1;
    else if (ch === ')' || ch === '}' || ch === ']') {
      depth -= 1;
      if (!depth && ch === ']') {
        const item = text.slice(from, i).trim();
        if (item) items.push({ start: from, end: i });
        return items;
      }
    } else if (ch === ',' && depth === 1) {
      if (text.slice(from, i).trim()) items.push({ start: from, end: i });
      from = i + 1;
    }
  }
  return null;
}

function constInitAt(text, name) {
  const escaped = name.replace(/\$/g, '\\$');
  const re = new RegExp(`(?:^|[^\\w$.])(?:const|let|var)\\s+${escaped}\\s*=\\s*`, 'g');
  let at = null;
  let m;
  while ((m = re.exec(text))) at = m.index + m[0].length;
  return at;
}

/** A `for (const t of TOOLS)` binding has no `const t = ...`; the elements come from the iterable. */
function forOfSourceAt(text, name) {
  const re = new RegExp(`for\\s*\\(\\s*(?:const|let|var)\\s+${name.replace(/\$/g, '\\$')}\\s+of\\s+`, 'g');
  const m = re.exec(text);
  return m ? m.index + m[0].length : null;
}

/**
 * Object literals a single registration ultimately passes to tools.register.
 * Resolves `{...}`, `tools.register(someConst)`, and `for (const t of TOOLS) tools.register(t)`
 * including array/member aliases. `null` means the argument is computed somewhere this checker
 * cannot see (imported value, spread, call result) — in that case the contract is unknowable
 * statically, and guessing is exactly how packaged plugins got 33 false fatals.
 */
function registrationObjects(text, index, depth = 0, seen = new Set()) {
  if (depth > 5) return null;
  const at = skipSpace(text, index);
  const literal = objectLiteralAt(text, at);
  if (literal) return [{ ...literal, wrapped: false }];
  const wrapped = /^with(?:Tool)?Output\s*\(/.exec(text.slice(at, at + 64));
  if (wrapped) {
    const paren = text.indexOf('(', at);
    const close = matchParen(text, paren);
    if (close === -1) return null;
    const inner = registrationObjects(text, paren + 1, depth + 1, seen);
    return inner ? inner.map((item) => ({ ...item, wrapped: true })) : null;
  }
  const array = arrayElementsAt(text, at);
  if (array) {
    const out = [];
    for (const item of array) {
      if (text.slice(item.start, item.end).trim().startsWith('...')) return null;
      const inner = registrationObjects(text, item.start, depth + 1, seen);
      if (!inner) return null;
      out.push(...inner);
    }
    return out.length ? out : null;
  }
  const token = IDENT_TOKEN.exec(text.slice(at, at + 128));
  if (!token) return null;
  const name = token[0];
  if (seen.has(name)) return null;
  seen.add(name);
  const init = constInitAt(text, name);
  if (init != null) {
    const resolved = registrationObjects(text, init, depth + 1, seen);
    if (resolved) return resolved;
  }
  const iterable = forOfSourceAt(text, name);
  if (iterable != null) return registrationObjects(text, iterable, depth + 1, seen);
  return null;
}

function finding(severity, ruleId, title, file, line, message, fix) {
  return { severity, ruleId, title, file, line, message, fix };
}

const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"](\.[^'"]+)['"]/g;

function resolveModuleRel(root, spec) {
  const candidates = [spec, `${spec}.js`, `${spec}.mjs`, `${spec}.cjs`, `${spec}.ts`, `${spec}.tsx`, `${spec}/index.js`, `${spec}/index.mjs`];
  for (const candidate of candidates) {
    const rel = path.normalize(candidate).replace(/^\.\//, '');
    try {
      if (fs.statSync(path.join(root, candidate)).isFile()) return rel;
    } catch {
      /* try the next extension */
    }
  }
  return null;
}

/**
 * Files the loader actually evaluates inside the host process: the package entry, followed
 * through relative imports. Anything outside that set (scripts/, render CLIs, build helpers)
 * runs as its own child process at most, so a `process.exit` there cannot take the host down.
 * `null` means the graph could not be built — callers then keep the old whole-directory behaviour.
 */
/**
 * Client entries the host loads: `exports` subpaths that name a client half, or `pkg.client`.
 * `src/client/*.tsx` helpers are compiled into that entry, so they are not entries themselves.
 */
function clientEntrySet(pkg) {
  const out = new Set();
  const add = (value) => {
    if (typeof value !== 'string') return;
    if (/\.d\.[cm]?ts$/.test(value)) return;
    if (!/^\.\.?\//.test(value)) return;
    out.add(path.normalize(value.replace(/^\.\//, '')));
  };
  const collect = (value) => {
    if (typeof value === 'string') add(value);
    else if (value && typeof value === 'object') for (const inner of Object.values(value)) collect(inner);
  };
  add(pkg?.client);
  const field = pkg?.exports;
  if (field && typeof field === 'object' && !Array.isArray(field)) {
    for (const [key, value] of Object.entries(field)) {
      if (/client|browser|web/i.test(key)) collect(value);
    }
  }
  return out;
}

export function hostModuleSet(root, files, pkg, patchText) {
  const present = new Set(files.map((file) => path.normalize(path.relative(root, file))));
  const roots = new Set();
  const addEntry = (spec) => {
    if (typeof spec !== 'string') return;
    const rel = resolveModuleRel(root, spec.replace(/^\.\//, ''));
    if (rel && present.has(rel)) roots.add(rel);
  };
  for (const key of ['main', 'module']) addEntry(pkg?.[key]);
  const walkExports = (value) => {
    if (typeof value === 'string') addEntry(value);
    else if (value && typeof value === 'object') for (const nested of Object.values(value)) walkExports(nested);
  };
  walkExports(pkg?.exports);
  for (const file of files) {
    const rel = path.normalize(path.relative(root, file));
    if (/^(?:index|main|client|server|plugin)\.(?:mjs|cjs|js|ts)$/.test(rel)) roots.add(rel);
  }
  /* patch rows carry the runtime module path next to id/name in some bundles */
  for (const m of (patchText || '').matchAll(/^\s*(?:main|path|entry):\s*['"]?([^\s'"#]+)['"]?\s*$/gm)) addEntry(m[1]);
  if (!roots.size) return null;
  const reachable = new Set();
  const queue = [...roots];
  while (queue.length) {
    const rel = queue.pop();
    if (reachable.has(rel)) continue;
    reachable.add(rel);
    const text = readText(path.join(root, rel));
    if (text == null) continue;
    for (const m of text.matchAll(RELATIVE_IMPORT)) {
      const target = resolveModuleRel(root, path.posix.join(path.posix.dirname(rel.split(path.sep).join('/')), m[1]));
      if (target && present.has(target) && !reachable.has(target)) queue.push(target);
    }
  }
  return reachable;
}

/** Blank out comments, string literals and regex literals so pattern checks do not fire on
 *  the text of the check itself (or on a message that merely mentions `__dirname`). */
export function startsRegex(text, index) {
  for (let i = index - 1; i >= 0; i -= 1) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') continue;
    if (c === ')' || c === ']' || c === '}' || c === '.' || /[A-Za-z0-9_$]/.test(c)) return false;
    return true;
  }
  return true;
}

/** A throw is module-level only when it sits at brace depth 0; `try { ... } catch` inside apply() is fine. */
export function topLevelThrow(text) {
  const lines = text.split('\n');
  let depth = 0;
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at];
    if (depth === 0 && /^\s*(?:export\s+)?(?:async\s+)?throw\b/.test(line)) return { line: at + 1, text: line.trim() };
    for (const ch of line) {
      if (ch === '{') depth += 1;
      else if (ch === '}') depth = Math.max(0, depth - 1);
    }
  }
  return null;
}

export function topLevelAwait(text) {
  const lines = text.split('\n');
  let depth = 0;
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at];
    if (depth === 0) {
      const statement = /^(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*=\s*await\b|^(?:export\s+)?await\b/.test(line);
      const notInFunction = !/=>/.test(line) && !/for\s+await\b/.test(line) && !/\bfunction\b/.test(line);
      if (statement && notInFunction) return { line: at + 1 };
    }
    for (const ch of line) {
      if (ch === '{') depth += 1;
      else if (ch === '}') depth = Math.max(0, depth - 1);
    }
  }
  return null;
}

function stripNoise(text) {
  const out = text.split('');
  let quote = null;
  let inLine = false;
  let inBlock = false;
  const blank = (from, to) => {
    for (let i = from; i < to && i < out.length; i += 1) if (out[i] !== '\n') out[i] = ' ';
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inLine) {
      if (ch === '\n') inLine = false;
      blank(i, i + 1);
      continue;
    }
    if (inBlock) {
      if (ch === '*' && next === '/') {
        blank(i, i + 2);
        i += 1;
        inBlock = false;
      } else blank(i, i + 1);
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        blank(i, i + 2);
        i += 1;
        continue;
      }
      blank(i, i + 1);
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLine = true;
      blank(i, i + 2);
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlock = true;
      blank(i, i + 2);
      i += 1;
      continue;
    }
    if (ch === '/' && startsRegex(text, i)) {
      let j = i + 1;
      let inClass = false;
      for (; j < text.length; j += 1) {
        const c = text[j];
        if (c === '\\') { j += 1; continue; }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) break;
        else if (c === '\n') break;
      }
      blank(i, j + 1);
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      blank(i, i + 1);
      continue;
    }
  }
  return out.join('');
}

/**
 * One child checks every candidate file at once: `node --check` per file costs ~22 ms of
 * process spawn each, which dominates preflight on a profile with 20 entries. The child
 * parses each file with vm.SourceTextModule (ESM) or vm.Script (CJS); nothing is executed.
 * Results are cached by (path, mtimeMs, size) so a repeated preflight is free.
 */
const SYNTAX_CACHE = new Map();
const SYNTAX_CACHE_MAX = 512;
const SYNTAX_HELPER = String.raw`
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const files = JSON.parse(fs.readFileSync(0, 'utf8'));
const isEsm = (file) => {
  if (/\.m[jt]s$/.test(file)) return true;
  if (/\.c[jt]s$/.test(file)) return false;
  let dir = path.dirname(file);
  for (let i = 0; i < 8; i += 1) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      return pkg && pkg.type === 'module';
    } catch {}
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return false;
};
const out = [];
for (const item of files) {
  const file = typeof item === 'string' ? item : item.file;
  let error = null;
  try {
    const raw = typeof item === 'string' ? fs.readFileSync(file, 'utf8') : item.text;
    /* node --check ignores a shebang; the vm parsers do not */
    const text = raw.charCodeAt(0) === 35 && raw.charCodeAt(1) === 33 ? raw.replace(/^#![^\n]*/, '') : raw;
    if (isEsm(file)) new vm.SourceTextModule(text, { identifier: file });
    else new vm.Script(text, { filename: file });
  } catch (caught) {
    error = caught;
  }
  if (!error) { out.push({ file, ok: true }); continue; }
  /* a parse error's vm stack points at node internals, not the source line */
  out.push({ file, ok: false, message: String(error && error.message || error), line: 0 });
}
process.stdout.write(JSON.stringify(out));
`;
/** state of the last syntax sweep; the runtime reads it so it never claims a check it did not finish */
let syntaxStatus = { checked: 0, cached: 0, unchecked: 0, budgetHit: false };

export function lastSyntaxStatus() {
  return { ...syntaxStatus };
}

/**
 * Syntax-check one in-memory file without writing it to disk (the write guard's P013).
 * Returns `{ message, line }` for a broken file and null for a legal one; fails open.
 */
export function syntaxErrorFor(file, text) {
  try {
    const child = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '-e', SYNTAX_HELPER], {
      input: JSON.stringify([{ file: String(file), text: String(text) }]),
      encoding: 'utf8',
      timeout: 2000,
      maxBuffer: 1024 * 1024,
    });
    const parsed = JSON.parse(String(child.stdout || '[]'));
    const result = Array.isArray(parsed) ? parsed[0] : null;
    if (!result || result.ok) return null;
    /* the vm error stack carries no source line for parse errors; omitting it beats a wrong one */
    return { message: String(result.message || '语法检查失败'), line: 0 };
  } catch {
    return null;
  }
}

function syntaxFindings(root, relFiles, options = {}) {
  const findings = [];
  const budgetMs = Number.isFinite(options.budgetMs) ? options.budgetMs : 0;
  const started = Date.now();
  const pending = [];
  const seen = new Set();
  for (const rel of relFiles) {
    const file = path.join(root, rel);
    if (seen.has(file)) continue;
    seen.add(file);
    let stat = null;
    try { stat = fs.statSync(file); } catch { continue; }
    const key = `${file}|${stat.mtimeMs}|${stat.size}`;
    const cached = SYNTAX_CACHE.get(key);
    if (cached === null) continue;
    if (cached) { findings.push({ ...cached }); continue; }
    pending.push({ file, rel, key });
  }

  const unchecked = [];
  if (pending.length) {
    const remaining = budgetMs ? budgetMs - (Date.now() - started) : 0;
    if (budgetMs && remaining <= 10) {
      for (const item of pending) unchecked.push(item.rel);
    } else {
      const child = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '-e', SYNTAX_HELPER], {
        input: JSON.stringify(pending.map((item) => item.file)),
        encoding: 'utf8',
        timeout: budgetMs ? Math.min(2000, remaining) : 8000,
        maxBuffer: 4 * 1024 * 1024,
      });
      let parsed = null;
      try { parsed = JSON.parse(String(child.stdout || '')); } catch { parsed = null; }
      if (!Array.isArray(parsed)) {
        for (const item of pending) unchecked.push(item.rel);
      } else {
        const byFile = new Map(parsed.map((entry) => [entry.file, entry]));
        for (const item of pending) {
          const result = byFile.get(item.file);
          if (!result) { unchecked.push(item.rel); continue; }
          if (result.ok) {
            SYNTAX_CACHE.delete(item.key);
            SYNTAX_CACHE.set(item.key, null);
            if (SYNTAX_CACHE.size > SYNTAX_CACHE_MAX) SYNTAX_CACHE.delete(SYNTAX_CACHE.keys().next().value);
            continue;
          }
          /* vm gives no source line for a parse error; one --check on the broken file gives it */
          let line = Number(result.line) || 0;
          let message = String(result.message || '语法检查失败').split('\n')[0];
          if (!line) {
            const exact = spawnSync(process.execPath, ['--check', item.file], { encoding: 'utf8', timeout: 2000 });
            const stderr = String(exact.stderr || '');
            const lineMatch = /:(\d+)\n/.exec(stderr);
            if (lineMatch) line = Number(lineMatch[1]);
            const better = stderr.split('\n').find((text) => /error/i.test(text))?.trim();
            if (better) message = better;
          }
          const finding_ = finding('boot', 'P013', '文件语法不合法（装上去必然激活失败）', item.rel, line, message, '先修好语法再写进 live 插件');
          SYNTAX_CACHE.set(item.key, finding_);
          if (SYNTAX_CACHE.size > SYNTAX_CACHE_MAX) SYNTAX_CACHE.delete(SYNTAX_CACHE.keys().next().value);
          findings.push({ ...finding_ });
        }
      }
    }
  }

  syntaxStatus = {
    checked: pending.length - unchecked.length,
    cached: relFiles.length - pending.length,
    unchecked: unchecked.length,
    budgetHit: unchecked.length > 0 || (budgetMs > 0 && Date.now() - started > budgetMs),
  };
  return findings;
}

/** package.json / cordis.patch.yml / entry wiring, checked the way the loader checks it. */
export function preflight(dir, options = {}) {
  const root = path.resolve(dir);
  const findings = [];
  const pkgFile = path.join(root, 'package.json');
  const pkgText = readText(pkgFile);
  if (!pkgText) return [finding('fatal', 'P001', '缺少 package.json', 'package.json', 0, `${root} 下没有可读的 package.json`, '插件必须有 package.json')];
  let pkg;
  try {
    pkg = JSON.parse(pkgText);
  } catch (error) {
    return [finding('fatal', 'P001', 'package.json 解析失败', 'package.json', 1, String(error?.message || error), '修好 JSON 语法再装')];
  }

  /* --- manifest --- */
  if (!pkg.name) findings.push(finding('fatal', 'P002', 'package.json 缺 name', 'package.json', 0, 'loader 按 name 认插件', '补 "name"'));
  if (!pkg.version) findings.push(finding('lint', 'P003', 'package.json 缺 version', 'package.json', 0, '安装与升级要靠 version 比对', '补 "version"'));
  const filesField = Array.isArray(pkg.files) ? pkg.files : null;
  if (filesField && !filesField.includes('lib') && !filesField.includes('dist')) {
    /* informational only: files is a publish whitelist, not an install requirement */
  }

  const exportEntries = [];
  if (pkg.exports && typeof pkg.exports === 'object') {
    for (const [key, value] of Object.entries(pkg.exports)) {
      const target = typeof value === 'string' ? value : value?.import || value?.default || null;
      if (typeof target === 'string' && !target.includes('*') && !target.startsWith('node:')) exportEntries.push([`.${key === '.' ? '' : key}`, target]);
    }
  }
  const mainEntry = typeof pkg.main === 'string' ? pkg.main : null;
  if (mainEntry && !fs.existsSync(path.join(root, mainEntry))) findings.push(finding('fatal', 'P005', 'main 指向的文件不存在', 'package.json', 0, `main = ${mainEntry}`, '改 main 或补文件'));
  for (const [key, target] of exportEntries) {
    const file = path.join(root, target);
    if (!fs.existsSync(file)) findings.push(finding('boot', 'P006', `exports["${key}"] 指向的文件不存在`, 'package.json', 0, `${key} → ${target}`, '补上文件或删掉这条 exports'));
  }

  /* --- bundle patch --- */
  const bundle = pkg.dsh?.bundle;
  const patchRel = typeof bundle === 'string' ? bundle : bundle?.patch || bundle?.file || null;
  if (bundle && !patchRel) findings.push(finding('boot', 'P007', 'dsh.bundle 没写 patch 文件', 'package.json', 0, 'dsh.bundle 需要一个 patch 路径', '写 "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }'));
  let patchText = null;
  if (patchRel) {
    const patchFile = path.join(root, patchRel);
    patchText = readText(patchFile);
    if (patchText == null) findings.push(finding('boot', 'P008', 'cordis.patch.yml 不存在', 'package.json', 0, `dsh.bundle 指向 ${patchRel}`, '补 cordis.patch.yml'));
  } else if (fs.existsSync(path.join(root, 'cordis.patch.yml'))) {
    patchText = readText(path.join(root, 'cordis.patch.yml'));
  }
  if (patchText != null) {
    const ids = new Map();
    patchText.split('\n').forEach((line, index) => {
      const idMatch = /^\s*-\s*(?:id:\s*)([^\s#]+)/.exec(line);
      if (idMatch) {
        const id = idMatch[1];
        if (ids.has(id)) findings.push(finding('fatal', 'P009', 'patch 里同一个 id 出现两次', 'cordis.patch.yml', index + 1, `id "${id}" 重复（第一次在第 ${ids.get(id)} 行）`, '同一个 id 只留一行；要叠加就合并 config'));
        else ids.set(id, index + 1);
      }
      if (/^\s*-\s*insert:\s*$/.test(line)) {
        /* insert rows are positional groups; nothing to verify beyond YAML shape */
      }
    });
    const patchNames = [...patchText.matchAll(/^\s*name:\s*(['"]?)([^\s#'"]+)\1/gm)].map((m) => m[2]);
    /* A bundle patch rows point at plugins the *host* mounts; host-shipped ones are not in the
     * bundle's own dependencies and npm would not install them there anyway. */
    const bundlePatch = Boolean(pkg?.dsh?.bundle?.patch);
    for (const name of patchNames) {
      const known = name === pkg.name || Boolean(pkg.dependencies?.[name] || pkg.devDependencies?.[name] || pkg.peerDependencies?.[name]);
      if (!known && bundlePatch) findings.push(finding('lint', 'P010', 'patch 引用的包不在本包依赖里', 'cordis.patch.yml', 0, `name: ${name} 由宿主或 profile 提供`, `bundle 里引用的插件由装它的 profile 解析，确认宿主里有这个包`));
      else if (!known) findings.push(finding('boot', 'P010', 'patch 引用了没有声明的包', 'cordis.patch.yml', 0, `name: ${name} 不在依赖里`, `把它加进 dependencies，或确认包名`));
    }
    if (/^\s*-\s*id:\s*$\s*$/m.test(patchText) || /^\s*id:\s*$/m.test(patchText)) findings.push(finding('lint', 'P011', 'patch 里有空 id', 'cordis.patch.yml', 0, 'id 为空的行会被 loader 忽略或报错', '删掉或填 id'));
    if (/\t/.test(patchText)) findings.push(finding('lint', 'P012', 'patch 里用了 tab 缩进', 'cordis.patch.yml', 0, 'YAML 不接受 tab 缩进', '改成空格'));
  }

  /* --- source files --- */
  const files = walk(root).filter((file) => SOURCE_EXT.test(file));
  const entryFiles = files
    .map((file) => path.relative(root, file))
    /* A nested `src/.../index.ts` is transpiled before it ships and never loaded as-is, so only
     * plain JS nested modules are syntax-checked; the root entry may legitimately still be TS. */
    .filter((rel) => /^(?:index|main|client|server|plugin)\.(?:mjs|cjs|js|ts)$/.test(rel) || (/(?:^|[/\\])(?:index|main|client|server|plugin)\.(?:mjs|cjs|js|jsx)$/.test(rel)) || exportEntries.some(([, target]) => path.normalize(target).replace(/^\.\//, '') === rel))
    .slice(0, 20);
  findings.push(...syntaxFindings(root, entryFiles, options));

  const toolNames = new Map();
  const hostSet = hostModuleSet(root, files, pkg, patchText);
  const clientEntries = clientEntrySet(pkg);
  /* Services a plugin declares via inject=[...] are legal to touch; reading them is not a fallback bug. */
  const injected = new Set();
  for (const file of files) {
    const raw = readText(file);
    if (raw == null) continue;
    for (const m of raw.matchAll(/inject\s*[=:]\s*\[([^\]]*)\]/g)) {
      for (const q of m[1].matchAll(/['"`]([\w.-]+)['"`]/g)) injected.add(q[1]);
    }
  }
  for (const m of (patchText || '').matchAll(/inject\s*:\s*\[([^\]]*)\]/g)) {
    for (const q of m[1].matchAll(/['"`]?([\w.-]+)['"`]?/g)) if (q[1] && q[1] !== 'true') injected.add(q[1]);
  }
  for (const file of files) {
    const rel = path.relative(root, file) || file;
    const raw = readText(file);
    if (raw == null) continue;
    const text = stripNoise(raw);
    /* P020 asks whether the *declared* client entry exports an activation hook; a compiled
     * bundle (`__ModuleLoader__.load`) is a factory already, and helper modules inside
     * `src/client/` are compiled into the entry rather than loaded on their own. */
    const isClient = clientEntries.size
      ? clientEntries.has(path.normalize(rel)) && !/__ModuleLoader__\s*\.\s*load/.test(text)
      : /^client\.(?:mjs|cjs|js|jsx|ts|tsx)$/.test(rel);
    /* Only modules the loader evaluates inside the host can crash it; a shebang script is a CLI. */
    const reachable = hostSet == null
      ? !/^(?:scripts|bin|tools|examples|skill[/\\]scripts)[/\\]/.test(rel)
      : hostSet.has(path.normalize(rel));
    const pluginLoaded = reachable && !/^#!/.test(raw.slice(0, 400).trimStart());

    if (NON_ACTIVATION.test(rel)) continue;

    const topThrow = topLevelThrow(text);
    if (pluginLoaded && topThrow) {
      findings.push(finding('boot', 'P014', '模块顶层有 throw', rel, topThrow.line, '顶层抛错会让整个插件激活失败', '挪进 apply() 或包 try/catch'));
    }
    const topAwait = topLevelAwait(text);
    if (pluginLoaded && topAwait) {
      findings.push(finding('boot', 'P015', '模块顶层有裸 await', rel, topAwait.line, '`type: module` 顶层 await 会拖住 loader 并让激活顺序不可预测', '挪进 apply() 里的异步初始化'));
    }
    /* createRequire() is the sanctioned way to keep a require in ESM, including a local `require` binding. */
    const bareRequire = /\brequire\s*\(/.exec(text);
    const hasCreateRequire = /\bcreateRequire\s*\(|(?:const|let|var)\s+require\s*=/.test(text);
    if (bareRequire && !hasCreateRequire && /(^|\n)\s*import\s/.test(text)) {
      findings.push(finding('fatal', 'P016', 'ESM 文件里用了 require', rel, lineOf(text, bareRequire.index), 'ESM 没有 require', '改成 import 或 createRequire'));
    }
    if (/\b__dirname\b|\b__filename\b/.test(text) && /(^|\n)\s*import\s/.test(text)) {
      findings.push(finding('fatal', 'P017', 'ESM 文件里用了 __dirname/__filename', rel, lineOf(text, text.search(/__dirname|__filename/)), 'ESM 里这两个不存在', '用 import.meta.url + fileURLToPath'));
    }
    if (pluginLoaded && /process\.exit\s*\(/.test(text)) {
      findings.push(finding('fatal', 'P018', '插件调用了 process.exit', rel, lineOf(text, text.search(/process\.exit\s*\(/)), '插件退出会带走整个宿主进程', '交给宿主退出，不要在插件里 exit'));
    }
    if (pluginLoaded && /process\.on\s*\(\s*['"](?:exit|SIGTERM|SIGINT)['"]/.test(text)) {
      findings.push(finding('fatal', 'P019', '插件接管了宿主退出信号', rel, lineOf(text, text.search(/process\.on\s*\(\s*['"](?:exit|SIGTERM|SIGINT)/)), '抢退出信号会和宿主的清理打架', '用 ctx.effect 的 disposer 做清理'));
    }
    if (isClient && !/(?:^|\n)\s*(?:export\s+)?(?:async\s+)?function\s+(?:apply|activate)\b/.test(text) && !/(?:^|\n)\s*(?:apply|activate)\s*\(/.test(text) && !/ctx\.effect\s*\(/.test(text)) {
      findings.push(finding('boot', 'P020', 'client 入口没有 apply/activate', rel, 1, 'client 插件没导出激活入口时 boot 会整体失败', '导出 apply(ctx) 或在 ctx.effect 里注册'));
    }

    /* tools.register contract — judge only the object shape this file actually shows */
    for (const call of pluginLoaded ? toolRegistrations(text) : []) {
      const line = lineOf(text, call.start);
      if (call.broken) {
        findings.push(finding('fatal', 'P021', 'tools.register 调用没闭合', rel, line, '括号没配对，loader 读到的是残缺对象', '补全括号'));
        continue;
      }
      /* match against the raw text: stripNoise blanks string literals, and `name` is one */
      const objects = registrationObjects(raw, call.open + 1);
      /* A computed argument (imported value, spread, call result) hides the real contract —
         report nothing instead of inventing "missing name/output/execute" for it. */
      if (!objects) continue;
      for (const object of objects) {
        const body = object.body;
        const at = lineOf(text, object.start);
        /* `...definition` re-exports the fields from somewhere else: absent here is not absent. */
        const hidden = /\.\.\./.test(body);
        const nameMatch = /name\s*:\s*['"`]([^'"`]+)['"`]/.exec(body);
        const name = nameMatch ? nameMatch[1] : null;
        if (!name && !hidden) findings.push(finding('fatal', 'P022', 'tools.register 缺 name', rel, at, '工具有 name 才能在 listTools 里出现', '补 name'));
        else {
          if (!TOOL_NAME_RE.test(name)) findings.push(finding('lint', 'P023', '工具名不合规范', rel, at, `${name} 应为小写+下划线`, '改名'));
          if (toolNames.has(name)) findings.push(finding('fatal', 'P024', '工具名重复', rel, at, `${name} 已在 ${toolNames.get(name)} 注册过`, '同一名字只能注册一次'));
          else toolNames.set(name, `${rel}:${at}`);
        }
        const hasOutput = object.wrapped || /\boutput\s*:/.test(body) || /\.\.\./.test(body);
        if (!hasOutput) findings.push(finding('fatal', 'P025', '工具没声明 output', rel, at, `工具 ${name || '(无名)'} 缺 output { schema, render }，激活会抛 TypeError`, '加 output: { schema, render: (_args, value) => [...] }'));
        else if (/\boutput\s*:/.test(body)) {
          if (!/\bschema\s*:/.test(body)) findings.push(finding('fatal', 'P026', 'output 缺 schema', rel, at, 'output.schema 是必填', '补 schema: { type: "object", properties: {...} }'));
          if (!/\brender\s*:/.test(body)) findings.push(finding('fatal', 'P027', 'output 缺 render', rel, at, 'output.render 是必填函数', '补 render: (_args, value) => [{ type: "text", text }]'));
        }
        if (!hidden && !/\bparameters\s*:/.test(body)) findings.push(finding('lint', 'P028', '工具没声明 parameters', rel, at, `工具 ${name || '(无名)'} 缺参数 schema，模型看不到入参`, '补 parameters: { type: "object", properties: {...} }'));
        if (!hidden && !/\bexecute\s*:/.test(body) && !/\bhandler\s*:/.test(body)) findings.push(finding('fatal', 'P029', '工具没有 execute', rel, at, `工具 ${name || '(无名)'} 没有可调用的实现`, '补 execute: async (args) => ...'));
      }
    }

    /* services: plain property reads throw on undeclared services */
    const serviceReads = pluginLoaded ? [...text.matchAll(/ctx\.([a-z][A-Za-z0-9_]*)\b(?!\s*\))/g)]
      .map((m) => m[1])
      .filter((key) => !['effect', 'get', 'set', 'on', 'off', 'emit', 'inject', 'logger', 'root', 'scope', 'plugin', 'dispose', 'start', 'stop', 'emitEvent', 'slots'].includes(key) && !injected.has(key))
      : [];
    if (serviceReads.length && !/try\s*\{/.test(text) && !/ctx\.get\s*\(/.test(text)) {
      findings.push(finding('boot', 'P030', '直接读 ctx 服务但没有兜底', rel, 1, `读了 ${[...new Set(serviceReads)].slice(0, 3).join('、')}；服务未声明时读取会抛错`, '用 try/catch 或 ctx.get(name) 读服务'));
    }
  }

  /* locale files must stay flat */
  for (const file of walk(root).filter((f) => /(?:^|[/\\])locale[/\\].*\.json$/.test(f))) {
    const text = readText(file);
    if (text == null) continue;
    try {
      const doc = JSON.parse(text);
      const nested = Object.values(doc).filter((value) => value && typeof value === 'object');
      if (nested.length) findings.push(finding('lint', 'P031', 'locale 用了嵌套 key', path.relative(root, file) || file, 1, '宿主按扁平 key 取值（"meta.title"）', '改成扁平 key'));
    } catch (error) {
      findings.push(finding('boot', 'P032', 'locale JSON 解析失败', path.relative(root, file) || file, 1, String(error?.message || error), '修 JSON'));
    }
  }

  /* hardcoded machine paths in config */
  if (patchText && /(?:^|\s)(?:~\/|\/(?:Users|home)\/[^\s"']+)/m.test(patchText)) {
    findings.push(finding('lint', 'P033', 'patch 里写死了本机绝对路径', 'cordis.patch.yml', 0, '换机器/换用户就失效', '改成 ${DSH_HOME} 或相对路径'));
  }
  return findings;
}
