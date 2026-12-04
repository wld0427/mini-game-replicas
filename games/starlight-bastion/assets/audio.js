/**
 * 星辉堡垒 Starlight Bastion —— 程序化音频
 *
 * **零音频文件**：所有声音都在浏览器里用 WebAudio 平台 API 现场合成
 * （振荡器 + 噪声缓冲 + 滤波 + 包络）。仓库不引入任何音频素材，也不挂 CDN。
 *
 * 铁律：**这里不做任何判定。**
 *   · 逻辑层把「发生了什么」排进事件队列（src/logic.js 的 emit / drainEvents）；
 *   · 本文件只负责把事件翻译成声音；
 *   · 「敌人死没死」「有没有成环」这类事实永远由逻辑层给，本文件不重新判断。
 *
 * 浏览器自动播放策略：AudioContext 必须在用户手势里创建/恢复，
 * 所以提供 unlock()，由表现层在第一次点击/按键时调用。
 *
 * @module audio
 */

/** 固定种子的白噪声（不用 Math.random —— 声音也要可复现）。 */
function makeNoiseBuffer(ctx, seconds, seed) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let state = seed >>> 0;
  for (let i = 0; i < length; i += 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    data[i] = (state / 4294967296) * 2 - 1;
  }
  return buffer;
}

/** 一个带包络的振荡器音。返回创建的节点数（测试用它证明真的合成了）。 */
function tone(ctx, dest, now, spec) {
  const {
    type = 'sine', from, to = from, duration, gain = 0.2, attack = 0.006, delay = 0,
  } = spec;
  const start = now + delay;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, start);
  if (to !== from) osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), start + duration);
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.linearRampToValueAtTime(gain, start + attack);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(amp);
  amp.connect(dest);
  osc.start(start);
  osc.stop(start + duration + 0.03);
  return 2;
}

/** 一段滤波噪声。返回创建的节点数。 */
function noise(ctx, dest, buffer, now, spec) {
  const { duration, gain = 0.2, cutoff = 1200, delay = 0 } = spec;
  const start = now + delay;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoff, start);
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(gain, start);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  src.connect(filter);
  filter.connect(amp);
  amp.connect(dest);
  src.start(start);
  src.stop(start + duration + 0.03);
  return 3;
}

/**
 * 事件 → 音色配方。
 *
 * 每个配方是一个纯函数 (ctx, dest, noiseBuffer, now) => 创建的节点数，
 * 这样「哪个事件响什么」可以被单测逐条核对，而不是靠听。
 */
