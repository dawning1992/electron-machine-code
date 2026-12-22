'use strict'
const { strategies, suffixMask } = require('./format')

/**
 * 仅解析已知为 v5 的机器码，不访问设备或文件，不需要产品标识。
 * @param {string} code 完整的 64 位大写十六进制机器码。
 * @returns {'hardware'|'system'|'random'|null} 格式或标签无效时返回 null。
 * 旧码和任意字符串可能碰巧匹配，不能据此判断版本或真实性。
 */
function getMachineCodeStrategy(code) {
  if (typeof code !== 'string' || !/^[0-9A-F]{64}$/.test(code)) return null
  const index = parseInt(code[63], 16) ^ suffixMask(code.slice(0, 63))
  return strategies[index] ?? null
}

module.exports = { getMachineCodeStrategy }
