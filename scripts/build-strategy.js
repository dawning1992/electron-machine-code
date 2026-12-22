'use strict'
const { buildSync } = require('esbuild')
const fs = require('node:fs')

// 构建时内联 @noble/hashes 2.4.0 的 SHA-256。浏览器构建禁止解析 Node 内置模块。
// 三种入口共用同一份解析逻辑，所有生成文件均可离线使用。
const options = {
  bundle: true, platform: 'browser', target: 'es2020', minify: true,
  banner: { js: '/*! 由 scripts/build-strategy.js 生成，含 @noble/hashes 2.4.0，许可见 noble-LICENSE.txt */' }
}
const stdin = contents => ({ contents, resolveDir: process.cwd() })
buildSync({
  ...options, format: 'cjs', outfile: 'strategy/sha256.js',
  stdin: stdin("export { sha256 } from '@noble/hashes/sha2.js'")
})
const entry = stdin("import api from './strategy/index.js'; export const getMachineCodeStrategy = api.getMachineCodeStrategy")
buildSync({ ...options, stdin: entry, format: 'esm', outfile: 'strategy/index.mjs' })
buildSync({ ...options, stdin: entry, format: 'iife', globalName: 'MachineCodeStrategy', outfile: 'strategy/browser.js' })
fs.copyFileSync('node_modules/@noble/hashes/LICENSE', 'strategy/noble-LICENSE.txt')

// npm pack 在 prepack 阶段构建解析器。确保首次打包时 .npmrc 指定的输出目录存在。
fs.mkdirSync('dist', { recursive: true })
