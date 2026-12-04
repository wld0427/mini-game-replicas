/**
 * ESLint 配置 —— 通用 JS 规则
 *
 * 仓库的分工（见 docs/process/依赖策略.md 与 scripts/review.mjs）：
 *   · **通用 JS 规则交给 ESLint**（本文件）—— 不在 review.mjs 里重复造正则轮子；
 *   · **仓库特有规则留在 scripts/review.mjs**：资源引用 / 密钥 / 残留标记 / 禁止 CDN。
 *
 * 冻结范围：存量 7 款游戏按 2026-12-02 的决定冻结，**不追溯**新的风格规则，
 * 所以这里显式 ignore 它们 —— 与「美术表现力基线不追溯存量」是同一条原则。
 * 第三方 vendored 代码（three.js）不由我们改，也不由我们判风格。
 *
 * 用法：npx eslint scripts games
 */
import js from '@eslint/js';
import globals from 'globals';

/** 已冻结的存量游戏（不追溯）。 */
const FROZEN_GAMES = [
  'kanji-rush',
  'element-forge',
  'angler-almanac',
  'tetra-cascade',
  'ball-foundry',
  'townscript',
  'ripple-song',
];

/** 通用规则：只管「JS 写得好不好」，不管「这个仓库的业务规矩」。 */
const COMMON_RULES = {
  eqeqeq: ['error', 'smart'],
  'no-var': 'error',
  'prefer-const': 'error',
  'no-implicit-globals': 'error',
  'no-empty': ['error', { allowEmptyCatch: true }],
  curly: ['error', 'multi-line'],
  // 工具脚本靠 console 打进度；游戏代码里是否允许 console 由 review.mjs 的
  // no-console-debug 管，这里不重复判。
  'no-console': 'off',
};

export default [
  {
    ignores: [
      'node_modules/**',
      '**/assets/vendor/**',
      ...FROZEN_GAMES.map((slug) => `games/${slug}/**`),
    ],
  },
  js.configs.recommended,
  {
    // 仓库工具与测试：Node 环境
    files: [
      'scripts/**/*.mjs',
      'scripts/**/*.js',
      'games/*/scripts/**/*.mjs',
      'games/*/test/**/*.mjs',
      'eslint.config.js',
    ],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      // 这些文件在 Node 里跑，但里面有大量 page.evaluate(() => { document ... })
      // 回调是在**浏览器**里执行的 —— 两套全局都要给，否则 no-undef 会误报。
      globals: { ...globals.node, ...globals.browser },
    },
    rules: COMMON_RULES,
  },
  {
    // 游戏运行时（逻辑层 + 表现层）：浏览器环境
    files: ['games/*/assets/**/*.js', 'games/*/src/**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        // WebGPU 的缓冲区用法常量：globals 包还没收录它，但渲染层的 WebGPU 探针要用。
        GPUBufferUsage: 'readonly',
      },
    },
    rules: COMMON_RULES,
  },
];
