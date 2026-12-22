const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { getMachineCode, getMachineCodeInfo, getMachineCodeStrategy, resetMachineCodeSeed } = require('./')
const { installationSeed, resetSeed, selectStorage, sharePaths } = require('./storage')
const binding = require('./native')
const id = '0123456789abcdef0123456789abcdef'

function temp(t) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'mc-'))
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }))
  return dir
}

test('本机稳定性、产品隔离与接口一致性', t => {
  const dir = temp(t)
  assert.equal(getMachineCodeInfo('demo', dir).code, getMachineCode('demo', dir))
  const code = getMachineCode('demo', dir)
  assert.match(code, /^[0-9A-F]{64}$/)
  assert.equal(code, getMachineCode('demo', dir))
  assert.notEqual(code, getMachineCode('other', dir))
  assert.throws(() => getMachineCode(''), TypeError)
})

test('原生候选优先级、占位值与持久化兜底', t => {
  const dir = temp(t)
  const original = require.cache[binding].exports
  t.after(() => { require.cache[binding].exports = original })
  const read = raw => {
    require.cache[binding].exports = Object.assign(() => raw, { interpolate:original.interpolate })
    return getMachineCode('demo', dir)
  }
  const info = () => getMachineCodeInfo('demo', dir)
  for (const key of ['platform', 'smbios', 'device', 'board', 'windows', 'linux', 'dbus']) {
    const strategy = ['windows', 'linux', 'dbus'].includes(key) ? 'system' : 'hardware'
    const prefix = require('node:crypto').createHmac('sha256', 'demo')
      .update(JSON.stringify([key === 'dbus' ? 'linux' : key, id])).digest('hex').slice(0, 63).toUpperCase()
    const code = read({[key]:id})
    assert.equal(code.slice(0, 63), prefix)
    assert.equal(info().code, code)
    assert.equal(getMachineCodeStrategy(code), strategy)
  }
  const tails = new Set()
  for (let i = 0; i < 32; i++) {
    const value = read({ board:'SERIAL-' + i })
    assert.equal(getMachineCodeStrategy(value), 'hardware')
    tails.add(value[63])
  }
  assert.ok(tails.size > 3)
  const system = read({linux:id})
  assert.deepEqual(info(), { code:system, strategy:'system', source:'/etc/machine-id', storage:null })
  assert.equal(read({smbios:'f'.repeat(32), board:'To be filled by O.E.M.', dbus:id}), system)
  assert.equal(info().source, '/var/lib/dbus/machine-id')
  assert.notEqual(read({device:'ABC123456', linux:id}), system)
  assert.equal(read({smbios:id, windows:id}), read({smbios:id.toUpperCase()}))
  assert.deepEqual(info(), { code:read({smbios:id}), strategy:'hardware', source:'SMBIOS UUID', storage:null })
  assert.deepEqual(fs.readdirSync(dir), [])
  const code = read({})
  assert.match(code, /^[0-9A-F]{64}$/)
  assert.equal(getMachineCodeStrategy(code), 'random')
  assert.equal(code, read({}))
  assert.deepEqual(info(), { code, strategy:'random', source:'machine-code.seed', storage:'plaintext' })
  fs.writeFileSync(sharePaths('demo', dir, false)[0], 'bad')
  assert.equal(read({}), code)
})

test('密钥不可用时不覆盖密文', t => {
  const dir = temp(t)
  const storage = { encryptString:s => Buffer.from(s), decryptString:b => b.toString() }
  const seed = installationSeed('demo', dir, storage)
  assert.throws(() => installationSeed('demo', dir, null), { code:'ERR_SECURE_STORAGE_UNAVAILABLE' })
  assert.equal(seed.storage, 'safeStorage')
  assert.deepEqual(installationSeed('demo', dir, storage), seed)
  assert.equal(selectStorage({isEncryptionAvailable:() => true,
    getSelectedStorageBackend:() => 'basic_text'}, 'linux'), null)
})

