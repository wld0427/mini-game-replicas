/**
 * 星辉堡垒 Starlight Bastion —— 程序化音频（机器可判定的部分）
 *
 * 音频有个天然难点：**「有没有声音」机器听不见**。
 * 所以这里不去断言「听起来对不对」，而是把可判定的部分全部钉死：
 *   ① 源码里没有任何音频文件、没有任何网络加载（零素材、零 CDN）；
 *   ② 逻辑层会发出的每一种事件都有音色配方（不会静默丢事件）；
 *   ③ 每条配方在合成时**真的创建了振荡器 / 噪声源节点**（不是空函数）；
 *   ④ 没有音频设备时优雅降级，游戏不崩；
 *   ⑤ 静音与节流真的挡得住。
 *
 * 真正的听感由浏览器冒烟（test/interaction.browser.test.mjs）里
 * 「真实点击 → AudioContext 处于 running → 对应事件被合成」这一条链来兜。
 *
 * 用法：cd games/starlight-bastion && node --test test/audio.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { VOICES, createAudio } from '../assets/audio.js';

const audioSource = await readFile(new URL('../assets/audio.js', import.meta.url), 'utf8');
const logicSource = await readFile(new URL('../src/logic.js', import.meta.url), 'utf8');

/** 一个只记账的假 AudioContext：记录创建了哪些节点。 */
function makeFakeContext() {
  const calls = { oscillator: 0, bufferSource: 0, gain: 0, filter: 0 };
  const param = () => ({
    value: 1,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  });
  const node = () => ({
    connect() {},
    start() {},
    stop() {},
    gain: param(),
    frequency: param(),
  });
  return {
    calls,
    currentTime: 0,
    sampleRate: 8000,
    state: 'running',
    destination: node(),
    createGain() { calls.gain += 1; return node(); },
    createOscillator() { calls.oscillator += 1; return node(); },
    createBufferSource() { calls.bufferSource += 1; return node(); },
    createBiquadFilter() { calls.filter += 1; return node(); },
    createBuffer(channels, length) {
      return { getChannelData: () => new Float32Array(length) };
    },
    resume() { return Promise.resolve(); },
    close() { return Promise.resolve(); },
  };
}

