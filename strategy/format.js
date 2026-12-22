'use strict'
const { sha256 } = require('./sha256')

// v5 用前缀派生的四位掩码打散固定尾号。标签顺序属于格式契约，不可重排。
const strategies = Object.freeze(['hardware', 'system', 'random'])

/** 对 63 位大写摘要前缀取 SHA-256 首字节低四位。公开规则仅用于外观混淆。 */
function suffixMask(prefix) {
  // 前置条件为已校验的大写十六进制前缀，按 ASCII 字符编码，不能按十六进制解码。
  const bytes = new Uint8Array(prefix.length)
  for (let i = 0; i < prefix.length; i++) bytes[i] = prefix.charCodeAt(i)
  return sha256(bytes)[0] & 15
}

module.exports = { strategies, suffixMask }