test('策略解析拒绝错误格式和未分配的标签', () => {
  for (const code of [null, '', 'a'.repeat(64), 'A'.repeat(65)]) assert.equal(getMachineCodeStrategy(code), null)
  const values = [...'0123456789ABCDEF'].map(tail => getMachineCodeStrategy('A'.repeat(63) + tail))
  assert.deepEqual(values.filter(Boolean).sort(), ['hardware', 'random', 'system'])
})

test('独立入口与主包解析 v5 固定样本一致', () => {
  const parse = require('electron-machine-code/strategy').getMachineCodeStrategy
  for (const [tail, expected] of [['9','random'], ['A','system'], ['B','hardware'], ['C',null]]) {
    const input = 'A'.repeat(63) + tail
    assert.equal(parse(input), expected)
    assert.equal(getMachineCodeStrategy(input), expected)
  }
})

test('浏览器脚本、ESM 和 CommonJS 与 v5 旧规则一致', async () => {
  const vm = require('node:vm')
  const context = vm.createContext({})
  vm.runInContext(fs.readFileSync('./strategy/browser.js', 'utf8'), context)
  const parsers = [
    context.MachineCodeStrategy.getMachineCodeStrategy,
    (await import('electron-machine-code/strategy')).getMachineCodeStrategy,
    require('electron-machine-code/strategy').getMachineCodeStrategy
  ]
  // 仅在测试中使用旧版 Node.js 算法，覆盖所有尾号和未分配标签。
  for (let i = 0; i < 64; i++) {
    const prefix = i.toString(16).toUpperCase().padStart(63, 'A')
    const mask = require('node:crypto').createHash('sha256').update(prefix, 'ascii').digest()[0] & 15
    for (let tail = 0; tail < 16; tail++) {
      const code = prefix + tail.toString(16).toUpperCase()
      const expected = ['hardware', 'system', 'random'][tail ^ mask] ?? null
      for (const parse of parsers) assert.equal(parse(code), expected)
    }
  }
})

test('原生二取三插值与坐标校验', () => {
  const { interpolate } = require(binding)
  const frame = Buffer.alloc(130)
  frame[1] = 1
  frame.fill(0x57, 2, 34)
  frame.fill(0xd4, 34, 66)
  interpolate(frame)
  // 斜率为 0x83，乘 2 后按 0x11b 约简到 0x1d。
  assert.equal(frame[66], 0x57 ^ 0x1d)
  assert.equal(frame[98], 0x57 ^ 0x1d ^ 0x83)
  assert.throws(() => interpolate(Buffer.alloc(130)), TypeError)
  assert.throws(() => interpolate(Buffer.alloc(12)), TypeError)
})

test('任意两份恢复原种子，补回缺失、损坏、错位或跨组替换的单片', t => {
  const dir = temp(t), other = temp(t)
  const initial = installationSeed('demo', dir, null)
  installationSeed('demo', other, null)
  const files = sharePaths('demo', dir, false)
  const originals = files.map(file => fs.readFileSync(file, 'utf8'))
  assert.equal(fs.existsSync(path.join(dir, 'machine-code.seed')), false)
  for (const [i, file] of files.entries()) {
    const body = Buffer.from(originals[i].split(':')[2], 'base64').toString()
    assert.ok(!body.includes(initial.seed))
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)
    const changed = body.slice(0, -1) + (body.endsWith('0') ? '1' : '0')
    for (const replacement of [null, 'broken', 'v2:local:' + Buffer.from(changed).toString('base64'),
      originals[(i+1)%3], fs.readFileSync(sharePaths('demo', other, false)[i])]) {
      if (replacement === null) fs.unlinkSync(file)
      else fs.writeFileSync(file, replacement)
      assert.deepEqual(installationSeed('demo', dir, null), initial)
      assert.equal(fs.readFileSync(file, 'utf8'), originals[i])
    }
  }
})

