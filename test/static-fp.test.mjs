import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { preflight } from '../guard.mjs';
import { inspectText } from '../lib/judge.mjs';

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
