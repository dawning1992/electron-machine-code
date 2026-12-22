'use strict'
const { failure } = require('./errors')
const { installationSeed, resetSeed } = require('./storage')
const path = require('node:path')
const { createHmac } = require('node:crypto')

const { getMachineCodeStrategy } = require('./strategy')
const { strategies, suffixMask } = require('./strategy/format')
// 顺序决定优先级。D-Bus 与 /etc/machine-id 共用摘要命名空间，保留实际读取来源。
const sources = [
  ['platform', 'hardware', 'IOPlatformUUID'],
  ['smbios', 'hardware', 'SMBIOS UUID'],
  ['device', 'hardware', 'device-tree serial-number'],
  ['board', 'hardware', 'board_serial'],
  ['windows', 'system', 'MachineGuid'],
  ['linux', 'system', '/etc/machine-id'],
  ['dbus', 'system', '/var/lib/dbus/machine-id']
]

/** 忽略常见固件占位值。格式检查无法识别厂商批量写入的相同序列号。 */
function normalize(source, raw = '') {
  const value = raw.trim().toLowerCase()
  const compact = value.replace(/[{}\s._-]/g, '')
  if (/^(.)\1*$|^(unknown|none|null|default|string|defaultstring|systemserialnumber|notavailable|notspecified|tobefilledbyoem|123456789|0123456789|1234567890|03000200040005000006000700080009|00020003000400050006000700080009)$/.test(compact)) return ''
  if (source === 'board' || source === 'device')
    return /^[a-z0-9._ -]{6,128}$/.test(value) && compact.length >= 6 ? value : ''
  return /^[a-f0-9]{32}$/.test(compact) ? compact : ''
}

/**
 * 在 Electron 主进程 ready 后同步生成产品隔离的机器码。重复调用重新读取硬件。
 * @param {string} appId 固定且非空的产品标识，修改会导致变码。
 * @param {string} [dir] 私有绝对目录，省略时分散到用户目录。纯 Node 兜底时必填。
 * @returns {string} 64 位大写十六进制机器码，可用 getMachineCodeStrategy 解析策略。可用来源改变时可能变码。
 * @throws {import('./index').MachineCodeError} 参数、原生模块加载、兜底存储或解密失败。分片不足时不会重新分配身份。
 */
function getMachineCode(appId, dir) {
  return getMachineCodeInfo(appId, dir).code
}

/**
 * 同步返回同一次采集产生的机器码、策略、实际来源和随机种子的存储方式。
 * @param {string} appId 固定产品标识，与 getMachineCode 共用摘要规则。
 * @param {string} [dir] 仅兜底时读写。省略时分散到用户目录，显式传入时限制在该绝对目录内。
 * @returns {import('./index').MachineCodeInfo} 当前结果，不含原始标识，不能追溯历史来源。
 * @throws {import('./index').MachineCodeError} 参数、原生模块、存储或解密失败。应在主进程 ready 后调用。
 */
function getMachineCodeInfo(appId, dir) {
  validateArguments(appId, dir)
  // 模块打包错误应显式暴露，避免无意中永久分配随机身份。
  let raw
  try { raw = require(require('./native'))() }
  catch (cause) { throw failure('ERR_NATIVE_MODULE', '原生模块加载或采集失败', cause) }
  const formatCode = (source, value, strategy) => {
    const prefix = createHmac('sha256', appId)
      .update(JSON.stringify([source, value])).digest('hex').slice(0, 63).toUpperCase()
    const suffix = suffixMask(prefix) ^ strategies.indexOf(strategy)
    return prefix + suffix.toString(16).toUpperCase()
  }
  for (const [key, strategy, source] of sources) {
    const value = normalize(key, raw[key])
    if (!value) continue
    const code = formatCode(key === 'dbus' ? 'linux' : key, value, strategy)
    return { code, strategy, source, storage: null }
  }
  const { seed, storage } = installationSeed(appId, seedDirectory(dir), undefined, dir === undefined)
  return { code: formatCode('install', seed, 'random'), strategy: 'random', source: 'machine-code.seed', storage }
}

/** 采集与重置共用参数校验。产品标识按原值区分大小写，禁止空白标识。 */
function validateArguments(appId, dir) {
  if (typeof appId !== 'string' || !appId.trim())
    throw failure('ERR_INVALID_ARGUMENT', '需要非空的产品标识')
  if (dir !== undefined && (typeof dir !== 'string' || !path.isAbsolute(dir) || dir.includes('\0')))
    throw failure('ERR_INVALID_ARGUMENT', '需要有效的私有绝对目录')
}

/** 采集与重置必须使用相同的目录布局。只有随机策略需要解析默认路径。 */
function seedDirectory(dir) {
  if (dir !== undefined) return dir
  if (process.type !== 'browser') throw failure('ERR_INVALID_ARGUMENT', '纯 Node 环境需要指定本地私有目录')
  try { return require('electron').app.getPath('userData') }
  catch (cause) { throw failure('ERR_STORAGE_IO', '无法获取应用数据目录', cause) }
}

/**
 * 主进程 ready 后由业务方确认权限再同步重置。调用期间须独占该组分片。
 * @param {string} appId 与采集时完全一致的非空产品标识。
 * @param {string} [dir] 与采集时相同的私有绝对目录，省略时使用默认分散布局。
 * @returns {void} 每次成功都会替换三份分片，仅改变该产品在该布局下的随机码。
 * @throws {import('./index').MachineCodeError} 参数错误或重置失败。失败时先检查分片，禁止自动重试。
 */
function resetMachineCodeSeed(appId, dir) {
  validateArguments(appId, dir)
  try {
    resetSeed(appId, seedDirectory(dir), undefined, dir === undefined)
  } catch (cause) {
    if (cause.code === 'ERR_INVALID_ARGUMENT' || cause.code === 'ERR_ELECTRON_NOT_READY') throw cause
    throw failure('ERR_SEED_RESET_FAILED', '随机种子重置失败，请检查分片状态', cause)
  }
}

module.exports = { getMachineCode, getMachineCodeInfo, getMachineCodeStrategy, resetMachineCodeSeed }