export const VOICES = {
  /** 种下生长核：低频上滑，像埋下一颗种子。 */
  plant: (ctx, dest, buf, now) => (
    tone(ctx, dest, now, { type: 'sine', from: 82, to: 164, duration: 0.22, gain: 0.34 })
    + tone(ctx, dest, now, { type: 'triangle', from: 164, to: 246, duration: 0.16, gain: 0.12, delay: 0.04 })
  ),
  /** 换偏好：很轻的一下「咔」。 */
  pref: (ctx, dest, buf, now) => tone(ctx, dest, now, { type: 'triangle', from: 520, to: 480, duration: 0.05, gain: 0.08 }),
  /** 生长轮：短促上滑，音量必须小 —— 它每 0.4 秒响一次。 */
  grow: (ctx, dest, buf, now) => tone(ctx, dest, now, { type: 'triangle', from: 196, to: 262, duration: 0.07, gain: 0.07 }),
  /** 扭转枝干：明确的「拧」声，上滑方波。 */
  rotate: (ctx, dest, buf, now) => tone(ctx, dest, now, { type: 'square', from: 392, to: 587, duration: 0.09, gain: 0.11 }),
  /** 剪断：噪声 + 下行。 */
  prune: (ctx, dest, buf, now) => (
    noise(ctx, dest, buf, now, { duration: 0.12, gain: 0.2, cutoff: 1800 })
    + tone(ctx, dest, now, { type: 'sawtooth', from: 330, to: 110, duration: 0.14, gain: 0.1 })
  ),
  /** 手动点射：高频下行 + 一点噪声，像一束光打出去。 */
  fire: (ctx, dest, buf, now) => (
    tone(ctx, dest, now, { type: 'sawtooth', from: 988, to: 196, duration: 0.13, gain: 0.16 })
    + noise(ctx, dest, buf, now, { duration: 0.06, gain: 0.12, cutoff: 3200 })
  ),
  /** 塔体自动开火：比手动点射轻得多，否则一排炮体会盖住所有声音。 */
  towerShot: (ctx, dest, buf, now) => tone(ctx, dest, now, { type: 'triangle', from: 660, to: 440, duration: 0.05, gain: 0.05 }),
  /** 敌人碎裂：低通噪声 + 低频下行。 */
  kill: (ctx, dest, buf, now) => (
    noise(ctx, dest, buf, now, { duration: 0.16, gain: 0.22, cutoff: 1100 })
    + tone(ctx, dest, now, { type: 'sine', from: 220, to: 82, duration: 0.16, gain: 0.16 })
  ),
  /** 敌人出场：很轻的下行提示。 */
  spawn: (ctx, dest, buf, now) => tone(ctx, dest, now, { type: 'sine', from: 330, to: 220, duration: 0.1, gain: 0.06 }),
  /** 晶核挨打：低频方波 + 噪声，必须听得见 —— 这是玩家最该警觉的声音。 */
  coreHit: (ctx, dest, buf, now) => (
    tone(ctx, dest, now, { type: 'square', from: 110, to: 82, duration: 0.24, gain: 0.24 })
    + noise(ctx, dest, buf, now, { duration: 0.12, gain: 0.18, cutoff: 700 })
  ),
  /** 共振：这是本作的峰值时刻 —— 叠一个上行和弦 + 长包络，响满 0.6 秒。 */
  resonance: (ctx, dest, buf, now) => (
    tone(ctx, dest, now, { type: 'sine', from: 220, to: 440, duration: 0.62, gain: 0.2 })
    + tone(ctx, dest, now, { type: 'sine', from: 330, to: 660, duration: 0.62, gain: 0.16, delay: 0.03 })
    + tone(ctx, dest, now, { type: 'triangle', from: 440, to: 880, duration: 0.58, gain: 0.12, delay: 0.06 })
    + noise(ctx, dest, buf, now, { duration: 0.5, gain: 0.1, cutoff: 2400 })
  ),
  /** 共振收尾：下行收束。 */
  resonanceEnd: (ctx, dest, buf, now) => tone(ctx, dest, now, { type: 'sine', from: 660, to: 330, duration: 0.18, gain: 0.1 }),
  /** 开战：低频冲击。 */
  battleStart: (ctx, dest, buf, now) => (
    tone(ctx, dest, now, { type: 'sine', from: 110, to: 55, duration: 0.4, gain: 0.3 })
    + noise(ctx, dest, buf, now, { duration: 0.2, gain: 0.14, cutoff: 900 })
  ),
  /** 一波开始：两声上行。 */
  waveStart: (ctx, dest, buf, now) => (
    tone(ctx, dest, now, { type: 'triangle', from: 294, duration: 0.12, gain: 0.14 })
    + tone(ctx, dest, now, { type: 'triangle', from: 392, duration: 0.16, gain: 0.14, delay: 0.12 })
  ),
  /** 一波打完：三音上行琶音。 */
  waveClear: (ctx, dest, buf, now) => (
    tone(ctx, dest, now, { type: 'triangle', from: 392, duration: 0.12, gain: 0.14 })
    + tone(ctx, dest, now, { type: 'triangle', from: 494, duration: 0.12, gain: 0.14, delay: 0.1 })
    + tone(ctx, dest, now, { type: 'triangle', from: 587, duration: 0.2, gain: 0.14, delay: 0.2 })
  ),
  /** 选强化：两音上行。 */
  upgrade: (ctx, dest, buf, now) => (
    tone(ctx, dest, now, { type: 'sine', from: 523, duration: 0.1, gain: 0.14 })
    + tone(ctx, dest, now, { type: 'sine', from: 784, duration: 0.18, gain: 0.14, delay: 0.09 })
  ),
  /** 通关：四音上行琶音。 */
  victory: (ctx, dest, buf, now) => (
    tone(ctx, dest, now, { type: 'triangle', from: 392, duration: 0.14, gain: 0.16 })
    + tone(ctx, dest, now, { type: 'triangle', from: 523, duration: 0.14, gain: 0.16, delay: 0.13 })
    + tone(ctx, dest, now, { type: 'triangle', from: 659, duration: 0.14, gain: 0.16, delay: 0.26 })
    + tone(ctx, dest, now, { type: 'triangle', from: 784, duration: 0.42, gain: 0.18, delay: 0.39 })
  ),
  /** 晶核陷落：长下行。 */
  defeat: (ctx, dest, buf, now) => (
    tone(ctx, dest, now, { type: 'sawtooth', from: 220, to: 55, duration: 0.9, gain: 0.2 })
    + noise(ctx, dest, buf, now, { duration: 0.5, gain: 0.14, cutoff: 600 })
  ),
};

