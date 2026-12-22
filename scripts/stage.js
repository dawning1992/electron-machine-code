'use strict'
const fs = require('node:fs')
const path = require('node:path')

// 维护者在目标机器本地编译时使用，交叉构建由 cross.sh 独立处理。
const dir = path.join('prebuilds', process.platform + '-' + process.arch)
fs.mkdirSync(dir, { recursive:true })
fs.copyFileSync('build/Release/machine_code.node', path.join(dir, 'machine_code.node'))
