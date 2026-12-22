'use strict'
const { failure } = require('./errors')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { prepare } = require('./seed-shares')
const { randomBytes, createHash } = require('node:crypto')

/** 仅在 Electron 主进程就绪后探测系统密钥服务。未知 Linux 后端不视为可信。 */
function systemStorage() {
  if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE === '1') return null
  const { app, safeStorage } = require('electron')
  if (process.type !== 'browser' || !app.isReady()) throw failure('ERR_ELECTRON_NOT_READY', '请在主进程 ready 后读取机器码')
  try { return selectStorage(safeStorage, process.platform) }
  catch (cause) { throw failure('ERR_SECURE_STORAGE_UNAVAILABLE', '系统密钥服务不可用', cause) }
}

/** 只接受实际可加密的系统服务，Linux 未知或明文后端按无保护处理。 */
function selectStorage(safeStorage, platform) {
  if (!safeStorage.isEncryptionAvailable()) return null
  if (platform === 'linux' &&
      !['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(safeStorage.getSelectedStorageBackend()))
    return null
  return safeStorage
}

/** 产品标识只以摘要进入路径，防止特殊字符改变目录层级。分散布局额外绑定 userData 绝对路径，
 * 辅助目录仅使用当前用户的持久存储，不依赖管理员权限或可清理的缓存。
 */
function sharePaths(appId, dir, distributed, platform = process.platform, home = os.homedir(), env = process.env) {
  const file = i => 'machine-code.seed.' + i
  const scope = distributed ? [appId, path.resolve(dir)] : [appId]
  const id = createHash('sha256').update(JSON.stringify(scope)).digest('hex')
  if (!distributed) return [1, 2, 3].map(i => path.join(dir, 'machine-code', id, String(i), file(i)))
  const root = (name, fallback) => env[name] && path.isAbsolute(env[name]) ? env[name] : path.join(home, fallback)
  let roots
  if (platform === 'win32') roots = [root('LOCALAPPDATA', 'AppData/Local'), home]
  else if (platform === 'darwin') roots = [path.join(home, 'Library/Preferences'), home]
  else roots = [root('XDG_DATA_HOME', '.local/share'), root('XDG_STATE_HOME', '.local/state')]
  return [path.join(dir, 'machine-code', id, file(1)), ...roots.map((base, i) =>
    path.join(base, base === home ? '.electron-machine-code' : 'electron-machine-code', id, file(i + 2)))]
}

/** 仅文件不存在视为缺失。权限错误或符号链接不能作为重新初始化的依据。 */
function read(file) {
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile()) throw Error('种子路径必须为普通文件')
    if (stat.size > 65536) return ''
    return fs.readFileSync(file, 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return null
    throw failure('ERR_STORAGE_IO', '分片读取失败', e)
  }
}

/** 在目标目录排他创建并同步临时文件。成功后由调用方负责发布或清理。 */
function stage(file, i, text) {
  fs.mkdirSync(path.dirname(file), { recursive:true, mode:0o700 })
  const tmp = file + '.' + randomBytes(12).toString('hex')
  const fd = fs.openSync(tmp, 'wx', 0o600)
  try {
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd) }
    finally { fs.closeSync(fd) }
    return { i, file, tmp }
  } catch (cause) {
    fs.unlinkSync(tmp)
    throw cause
  }
}

/** 先在各自目录写完并同步所有临时文件，再按固定顺序发布。首次创建用硬链接
 * 防止并发覆盖；修复用同目录重命名。跨卷没有全局原子性，
 * 首次发布仅成功一份时撤销该份。竞争调用方重新读取已发布的结果。
 */
function publish(files, snapshot, records) {
  const pending = []
  let installed = 0
  try {
    for (const [i, text] of records.entries()) {
      if (text === null) continue
      pending.push(stage(files[i], i, text))
    }
    for (const entry of pending) {
      const { i, file, tmp } = entry
      if (snapshot[i] === null) fs.linkSync(tmp, file)
      else {
        if (read(file) !== snapshot[i]) throw Object.assign(Error('分片已更新'), { code:'EEXIST' })
        fs.renameSync(tmp, file)
        entry.tmp = null
      }
      installed++
    }
  } catch (e) {
    if (installed === 1 && snapshot.every(x => x === null) && read(files[0]) === records[0])
      fs.unlinkSync(files[0])
    throw e
  } finally {
    for (const { tmp } of pending) if (tmp) fs.unlinkSync(tmp)
  }
}