test('一份幸存或两份损坏时拒绝覆盖，不自动换码', t => {
  const dir = temp(t)
  installationSeed('demo', dir, null)
  const [a,b,c] = sharePaths('demo', dir, false)
  const before = fs.readFileSync(a)
  fs.unlinkSync(b)
  fs.unlinkSync(c)
  assert.throws(() => installationSeed('demo', dir, null), { code:'ERR_INSUFFICIENT_SHARES' })
  assert.ok(!fs.existsSync(b) && !fs.existsSync(c))
  fs.writeFileSync(b, 'broken')
  fs.writeFileSync(c, 'bad')
  assert.throws(() => installationSeed('demo', dir, null), { code:'ERR_INSUFFICIENT_SHARES' })
  assert.deepEqual(fs.readFileSync(a), before)
  assert.equal(fs.readFileSync(b, 'utf8'), 'broken')
})

test('分片加密升级失败时不写盘，恢复后不降级', t => {
  const vault = new Map()
  const storage = {
    encryptString(text) {
      const key = require('node:crypto').randomBytes(32)
      vault.set(key.toString('hex'), text)
      return key
    },
    decryptString(data) {
      const value = vault.get(data.toString('hex'))
      if (!value) throw Error('密钥不匹配')
      return value
    }
  }
  for (const sealed of [true, false]) {
    const dir = temp(t)
    const files = sharePaths('demo', dir, false)
    const { seed } = installationSeed('demo', dir, sealed ? storage : null)
    if (!sealed) {
      const before = files.map(file => fs.readFileSync(file))
      assert.throws(() => installationSeed('demo', dir, {encryptString() { throw Error('加密失败') }}), { code:'ERR_SHARE_ENCRYPTION' })
      assert.deepEqual(files.map(file => fs.readFileSync(file)), before)
    }
    assert.deepEqual(installationSeed('demo', dir, storage), { seed, storage:'safeStorage' })
    for (const file of files) assert.match(fs.readFileSync(file,'utf8'), /^v2:sealed:/)
    fs.writeFileSync(files[1], 'v2:sealed:AAAA')
    assert.equal(installationSeed('demo', dir, storage).seed, seed)
    fs.unlinkSync(files[2])
    assert.throws(() => installationSeed('demo', dir, null), { code:'ERR_SECURE_STORAGE_UNAVAILABLE' })
    assert.equal(installationSeed('demo', dir, storage).seed, seed)
  }
})

test('默认目录分散存储，显式目录保持隔离', t => {
  const home = temp(t), dir = path.join(home, 'profile')
  for (const platform of ['win32','darwin','linux']) {
    const files = sharePaths('demo', dir, true, platform, home, {})
    const second = sharePaths('other', dir, true, platform, home, {})
    assert.equal(new Set([...files, ...second]).size, 6)
    assert.equal(new Set(files.map(file => path.dirname(file))).size, 3)
    assert.equal(files.filter(file => file.startsWith(dir + path.sep)).length, 1)
  }
  assert.ok(sharePaths('demo', dir, false).every(file => file.startsWith(dir + path.sep)))
})

test('首次写入中断时撤销单片，重试可正常初始化', t => {
  const dir = temp(t)
  const link = fs.linkSync
  let writes = 0
  const stub = t.mock.method(fs, 'linkSync', (...args) => {
    if (++writes === 2) throw Object.assign(Error('设备写入失败'), { code:'ENOSPC' })
    return link(...args)
  })
  assert.throws(() => installationSeed('demo', dir, null), error =>
    error.code === 'ERR_STORAGE_IO' && error.cause.code === 'ENOSPC')
  stub.mock.restore()
  assert.ok(sharePaths('demo', dir, false).every(file => !fs.existsSync(file)))
  const initial = installationSeed('demo', dir, null)
  assert.deepEqual(installationSeed('demo', dir, null), initial)
})