/** 临时把 AudioContext 换成假实现，跑完还原。 */
async function withFakeContext(fn) {
  const previous = globalThis.AudioContext;
  const previousWebkit = globalThis.webkitAudioContext;
  const fake = makeFakeContext();
  globalThis.AudioContext = function FakeAudioContext() { return fake; };
  try {
    return await fn(fake);
  } finally {
    if (previous === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = previous;
    if (previousWebkit === undefined) delete globalThis.webkitAudioContext;
    else globalThis.webkitAudioContext = previousWebkit;
  }
}

test('F-026 音频是程序化合成的：源码里没有音频文件，也没有网络加载', () => {
  const banned = [
    /\.mp3\b/i, /\.wav\b/i, /\.ogg\b/i, /\.m4a\b/i, /\.flac\b/i,
    /new Audio\(/, /decodeAudioData/, /XMLHttpRequest/, /\bfetch\(/, /https?:\/\//,
  ];
  for (const re of banned) {
    assert.ok(!re.test(audioSource), `audio.js 不应出现 ${re}`);
  }
  assert.ok(/createOscillator/.test(audioSource), '必须用振荡器合成');
  assert.ok(/createBufferSource/.test(audioSource), '必须有噪声源');
  assert.ok(/createBiquadFilter/.test(audioSource), '必须有滤波器');
});

test('F-026 逻辑层会发出的每一种事件都有音色配方', () => {
  const emitted = new Set(
    [...logicSource.matchAll(/emit\(state,\s*'([a-zA-Z]+)'/g)].map((m) => m[1]),
  );
  assert.ok(emitted.size >= 12, `逻辑层只 emit 了 ${emitted.size} 种事件，扫描可能失效`);
  for (const type of emitted) {
    assert.ok(VOICES[type], `事件 ${type} 没有音色配方 —— 玩家会听不到它`);
  }
});

test('F-026 每条音色配方在合成时真的创建了音频节点', async () => {
  await withFakeContext(async (fake) => {
    const audio = createAudio({ seed: 1 });
    for (const type of Object.keys(VOICES)) {
      const before = { ...fake.calls };
      fake.currentTime += 1; // 跳过节流窗口
      assert.equal(audio.play(type), true, `${type} 应当被合成`);
      const created = (fake.calls.oscillator - before.oscillator)
        + (fake.calls.bufferSource - before.bufferSource);
      assert.ok(created > 0, `${type} 的配方没有创建任何声源节点`);
      assert.ok(audio.stats.nodesCreated > 0);
    }
  });
});

test('F-026 噪声类音色确实用到了噪声源（不只是振荡器）', async () => {
  await withFakeContext(async (fake) => {
    const audio = createAudio({ seed: 1 });
    fake.currentTime += 1;
    assert.equal(audio.play('kill'), true);
    assert.ok(fake.calls.bufferSource >= 1, '敌人碎裂应当有噪声源');
    assert.ok(fake.calls.filter >= 1, '噪声应当经过滤波');
  });
});

test('F-026 没有音频设备时优雅降级：记了请求、不合成、不抛错', () => {
  const previous = globalThis.AudioContext;
  const previousWebkit = globalThis.webkitAudioContext;
  delete globalThis.AudioContext;
  delete globalThis.webkitAudioContext;
  try {
    const audio = createAudio({ seed: 1 });
    assert.equal(audio.unlock(), false, '没有 AudioContext 时 unlock 应当返回 false');
    assert.equal(audio.play('plant'), false, '没有 AudioContext 时不能假装响了');
    assert.equal(audio.stats.requested.plant, 1, '请求仍然要记账');
    assert.equal(audio.stats.played.plant, undefined, '没有设备就不能算播放过');
    assert.equal(audio.stats.contextState, 'none');
  } finally {
    if (previous !== undefined) globalThis.AudioContext = previous;
    if (previousWebkit !== undefined) globalThis.webkitAudioContext = previousWebkit;
  }
});

test('F-026 静音时事件被记下但不合成', async () => {
  await withFakeContext(async (fake) => {
    const audio = createAudio({ seed: 1 });
    fake.currentTime += 1;
    assert.equal(audio.play('plant'), true);
    audio.setMuted(true);
    fake.currentTime += 1;
    assert.equal(audio.play('rotate'), false, '静音后不能再出声');
    assert.equal(audio.stats.requested.rotate, 1);
    assert.equal(audio.stats.played.rotate, undefined);
    assert.equal(audio.stats.dropped.rotate, 1);
    assert.equal(audio.muted, true);
  });
});

test('F-026 同一类事件有最小间隔，一帧几十个不会叠成噪音', async () => {
  await withFakeContext(async (fake) => {
    const audio = createAudio({ seed: 1 });
    fake.currentTime += 1;
    assert.equal(audio.play('grow'), true);
    fake.currentTime += 0.01; // 远小于 grow 的 0.2 秒间隔
    assert.equal(audio.play('grow'), false, '0.2 秒内的第二个 grow 应当被节流');
    assert.equal(audio.stats.dropped.grow, 1);
    fake.currentTime += 1;
    assert.equal(audio.play('grow'), true, '过了间隔应当重新响');
  });
});

test('F-026 未知事件不会被当成声音放出去', async () => {
  await withFakeContext(async () => {
    const audio = createAudio({ seed: 1 });
    assert.equal(audio.play({ type: 'no-such-event' }), false);
    assert.equal(audio.stats.unknown['no-such-event'], 1);
    assert.equal(audio.play(null), false, '空事件不能抛错');
  });
});