/** 主进程按已验证的 appId 同步读取独立种子，dir 为受信任的私有绝对目录。默认仅写入指定目录，
 * distributed 为真时额外使用平台用户目录。首次创建、修复及加密升级会写盘。
 * 成功返回种子及实际保护方式；密钥不可用、分片不足、冲突或 I/O 失败时抛错。
 * 不缓存种子，遇到并发写入冲突时最多尝试三次。
 */
function installationSeed(appId, dir, storage = systemStorage(), distributed = false) {
  const files = sharePaths(appId, dir, distributed)
  for (let attempt = 0; attempt < 3; attempt++) {
    const snapshot = files.map(read)
    const { seed, records } = prepare(appId, snapshot, storage)
    if (records.some(Boolean)) {
      try { publish(files, snapshot, records) }
      catch (e) {
        if (e.code === 'EEXIST') continue
        if (e.code === 'ERR_STORAGE_IO') throw e
        throw failure('ERR_STORAGE_IO', '分片写入失败', e)
      }
      const verified = prepare(appId, files.map(read), storage)
      if (verified.seed !== seed || verified.records.some(Boolean)) throw failure('ERR_SHARE_VERIFICATION', '分片写入校验失败')
    }
    return { seed, storage:storage ? 'safeStorage' : 'plaintext' }
  }
  throw failure('ERR_SHARE_CONFLICT', '分片更新冲突，请重试')
}
/** 显式重置时先暂存全部新分片，并为存在的旧文件建立同目录硬链接。
 * 调用方须保证独占写入。跨目录无法全局原子提交，普通异常按相反顺序回滚；
 * 若回滚本身失败则保留未恢复的备份，避免删除唯一可恢复的旧数据。
 */
function replaceSeed(appId, files, snapshot, storage) {
  const { seed, records } = prepare(appId, [null, null, null], storage)
  const pending = []
  const committed = []
  try {
    for (const [i, file] of files.entries()) {
      const entry = stage(file, i, records[i])
      pending.push(entry)
      if (snapshot[i] !== null) {
        const backup = entry.tmp + '.backup'
        fs.linkSync(file, backup)
        entry.backup = backup
      }
    }
    for (const entry of pending) {
      const { i, file, tmp } = entry
      if (read(file) !== snapshot[i]) throw failure('ERR_SHARE_CONFLICT', '重置期间分片已变更')
      if (entry.backup) {
        fs.renameSync(tmp, file)
        entry.tmp = null
      } else {
        fs.linkSync(tmp, file)
      }
      committed.push(entry)
    }
    const verified = prepare(appId, files.map(read), storage)
    if (verified.seed !== seed || verified.records.some(Boolean))
      throw failure('ERR_SHARE_VERIFICATION', '重置后分片校验失败')
  } catch (cause) {
    const failures = []
    for (const entry of committed.reverse()) {
      try {
        if (entry.backup) fs.renameSync(entry.backup, entry.file)
        else fs.unlinkSync(entry.file)
      } catch (error) {
        failures.push(error)
      } finally {
        // 恢复成功时备份已被移动；失败时留给调用方人工恢复。
        entry.backup = null
      }
    }
    if (failures.length) throw new AggregateError([cause, ...failures], '重置回滚不完整，请检查分片备份')
    throw cause
  } finally {
    const failures = []
    for (const { tmp, backup } of pending) {
      for (const file of [tmp, backup]) {
        if (!file) continue
        try { fs.unlinkSync(file) } catch (error) { failures.push(error) }
      }
    }
    if (failures.length) throw new AggregateError(failures, '分片临时文件清理失败，请检查目录')
  }
}

/** 仅显式重置已验证的 appId 对应的分片，允许缺失或损坏。已有密文时要求系统密钥服务可用，
 * 防止密钥环暂时锁定导致保护降级。成功不返回种子，异常由公共接口统一包装。
 */
function resetSeed(appId, dir, storage = systemStorage(), distributed = false) {
  const files = sharePaths(appId, dir, distributed)
  const snapshot = files.map(read)
  if (!storage && snapshot.some(text => text?.startsWith('v2:sealed:')))
    throw failure('ERR_SECURE_STORAGE_UNAVAILABLE', '系统密钥不可用，请恢复密钥服务')
  replaceSeed(appId, files, snapshot, storage)
}

module.exports = { installationSeed, resetSeed, selectStorage, sharePaths }