test('初始化和恢复只使用分片，不读取或删除同名单文件', t => {
  const dir = temp(t)
  const file = path.join(dir, 'machine-code.seed')
  const value = 'local:' + id.repeat(2)
  fs.writeFileSync(file, value)
  const initial = installationSeed('demo', dir, null)
  assert.notEqual(initial.seed, id.repeat(2))
  assert.equal(fs.readFileSync(file, 'utf8'), value)
  fs.writeFileSync(file, 'bad')
  assert.deepEqual(installationSeed('demo', dir, null), initial)
  assert.equal(fs.readFileSync(file, 'utf8'), 'bad')
})

test('两个采集接口返回一致的异常码，分片不足时保留原文件', t => {
  const dir = temp(t)
  const original = require(binding)
  t.after(() => { require.cache[binding].exports = original })
  require.cache[binding].exports = Object.assign(() => ({}), { interpolate:original.interpolate })
  getMachineCode('demo', dir)
  const [a,b,c] = sharePaths('demo', dir, false)
  const before = fs.readFileSync(a)
  fs.unlinkSync(b)
  fs.unlinkSync(c)
  for (const collect of [getMachineCode, getMachineCodeInfo]) {
    assert.throws(() => collect('demo', dir), { code:'ERR_INSUFFICIENT_SHARES', message:/不足两份/ })
    assert.throws(() => collect('demo', null), { name:'TypeError', code:'ERR_INVALID_ARGUMENT' })
    assert.throws(() => collect('demo'), { code:'ERR_INVALID_ARGUMENT' })
  }
  assert.deepEqual(fs.readFileSync(a), before)
  assert.ok(!fs.existsSync(b) && !fs.existsSync(c))
  require.cache[binding].exports = () => { throw Error('采集失败') }
  assert.throws(() => getMachineCode('demo', dir), { code:'ERR_NATIVE_MODULE' })
})

test('分片并发冲突重试三次后返回标准错误码', t => {
  const dir = temp(t)
  const stub = t.mock.method(fs, 'linkSync', () => {
    throw Object.assign(Error('文件已存在'), { code:'EEXIST' })
  })
  assert.throws(() => installationSeed('demo', dir, null), { code:'ERR_SHARE_CONFLICT' })
  assert.equal(stub.mock.callCount(), 3)
})

test('显式重置支持空目录和单片残留，仅改变指定产品的随机码', t => {
  const dir = temp(t), other = temp(t)
  const original = require(binding)
  t.after(() => { require.cache[binding].exports = original })
  let raw = {}
  require.cache[binding].exports = Object.assign(() => raw, { interpolate:original.interpolate })
  assert.equal(resetMachineCodeSeed('demo', dir), undefined)
  const before = getMachineCode('demo', dir)
  const otherCode = getMachineCode('other', dir)
  const otherFiles = sharePaths('other', dir, false)
  const untouched = otherFiles.map(file => fs.readFileSync(file))
  assert.notEqual(installationSeed('demo', dir, null).seed, installationSeed('other', dir, null).seed)
  const isolated = getMachineCode('demo', other)
  const files = sharePaths('demo', dir, false)
  fs.unlinkSync(files[0])
  fs.unlinkSync(files[2])
  assert.throws(() => getMachineCode('demo', dir), {code:'ERR_INSUFFICIENT_SHARES'})
  resetMachineCodeSeed('demo', dir)
  assert.ok(files.every(file => fs.existsSync(file)))
  const after = getMachineCode('demo', dir)
  assert.notEqual(after, before)
  assert.deepEqual(otherFiles.map(file => fs.readFileSync(file)), untouched)
  assert.equal(getMachineCode('other', dir), otherCode)
  assert.equal(getMachineCode('demo', other), isolated)
  fs.unlinkSync(files[1])
  assert.equal(getMachineCode('demo', dir), after)
  for (raw of [{smbios:id}, {linux:id}]) {
    const code = getMachineCode('demo', dir)
    resetMachineCodeSeed('demo', dir)
    assert.equal(getMachineCode('demo', dir), code)
  }
  for (const invalid of [undefined, null, '', '   ', 1])
    assert.throws(() => resetMachineCodeSeed(invalid, dir), {code:'ERR_INVALID_ARGUMENT'})
  for (const invalid of [undefined, null, 'relative', 1])
    assert.throws(() => resetMachineCodeSeed('demo', invalid), {code:'ERR_INVALID_ARGUMENT'})
})

