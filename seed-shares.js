'use strict'
const { failure } = require('./errors')
const { createHmac, randomFillSync, timingSafeEqual } = require('node:crypto')

/** 仅供种子存储层使用。槽 0 不可落盘；原生调用同步完成后由调用方清零。 */
function slot(frame, i) {
  return frame.subarray(2 + 32 * i, 34 + 32 * i)
}

/** 标签覆盖产品标识、版本、位置、存储模式和整组分片。只有恢复后才能校验，单份不含完整密钥。
 * 可识别损坏、错位和混组，无法阻止持有至少两份明文的用户重建整组。
 */
function tag(appId, frame, i, mode) {
  return createHmac('sha256', slot(frame, 0))
    .update(JSON.stringify(['machine-code/share/v2', appId, i, mode])).update(frame.subarray(34)).digest()
}

/** 按实际读到的文件模式解码。缺失或损坏留给另两份恢复，不将明文当作密文。 */
function decode(text, i, storage) {
  const match = /^v2:(local|sealed):([A-Za-z0-9+/]+={0,2})$/.exec(text)
  if (!match) return null
  const [, mode, body] = match
  const data = Buffer.from(body, 'base64')
  if (data.toString('base64') !== body) return null
  let payload
  try {
    payload = mode === 'sealed' ? storage.decryptString(data) : data.toString('utf8')
  } catch { return null }
  if (!/^[a-f0-9]{128}$/.test(payload)) return null
  return { i, mode, value:Buffer.from(payload.slice(0, 64), 'hex'), tag:Buffer.from(payload.slice(64), 'hex') }
}

/** 单份独立加密并回读。系统密钥异常时在落盘前终止，不降级保存。 */
function encode(appId, frame, i, storage) {
  const mode = storage ? 'sealed' : 'local'
  const payload = slot(frame, i).toString('hex') + tag(appId, frame, i, mode).toString('hex')
  try {
    const data = storage ? storage.encryptString(payload) : Buffer.from(payload)
    if (storage && storage.decryptString(data) !== payload) throw Error('系统密钥回读失败')
    return 'v2:' + mode + ':' + data.toString('base64')
  } catch (cause) {
    throw failure('ERR_SHARE_ENCRYPTION', '分片加密失败或系统密钥回读异常', cause)
  }
}

/** 输入必须为当前帧恢复出的同组分片。固定长度标签做恒定时间比较。 */
function matches(appId, frame, part) {
  return part && timingSafeEqual(slot(frame, part.i), part.value) &&
    timingSafeEqual(tag(appId, frame, part.i, part.mode), part.tag)
}

/** 分片运算失败通常意味着原生文件版本不匹配，不能当作分片损坏处理。 */
function interpolate(frame) {
  try { require(require('./native')).interpolate(frame) }
  catch (cause) { throw failure('ERR_NATIVE_MODULE', '原生分片运算失败', cause) }
}

/** 从三个槽中逐对尝试，只接受两份标签都正确的结果。失败不写文件。
 * 残存单片不可用于恢复，也不能触发重新初始化。
 */
function restore(appId, frame, parts) {
  for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) {
    const left = parts[a], right = parts[b]
    if (!left || !right) continue
    frame[0] = left.i
    frame[1] = right.i
    slot(frame, left.i).set(left.value)
    slot(frame, right.i).set(right.value)
    interpolate(frame)
    if (matches(appId, frame, left) && matches(appId, frame, right)) return
  }
  throw failure('ERR_INSUFFICIENT_SHARES', '有效分片不足两份，请检查系统密钥或恢复同组分片')
}

/** 按已校验的 appId 规划分片更新，跨产品复制的分片不能通过校验。texts 按槽 1～3 排列，缺失为 null。
 * 仅所有文件缺失时创建新组。已有组先验证再补片，明文遇到可用密钥时原位升级。
 * 返回种子及需原子发布的记录，调用方不得记录输出。失败后不保留原生工作区。
 */
function prepare(appId, texts, storage) {
  const frame = Buffer.alloc(130)
  const parts = texts.map((text, i) => decode(text, i + 1, storage))
  const fresh = texts.every(text => text === null)
  try {
    if (!storage && texts.some(text => text?.startsWith('v2:sealed:')))
      throw failure('ERR_SECURE_STORAGE_UNAVAILABLE', '系统密钥不可用，请恢复密钥服务')
    if (fresh) {
      frame[1] = 1
      randomFillSync(slot(frame, 0))
      randomFillSync(slot(frame, 1))
      interpolate(frame)
    } else {
      restore(appId, frame, parts)
    }
    const seed = slot(frame, 0).toString('hex')
    const records = parts.map((part, index) => {
      if (matches(appId, frame, part) && (!storage || part.mode === 'sealed')) return null
      return encode(appId, frame, index + 1, storage)
    })
    return { seed, records }
  } finally {
    frame.fill(0)
    for (const part of parts) part?.value.fill(0)
  }
}

module.exports = { prepare }
