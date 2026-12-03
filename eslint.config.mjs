import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'

/**
 * 只查「会出错」的规则，不做风格裁判（风格交给 Prettier + .editorconfig）。
 * 目标：让 `npm run lint` 在 CI 里稳定通过，同时拦住 hooks 依赖漏写、
 * 未使用变量、空的 catch 之类真正会变成 bug 的东西。
 */

const BROWSER = {
  window: 'readonly',
  document: 'readonly',
  localStorage: 'readonly',
  location: 'readonly',
  navigator: 'readonly',
  console: 'readonly',
  fetch: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  getComputedStyle: 'readonly',
  requestAnimationFrame: 'readonly',
  cancelAnimationFrame: 'readonly',
  AbortController: 'readonly',
  AbortSignal: 'readonly',
  ResizeObserver: 'readonly',
  SpeechSynthesisUtterance: 'readonly',
  speechSynthesis: 'readonly',
  performance: 'readonly',
  crypto: 'readonly',
  structuredClone: 'readonly',
  queueMicrotask: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  Blob: 'readonly',
  File: 'readonly',
  FormData: 'readonly',
  Image: 'readonly',
  HTMLElement: 'readonly',
  HTMLDivElement: 'readonly',
  HTMLInputElement: 'readonly',
  HTMLAudioElement: 'readonly',
  HTMLTextAreaElement: 'readonly',
  HTMLButtonElement: 'readonly',
  KeyboardEvent: 'readonly',
  MouseEvent: 'readonly',
  PointerEvent: 'readonly',
  Event: 'readonly',
  EventTarget: 'readonly',
  CompositionEvent: 'readonly',
  InputEvent: 'readonly',
  AudioContext: 'readonly',
}

const NODE = {
  process: 'readonly',
  console: 'readonly',
  Buffer: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  setImmediate: 'readonly',
  fetch: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  AbortController: 'readonly',
  AbortSignal: 'readonly',
  __dirname: 'readonly',
}

const baseRules = {
  'no-empty': ['error', { allowEmptyCatch: false }],
  eqeqeq: ['error', 'smart'],
  'prefer-const': 'error',
}

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'data/**',
      '.tmp/**',
      // ECDICT 源 csv 解包在这里（npm pack ecdict），是第三方包，别让 lint 进去扫
      '.tmp-dict/**',
      'backups/**',
      'server/data/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}', 'shared/**/*.ts'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: BROWSER },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...baseRules,
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  {
    files: ['server/**/*.ts', 'tests/**/*.ts'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...NODE, ...BROWSER } },
    rules: {
      ...baseRules,
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  {
    files: ['**/*.mjs', '**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...NODE, ...BROWSER } },
    rules: { ...baseRules, 'no-unused-vars': ['error', { argsIgnorePattern: '^_' }] },
  },
  {
    // Service Worker 跑在 Worker 作用域：没有 window/document，换来 self/caches/clients。
    // 放在最后，避免被上面那条 **/*.js 的浏览器 globals 覆盖回去。
    files: ['public/sw.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        self: 'readonly',
        caches: 'readonly',
        clients: 'readonly',
        Response: 'readonly',
        Request: 'readonly',
        fetch: 'readonly',
        URL: 'readonly',
        console: 'readonly',
      },
    },
    rules: { ...baseRules },
  },
)
