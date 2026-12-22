'use strict'
const path = require('node:path')
const fs = require('node:fs')

/** 按当前 Electron 进程 ABI 选文件，不能使用物理 CPU 架构，避免 Rosetta 加载错误。
 * 仅解析包内资源，不下载或执行编译器。缺包时抛错，防止静默切换到随机身份。
 */
function nativePath() {
  const target = process.platform + '-' + process.arch
  const file = path.join(__dirname, 'prebuilds', target, 'machine_code.node')
  if (!fs.existsSync(file)) throw Error('未找到 ' + target + ' 的预编译机器码模块，请检查包内容和 ASAR 解包配置')
  if (Number(process.versions.napi || 0) < 8) throw Error('机器码模块要求 Node-API 8 或更高版本')
  return file
}
module.exports = nativePath()
