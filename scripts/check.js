'use strict'
const fs = require('node:fs')
const assert = require('node:assert/strict')

// 校验各目标文件的魔数和机器类型，避免把宿主二进制误装入其他架构目录。
// 文件头通过只说明格式正确，仍需在目标操作系统验证实际加载。
for (const arch of ['x64', 'arm64']) {
  for (const os of ['win32', 'darwin', 'linux']) {
    const target = os + '-' + arch
    const data = fs.readFileSync('prebuilds/' + target + '/machine_code.node')
    // 旧版二进制的采集功能仍能运行，缺少插值入口只会在随机兜底时暴露。
    assert.ok(data.includes(Buffer.from('interpolate\0')), target + ' 缺少原生分片入口，请重新构建')
    const arm = arch === 'arm64'
    if (os === 'win32') {
      const pe = data.readUInt32LE(60)
      assert.equal(data.readUInt16LE(0), 0x5a4d, target)
      assert.equal(data.readUInt32LE(pe), 0x4550, target)
      assert.equal(data.readUInt16LE(pe + 4), arm ? 0xaa64 : 0x8664, target)
    } else if (os === 'linux') {
      assert.equal(data.readUInt32LE(0), 0x464c457f, target)
      assert.equal(data.readUInt16LE(18), arm ? 183 : 62, target)
    } else {
      assert.equal(data.readUInt32LE(0), 0xfeedfacf, target)
      assert.equal(data.readUInt32LE(4), arm ? 0x100000c : 0x1000007, target)
    }
  }
}