test('重置替换中断时还原原始文件与缺失状态，保留底层异常', t => {
  const dir = temp(t)
  const initial = installationSeed('demo', dir, null)
  const files = sharePaths('demo', dir, false)
  fs.unlinkSync(files[0])
  const before = files.slice(1).map(file => fs.readFileSync(file))
  const rename = fs.renameSync
  const stub = t.mock.method(fs, 'renameSync', (src, dst) => {
    if (dst === files[2]) throw Object.assign(Error('模拟写入失败'), {code:'EIO'})
    rename(src, dst)
  })
  assert.throws(() => resetMachineCodeSeed('demo', dir), error =>
    error.code === 'ERR_SEED_RESET_FAILED' && error.cause.code === 'EIO')
  stub.mock.restore()
  assert.ok(!fs.existsSync(files[0]))
  assert.deepEqual(files.slice(1).map(file => fs.readFileSync(file)), before)
  assert.deepEqual(installationSeed('demo', dir, null), initial)
  for (const file of files) assert.deepEqual(fs.readdirSync(path.dirname(file)), [path.basename(file)])
})

test('密文重置拒绝降级，回读异常恢复旧分片，成功后仍为加密存储', t => {
  const dir = temp(t)
  const storage = { encryptString:s => Buffer.from(s), decryptString:b => b.toString() }
  const initial = installationSeed('demo', dir, storage)
  assert.throws(() => resetMachineCodeSeed('demo', dir), error =>
    error.code === 'ERR_SEED_RESET_FAILED' && error.cause.code === 'ERR_SECURE_STORAGE_UNAVAILABLE')
  let calls = 0
  assert.throws(() => resetSeed('demo', dir, {
    ...storage,
    decryptString(data) {
      if (++calls > 3) throw Error('模拟回读失败')
      return data.toString()
    }
  }), {code:'ERR_INSUFFICIENT_SHARES'})
  assert.deepEqual(installationSeed('demo', dir, storage), initial)
  resetSeed('demo', dir, storage)
  const next = installationSeed('demo', dir, storage)
  assert.notEqual(next.seed, initial.seed)
  assert.equal(next.storage, 'safeStorage')
})

test('跨产品复制整组分片无法通过校验，产品标识不会作为路径拼接', t => {
  const dir = temp(t)
  const product = '../demo/../../other'
  const files = sharePaths(product, dir, false)
  const target = sharePaths('other', dir, false)
  assert.ok(files.every(file => file.startsWith(dir + path.sep)))
  const source = installationSeed(product, dir, null)
  installationSeed('other', dir, null)
  files.forEach((file, i) => fs.copyFileSync(file, target[i]))
  assert.throws(() => installationSeed('other', dir, null), {code:'ERR_INSUFFICIENT_SHARES'})
  assert.deepEqual(installationSeed(product, dir, null), source)
})

test('同目录不同产品的加密分片分别重置，不读取无产品标识的分片', t => {
  const dir = temp(t)
  const storage = { encryptString:s => Buffer.from(s), decryptString:b => b.toString() }
  const old = path.join(dir, 'machine-code', '1', 'machine-code.seed.1')
  fs.mkdirSync(path.dirname(old), {recursive:true})
  fs.writeFileSync(old, 'unscoped')
  const first = installationSeed('demo', dir, storage)
  const second = installationSeed('Demo', dir, storage)
  resetSeed('demo', dir, storage)
  assert.notEqual(installationSeed('demo', dir, storage).seed, first.seed)
  assert.deepEqual(installationSeed('Demo', dir, storage), second)
  assert.equal(fs.readFileSync(old, 'utf8'), 'unscoped')
})