/** 同类事件的最小间隔（秒）—— 一帧里几十个同类事件不能叠成噪音。 */
const MIN_GAP = {
  grow: 0.2,
  towerShot: 0.06,
  spawn: 0.05,
  kill: 0.04,
  coreHit: 0.08,
};

/**
 * 建一套音频。
 *
 * @param {{seed?: number, master?: number}} [options]
 */
export function createAudio(options = {}) {
  const seed = Number.isFinite(options.seed) ? options.seed >>> 0 : 20261203;
  const masterGain = Number.isFinite(options.master) ? options.master : 0.5;

  let ctx = null;
  let master = null;
  let noiseBuffer = null;
  let muted = false;
  const lastPlayed = new Map();
  const stats = {
    /** 请求播放的次数（不管有没有真的合成）。 */
    requested: {},
    /** 真正合成出声音的次数。 */
    played: {},
    /** 被节流或静音挡掉的次数。 */
    dropped: {},
    /** 累计创建的音频节点数 —— 证明「真的合成了」而不是只记了个数。 */
    nodesCreated: 0,
    /** 没有任何音频事件对应的类型（配方缺失）。 */
    unknown: {},
  };

  /** 拿到（或第一次创建）AudioContext。 */
  function ensureContext() {
    if (ctx) return ctx;
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = masterGain;
    master.connect(ctx.destination);
    noiseBuffer = makeNoiseBuffer(ctx, 1, seed);
    return ctx;
  }

  return {
    /**
     * 在用户手势里调用：创建/恢复 AudioContext。
     * 没有音频设备或被策略拒绝时静默降级 —— 游戏不能因为没声音就崩。
     */
    unlock() {
      const context = ensureContext();
      if (!context) return false;
      if (context.state === 'suspended') {
        context.resume().catch(() => { /* 被策略拒绝：下次手势再试 */ });
      }
      return true;
    },

    /**
     * 播放一个事件。
     * @param {{type: string}|string} event 逻辑层事件（或事件类型字符串）
     * @returns {boolean} 是否真的合成出了声音
     */
    play(event) {
      const type = typeof event === 'string' ? event : (event && event.type);
      if (!type) return false;
      stats.requested[type] = (stats.requested[type] || 0) + 1;
      const voice = VOICES[type];
      if (!voice) {
        stats.unknown[type] = (stats.unknown[type] || 0) + 1;
        return false;
      }
      if (muted) {
        stats.dropped[type] = (stats.dropped[type] || 0) + 1;
        return false;
      }
      const context = ensureContext();
      if (!context) {
        stats.dropped[type] = (stats.dropped[type] || 0) + 1;
        return false;
      }
      if (context.state === 'suspended') {
        context.resume().catch(() => { /* 同 unlock */ });
      }
      const now = context.currentTime;
      const gap = MIN_GAP[type] || 0.02;
      const last = lastPlayed.get(type);
      if (last !== undefined && now - last < gap) {
        stats.dropped[type] = (stats.dropped[type] || 0) + 1;
        return false;
      }
      lastPlayed.set(type, now);
      stats.nodesCreated += voice(context, master, noiseBuffer, now);
      stats.played[type] = (stats.played[type] || 0) + 1;
      return true;
    },

    /** 一次放完一串事件。 */
    playAll(events) {
      let n = 0;
      for (const event of events) {
        if (this.play(event)) n += 1;
      }
      return n;
    },

    /** @param {boolean} on */
    setMuted(on) {
      muted = !!on;
      if (master && ctx) master.gain.setValueAtTime(muted ? 0 : masterGain, ctx.currentTime);
      return muted;
    },

    get muted() {
      return muted;
    },

    /** 供测试与自查脚本读的统计。 */
    get stats() {
      return {
        ...stats,
        requested: { ...stats.requested },
        played: { ...stats.played },
        dropped: { ...stats.dropped },
        unknown: { ...stats.unknown },
        contextState: ctx ? ctx.state : 'none',
        hasContext: !!ctx,
      };
    },

    dispose() {
      if (ctx && typeof ctx.close === 'function') {
        ctx.close().catch(() => { /* 已经关了 */ });
      }
      ctx = null;
      master = null;
      noiseBuffer = null;
    },
  };
}
