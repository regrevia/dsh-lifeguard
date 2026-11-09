import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { preflight } from '../guard.mjs';
import { inspectText, judgeDir } from '../lib/judge.mjs';

function plugin(files, pkg = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-static-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'fixture', version: '1.0.0', type: 'module', main: './index.js',
    exports: { '.': './index.js' }, ...pkg,
  }));
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), body);
  }
  return dir;
}

const ids = (dir) => preflight(dir).map((item) => item.ruleId);
const blocking = (dir) => preflight(dir).filter((item) => item.severity === 'fatal' || item.severity === 'boot');

const TOOL = `
export const libraryTool = {
  name: 'library_lookup',
  parameters: { type: 'object', properties: {} },
  output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
  execute: async () => ({}),
};
`;

test('数组注册的工具不再被当成缺 name/output/execute', () => {
  const dir = plugin({
    'index.js': [
      "export const name = 'fixture';",
      "export const inject = ['tools'];",
      "export async function apply(ctx) {",
      "  const { registerAll } = await import('./lib/tools.js');",
      '  registerAll(ctx);',
      '}',
    ].join('\n'),
    'lib/tools.js': `${TOOL}
export const voiceTool = {
  name: 'voice_speak',
  parameters: { type: 'object', properties: {} },
  output: { schema: { type: 'object' }, render: () => [{ type: 'text', text: 'ok' }] },
  execute: async () => ({}),
};
export const TOOLS = [libraryTool, voiceTool];
export function registerAll(ctx) {
  for (const tool of TOOLS) ctx.effect(() => ctx.tools.register(tool));
}
`,
  });
  assert.deepEqual(blocking(dir).map((item) => item.ruleId), []);
});

test('withOutput(...) 包起来的注册照旧通过', () => {
  const dir = plugin({
    'index.js': [
      "export const name = 'fixture';",
      "export const inject = ['tools'];",
      'export function apply(ctx) {',
      '  ctx.tools.register(withOutput({',
      "    name: 'echo',",
      '    parameters: { type: "object", properties: {} },',
      '    execute: async () => ({}),',
      '  }));',
      '}',
    ].join('\n'),
  });
  assert.ok(!ids(dir).includes('P025'));
});

test('脚本目录里的 process.exit 不是宿主崩溃风险', () => {
  const dir = plugin({
    'index.js': "export function apply() {}\nexport const name = 'fixture';\n",
    'scripts/render.mjs': '#!/usr/bin/env node\nprocess.exit(1);\n',
    'skill/scripts/render-cli.mjs': "#!/usr/bin/env node\nprocess.on('SIGINT', () => process.exit(130));\n",
  });
  assert.deepEqual(blocking(dir).map((item) => item.ruleId), []);
});

test('打包进来的 skill 渲染脚本，写前守卫也不报 P018', () => {
  assert.equal(inspectText('#!/usr/bin/env node\nprocess.exit(1);\n', '/p/skill/scripts/render-cli.mjs'), null);
  assert.equal(inspectText('process.exit(0);\n', '/p/scripts/build.mjs'), null);
});

test('宿主入口可达模块里的 process.exit 仍然致命', () => {
  const dir = plugin({
    'index.js': "import './lib/boot.js';\nexport function apply() {}\nexport const name = 'fixture';\n",
    'lib/boot.js': 'process.exit(0);\n',
  });
  assert.ok(blocking(dir).some((item) => item.ruleId === 'P018'));
});

test('真缺 output 的注册仍然致命', () => {
  const dir = plugin({
    'index.js': [
      "export const name = 'fixture';",
      "export const inject = ['tools'];",
      'export function apply(ctx) {',
      "  ctx.tools.register({ name: 'no_output', parameters: {}, execute: async () => ({}) });",
      '}',
    ].join('\n'),
  });
  assert.ok(blocking(dir).some((item) => item.ruleId === 'P025'));
});

test('静态看不见的参数不猜结论', () => {
  const dir = plugin({
    'index.js': [
      "import { makeTool } from './lib/make.js';",
      "export const name = 'fixture';",
      "export const inject = ['tools'];",
      'export function apply(ctx) {',
      '  ctx.tools.register(makeTool());',
      '}',
    ].join('\n'),
    'lib/make.js': 'export const makeTool = () => ({});\n',
  });
  assert.deepEqual(blocking(dir).map((item) => item.ruleId), []);
});

test('数组里两个同名工具仍然报重复', () => {
  const dir = plugin({
    'index.js': [
      "export const name = 'fixture';",
      "export const inject = ['tools'];",
      'export function apply(ctx) {',
      "  const a = { name: 'dup', parameters: {}, output: { schema: {}, render: () => [] }, execute: async () => ({}) };",
      "  const b = { name: 'dup', parameters: {}, output: { schema: {}, render: () => [] }, execute: async () => ({}) };",
      '  for (const tool of [a, b]) ctx.tools.register(tool);',
      '}',
    ].join('\n'),
  });
  assert.ok(blocking(dir).some((item) => item.ruleId === 'P024'));
});

