'use strict'

/**
 * 创建采集异常。code 是跨模块稳定契约，message 仅供提示；原始异常保留在
 * 非枚举 cause 中，可能含本机路径，不应直接发送给页面或日志服务。
 * @param {import('./index').MachineCodeErrorCode} code 对外错误码。
 * @param {string} message 中文提示。
 * @param {unknown} [cause] 底层异常。
 * @returns {Error & {code: string}} 参数错误保留 TypeError 类型。
 */
function failure(code, message, cause) {
  const error = code === 'ERR_INVALID_ARGUMENT' ? new TypeError(message) : new Error(message)
  error.code = code
  if (cause !== undefined) Object.defineProperty(error, 'cause', { value:cause, configurable:true })
  return error
}

module.exports = { failure }
