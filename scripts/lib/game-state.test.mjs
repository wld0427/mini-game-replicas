#!/usr/bin/env node
/**
 * game-state 自测 —— **坏样本自证**
 *
 * 2026-12-02 新增了「已立项未实现」与「已交付已冻结」两个状态。
 * 本测试证明：分类逻辑**抓得住该抓的**，不会把该拦的放过去。
 *
 * 用法：node --test scripts/lib/game-state.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { classifyGame, parseTrackerStates } from './game-state.mjs';

async function makeGame(files) {
  const dir = await mkdtemp(path.join(tmpdir(), 'gs-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content, 'utf8');
  }
  return dir;
}

test('只有 docs（已立项未实现）→ planned', async () => {
  const dir = await makeGame({
    'docs/proposal.md': '# p',
    'docs/design.md': '# d',
    'docs/plan.md': '# pl',
  });
  try {
    const st = await classifyGame(dir);
    assert.equal(st.state, 'planned');
    assert.ok(st.reason && st.reason.length > 0, '必须给出跳过原因，不能静默跳过');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('有 assets/app.js → implemented', async () => {
  const dir = await makeGame({ 'assets/app.js': '// x', 'docs/proposal.md': '# p' });
  try {
    assert.equal((await classifyGame(dir)).state, 'implemented');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('只有 src/logic.js（无 app.js）也算 implemented —— 不能漏判', async () => {
  const dir = await makeGame({ 'src/logic.js': 'export const a = 1;' });
  try {
    assert.equal((await classifyGame(dir)).state, 'implemented');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('空目录 → planned（不是 implemented）', async () => {
  const dir = await makeGame({});
  try {
    assert.equal((await classifyGame(dir)).state, 'planned');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('TRACKER：「已交付（已冻结）」进 frozen，且**不进** delivered', () => {
  const tracker = [
    '| 1 | A | x | y | `games/a/` | ✅ | ✅ | ✅ | — | 已交付（已冻结） |',
    '| 2 | B | x | y | `games/b/` | ✅ | ✅ | ✅ | — | 已交付 |',
    '| 3 | C | x | y | `games/c/` | ✅ 已过 | ✅ 已过 | ✅ 已过 | — | **待实现** |',
  ].join('\n');
  const { registered, delivered, frozen } = parseTrackerStates(tracker);
  assert.equal(registered.size, 3);
  assert.ok(frozen.has('a'), 'a 应进 frozen');
  assert.ok(!delivered.has('a'), '冻结项目**不能**同时算在役已交付 —— 否则旧游戏会卡住新工作');
  assert.ok(delivered.has('b'), 'b 应进 delivered');
  assert.ok(!frozen.has('b'));
  assert.ok(!delivered.has('c'), '待实现的项目不算已交付');
  assert.ok(!frozen.has('c'));
});

test('TRACKER：没有 games/ 路径的行不算登记项', () => {
  const tracker = '| 1 | 不是项目 | | | | | | | | |';
  const { registered } = parseTrackerStates(tracker);
  assert.equal(registered.size, 0);
});

test('TRACKER：空输入不炸', () => {
  const s = parseTrackerStates('');
  assert.equal(s.registered.size, 0);
  assert.equal(s.delivered.size, 0);
  assert.equal(s.frozen.size, 0);
});