test('对象由 ...spread 拼出来的注册点不再报缺字段', () => {
  const dir = plugin({
    'index.js': [
      "export const name = 'fixture';",
      "export const inject = ['tools'];",
      "const definition = { name: 'spread_tool', parameters: {}, output: { schema: {}, render: () => [] } };",
      'export function apply(ctx) {',
      '  const scoped = { ...definition, execute: async () => ({}) };',
      '  ctx.tools.register(scoped);',
      '}',
    ].join('\n'),
  });
  assert.deepEqual(blocking(dir).map((item) => item.ruleId), []);
});

test('自带 package.json 的嵌套子应用按自己的模块类型判，不套宿主的 ESM 规则', () => {
  const dir = plugin({
    'index.js': 'export function apply() {}\n',
    'runtime/app/package.json': JSON.stringify({ name: 'electron-app', main: 'main.js' }),
    'runtime/app/main.js': "const { app } = require('electron');\napp.whenReady();\n",
  });
  assert.deepEqual(ids(dir).filter((id) => id === 'P016' || id === 'P017'), []);
});

test('方法体里的 await 不算顶层 await', () => {
  const file = '/p/limit-scope.js';
  const text = [
    'export function limitContext(ctx, provider) {',
    '  return provider.on("call", async () => {',
    '    const resolved = await next();',
    '    return resolved;',
    '  });',
    '}',
  ].join('\n');
  assert.equal(inspectText(text, file, { rel: 'limit-scope.js' }), null);
});

test('列 0 的顶层 await 仍然拦住', () => {
  const found = inspectText('const provider = await import("./p.js");\n', '/p/index.js', { rel: 'index.js' });
  assert.equal(found?.ruleId, 'P015');
});

test('bench / acceptance / skills 里的脚本是子进程，不套宿主进程规则', () => {
  const dir = plugin({
    'index.js': 'export function apply() {}\n',
    'bench/setup.mjs': 'const mod = await import("./mod.mjs");\nprocess.exit(0);\n',
    'acceptance/run.mjs': 'await main();\n',
    'skills/render.mjs': 'await print();\n',
  });
  const hit = blocking(dir).filter((item) => /^(?:P0(?:14|15|18|19))$/.test(item.ruleId));
  assert.deepEqual(hit.map((item) => item.ruleId), []);
});


test('宿主不加载的根级验收脚本：顶层 await 与 process.exit 不算崩溃', () => {
  const dir = plugin({
    'index.js': "export const name = 'fixture';\nexport function apply() {}\n",
    'e2e.mjs': "#!/usr/bin/env node\nconst r = await fetch('http://127.0.0.1:1/state');\nif (!r.ok) process.exit(1);\n",
    'tts/check.mjs': "const body = await fetch('http://127.0.0.1:1/tts');\nprocess.on('SIGINT', () => process.exit(0));\n",
  });
  const hostile = new Set(['P014', 'P015', 'P018', 'P019']);
  assert.deepEqual(judgeDir(dir).map((item) => item.ruleId).filter((id) => hostile.has(id)), []);
  assert.deepEqual(preflight(dir).map((item) => item.ruleId).filter((id) => hostile.has(id)), []);
});

test('宿主真正加载的入口仍有顶层裸 await', () => {
  const dir = plugin({ 'index.js': "await Promise.resolve();\nexport const name = 'fixture';\n" });
  const found = blocking(dir).filter((item) => item.ruleId === 'P015');
  assert.equal(found.length, 1);
  assert.ok(judgeDir(dir).some((item) => item.ruleId === 'P015'));
});

test('.cjs 永远按 CommonJS 判，不因上层 type: module 报 P016', () => {
  const dir = plugin({
    'index.js': "export const name = 'fixture';\n",
    'launch.cjs': "const z = require('node:zlib');\nmodule.exports = z;\n",
  });
  assert.equal(preflight(dir).filter((item) => item.ruleId === 'P016').length, 0);
  assert.equal(judgeDir(dir).filter((item) => item.ruleId === 'P016').length, 0);
});

test('bundle 的 patch 引用宿主包只给 lint，不挡安装', () => {
  const dir = plugin({
    'index.js': "export const name = 'fixture';\n",
    'cordis.patch.yml': "- insert:\n    - id: envoy-mcp\n      name: '@deepseek-ai/dsh-mcp-client'\n      config: {}\n",
  }, { dsh: { bundle: { patch: './cordis.patch.yml' } } });
  const fromGuard = preflight(dir).filter((item) => item.ruleId === 'P010');
  assert.equal(fromGuard.length, 1);
  assert.equal(fromGuard[0].severity, 'lint');
  assert.equal(judgeDir(dir).filter((item) => item.ruleId === 'P010').length, 0);
});
