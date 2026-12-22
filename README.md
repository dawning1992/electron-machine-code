# electron-machine-code

## 项目介绍

`electron-machine-code` 在 Electron 主进程中生成 **64 位大写十六进制机器码**。如果授权服务或浏览器已拿到机器码，可以直接解析它的生成策略，无需访问原设备。

| 使用场景 | 导入路径 | 接口 |
| --- | --- | --- |
| 获取机器码或查看采集来源 | `electron-machine-code` | `getMachineCode`、`getMachineCodeInfo` |
| 手动重置随机种子 | `electron-machine-code` | `resetMachineCodeSeed` |
| 解析已有机器码 | `electron-machine-code/strategy` | `getMachineCodeStrategy` |

两个入口共用一个 npm 包，均提供 TypeScript 类型声明。采集在本地完成，接口不会返回原始硬件序列号。许可证签发和授权校验由业务项目负责。

**6.0.0 变更**：重置接口要求传入 `appId`。模块不读取、迁移或删除旧版共享分片，首次使用随机兜底时会为每个产品创建新种子，原随机码会改变。机器码仍使用 v5 编码格式，策略解析方式不变。

## 安装方式

### 安装预编译包

将 `dist/electron-machine-code-6.0.0.tgz` 复制到业务项目的 `vendor/` 目录，在业务项目根目录执行以下命令。

```bash
npm install ./vendor/electron-machine-code-6.0.0.tgz
```

包发布到所用 npm 仓库后，也可直接执行 `npm install electron-machine-code`。

- **Electron 客户端**需要 Node-API 8 或更高版本。包内包含 Windows、macOS 和 Linux 的 x64、ARM64 预编译模块，按当前进程的操作系统和 CPU 架构自动加载，无需安装 C++ 编译器。macOS 最低构建目标为 11.0。银河麒麟复用对应架构的 Linux 模块。
- **浏览器和 Node.js 服务**只需导入 `/strategy` 子路径。该入口使用纯 JavaScript，不加载 Electron、原生模块或 Node.js 内置模块。

使用 electron-builder 时，请将主包保留为外部生产依赖，并将以下规则合并到现有配置，确保应用能加载原生文件。

```json
{
  "asarUnpack": ["**/node_modules/electron-machine-code/prebuilds/**/*.node"]
}
```

### 浏览器直接引入

无需 npm 或打包工具。将 `strategy/browser.js` 和 `strategy/noble-LICENSE.txt` 复制到页面所在目录，即可通过全局对象调用解析接口。

```html
<script src="./browser.js"></script>
<script>
  const code = 'A'.repeat(63) + 'B'
  const strategy = MachineCodeStrategy.getMachineCodeStrategy(code) // hardware
</script>
```

## 接口文档

四个接口均为同步函数。生成机器码或重置种子时，请在 Electron 主进程等待 `app.whenReady()` 完成。

### getMachineCode(appId, dir?)

返回一个长度为 64 的字符串，仅包含 `0–9` 和 `A–F`。如果还需要策略和具体来源，直接调用 `getMachineCodeInfo` 即可。

```js
const { app } = require('electron')
const { getMachineCode } = require('electron-machine-code')

app.whenReady().then(() => {
  const code = getMachineCode('com.example.product')
  // 将 code 传给业务模块。
}).catch(error => {
  if (error.code === 'ERR_INSUFFICIENT_SHARES') {
    console.error('无法恢复原机器码，请检查系统密钥或恢复同组分片备份。')
    return
  }
  console.error('获取机器码失败', error.code, error.message)
})
```

两个采集接口和重置接口使用相同的参数。

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `appId` | `string` | 是 | 必填的非空产品标识，区分大小写。不同产品应使用不同的固定值，采集和重置时须完全一致 |
| `dir` | `string` | 否 | 私有绝对目录。省略时分散存放，显式传入时只写指定目录的子目录。纯 Node.js 使用随机兜底时必须提供 |

参数无效、原生模块加载失败、分片不足以恢复或无法完成写入时，两个采集接口都会抛出异常。原生模块加载失败不会触发随机兜底。

### getMachineCodeInfo(appId, dir?)

一次采集同时返回机器码和生成信息。下例在主进程就绪后调用。

```js
const { getMachineCodeInfo } = require('electron-machine-code')

const { code, strategy, source, storage } = getMachineCodeInfo('com.example.product')
```

| 字段 | 说明 |
| --- | --- |
| `code` | 与相同参数、相同来源下的 `getMachineCode()` 返回值一致 |
| `strategy` | `hardware` 表示硬件标识，`system` 表示系统标识，`random` 表示持久化随机种子 |
| `source` | 实际选中的字段名或逻辑来源，例如 `IOPlatformUUID`、`MachineGuid`、`/etc/machine-id`、`machine-code.seed` |
| `storage` | 随机分片的存储方式为 `safeStorage`（逐片加密）或 `plaintext`（分片未加密）。硬件和系统策略返回 `null` |

### resetMachineCodeSeed(appId, dir?)

**每次成功调用都会生成新种子并替换三份分片。** 只有指定 `appId` 在当前目录布局下的随机机器码会改变，原绑定可能失效。其他产品的分片、硬件码和系统码不受影响。即使当前使用硬件码或系统码，显式调用仍会创建或替换兜底分片。

仅在用户已知晓后果、业务系统已确认重置权限且无法恢复原身份时调用。不要在捕获 `ERR_INSUFFICIENT_SHARES` 后自动执行，也不要向渲染进程暴露无权限检查的重置入口。

```js
const { resetMachineCodeSeed, getMachineCodeInfo } = require('electron-machine-code')

// 仅在主进程就绪、业务授权和用户确认均已完成后执行。
const appId = 'com.example.product'
resetMachineCodeSeed(appId)
const current = getMachineCodeInfo(appId)
```

- **参数**与采集接口一致，必须传入 `appId`。采集时省略目录，重置时也必须省略。若采集时传入目录，则使用 `resetMachineCodeSeed(appId, dir)`。纯 Node.js 必须传入目录。
- **返回值**为 `void`。成功后重新调用采集接口即可获取当前机器码，实际来源仍由采集优先级决定。
- **写入和恢复**要求独占这组分片，目录需支持硬链接。先暂存三份新分片，再逐个替换并回读校验。旧分片不足两份也可重置。已有密文但系统密钥服务不可用时拒绝降级。
- **失败处理** 替换或校验失败时尝试回滚。跨目录写入没有全局事务，进程异常退出、回滚或临时文件清理失败时，可能已写入新种子或留下备份。请先检查 `error.cause` 和分片状态，避免自动重试。回滚失败保留的 `.backup` 文件应作为敏感数据保护。

### 采集与重置错误码

采集和重置失败时会同步抛出异常。请按 `error.code` 处理业务分支，`error.message` 用于提示。TypeScript 可从主入口导入类型 `MachineCodeError` 和 `MachineCodeErrorCode`。存在底层异常时，可通过 `error.cause` 在本地排查，例如用 `error.cause?.code` 查看 `EACCES` 或 `ENOSPC`。底层异常可能包含本机路径。

| 错误码 | 触发条件 | 建议处理 |
| --- | --- | --- |
| `ERR_SEED_RESET_FAILED` | 重置种子时准备、写入、校验或清理失败 | 检查 `error.cause` 和现有分片，禁止自动重试 |
| `ERR_INSUFFICIENT_SHARES` | 已存在分片，但无法解密或校验出两份同组有效分片 | 保留剩余文件，检查密钥或恢复同组备份 |
| `ERR_SECURE_STORAGE_UNAVAILABLE` | 密钥服务探测失败，或读取已有密文时服务不可用 | 解锁或恢复系统密钥服务后重试 |
| `ERR_SHARE_ENCRYPTION` | 新分片加密或密钥回读失败 | 检查密钥环和应用访问权限 |
| `ERR_STORAGE_IO` | 用户目录获取、分片读写失败或文件类型异常 | 检查目录权限、磁盘空间和硬链接支持 |
| `ERR_SHARE_VERIFICATION` | 分片写入后回读的种子不一致，或仍有分片需修复 | 检查并发写入及文件完整性 |
| `ERR_SHARE_CONFLICT` | 连续三次发布分片均遇到写入冲突 | 确保只有一个进程写入，再重试 |
| `ERR_INVALID_ARGUMENT` | 产品标识为空、目录参数无效或纯 Node.js 兜底缺少目录 | 传入非空产品标识和有效绝对路径 |
| `ERR_ELECTRON_NOT_READY` | 兜底存储在主进程就绪前或错误进程中调用 | 在 Electron 主进程等待 `app.whenReady()` |
| `ERR_NATIVE_MODULE` | 原生模块加载、采集或分片运算失败 | 检查 Node-API 版本、目标架构和 ASAR 解包配置 |

**丢失两份分片时不会自动换码。** 如果三份全部不存在，模块会按首次使用生成新种子。请勿通过清空目录处理恢复异常。策略解析接口不使用上述错误码，输入无效时返回 `null`。

### getMachineCodeStrategy(code)

接收完整的 v5 机器码，不需要 `appId`。支持 ES Module 和 CommonJS。

```js
import { getMachineCodeStrategy } from 'electron-machine-code/strategy'

const code = 'A'.repeat(63) + 'B'
const strategy = getMachineCodeStrategy(code) // hardware
```

```js
const { getMachineCodeStrategy } = require('electron-machine-code/strategy')
```

解析成功时返回 `hardware`、`system` 或 `random`，格式或策略标签无效时返回 `null`。如果需要追溯具体字段和存储方式，请在生成时保存 `getMachineCodeInfo()` 的结果。

**策略标签不能用于验真。** 旧版机器码或其他字符串可能碰巧符合 v5 规则。业务系统应单独记录格式版本，并独立验证授权。

## 机器码生成方式

### 1. 选择有效标识

C++ 原生模块按平台采集候选值。模块会清理格式，过滤全零、重复字符和常见固件占位值，然后按下表顺序选取**第一个有效标识**。每次调用都重新选择来源。

| 操作系统 | 硬件标识，优先使用 | 系统标识，硬件不可用时使用 |
| --- | --- | --- |
| Windows | SMBIOS UUID | MachineGuid |
| macOS | IOPlatformUUID | 无，直接进入随机兜底 |
| Linux、银河麒麟 | DMI UUID → 设备树序列号 → 主板序列号 | `/etc/machine-id` → `/var/lib/dbus/machine-id` |

### 2. 随机兜底与二取三分片

常规采集仅在硬件和系统标识都不可用时读写随机种子。显式重置不受此限制。首次使用时生成 256 位随机种子。C++ 原生模块使用 Shamir 二取三方案，把种子拆成三份，**任意两份有效分片都能恢复同一个种子**。接口中的 `source: 'machine-code.seed'` 表示逻辑来源，完整种子仅在内存中恢复，不写入单独文件。

每份分片的 HMAC-SHA256 校验覆盖 `appId`、位置、存储模式和整组数据。即使两个产品使用相同的目录，也会各自生成独立种子，直接复制整组分片到另一个产品的目录无法通过校验。读取时逐对恢复并检查两份校验值，避免把不同组的分片拼在一起。自动修复仅在使用随机兜底时触发，不运行后台任务。

| 读取结果 | 模块行为 |
| --- | --- |
| 三份有效 | 恢复原种子，保持机器码稳定 |
| 两份有效，另一份丢失、损坏或混入其他组 | 用原组数据补回第三份，并重新读取校验 |
| 分片文件存在，但找不到两份有效的同组分片 | 抛出异常，保留现有文件。请恢复同组备份 |
| 已加密但系统密钥不可用 | 抛出异常，不降级写入明文 |
| 三个分片文件全部不存在 | 按首次使用处理，生成新种子。无法区分首次使用与全部删除 |

#### 分片存放位置

**每个产品使用独立的摘要目录**。文件名依次为 `machine-code.seed.1`、`machine-code.seed.2`、`machine-code.seed.3`。路径中的 `<id>` 是 64 位小写十六进制 SHA-256 摘要，目录名不会直接包含产品标识。

- 省略 `dir` 时，`<id>` 根据 `JSON.stringify([appId, path.resolve(userData)])` 计算，其中 `userData` 为 `app.getPath('userData')`。第一份位于 `<userData>/machine-code/<id>/`，另两份按下表存放。
- 显式指定 `dir` 时，`<id>` 根据 `JSON.stringify([appId])` 计算。三份分别位于 `<dir>/machine-code/<id>/1/`、`<dir>/machine-code/<id>/2/`、`<dir>/machine-code/<id>/3/`。

| 系统 | 第二份目录 | 第三份目录 |
| --- | --- | --- |
| Windows | `%LOCALAPPDATA%/electron-machine-code/<id>` | `%USERPROFILE%/.electron-machine-code/<id>` |
| macOS | `~/Library/Preferences/electron-machine-code/<id>` | `~/.electron-machine-code/<id>` |
| Linux、银河麒麟 | `$XDG_DATA_HOME/electron-machine-code/<id>` | `$XDG_STATE_HOME/electron-machine-code/<id>` |

Linux 默认使用 `~/.local/share` 和 `~/.local/state`。显式传入 userData 和省略 `dir` 使用不同布局，采集与重置时请保持一致。彻底清理数据时需处理全部三份，单独删除一份会触发修复。

#### 分片加密与写入

- 优先通过 Electron `safeStorage` 逐片加密。首次生成时若无可用的系统密钥服务，依赖用户目录权限保护未加密的分片。Linux 的 `basic_text` 不视为安全存储。密钥服务可用后，下次成功读取时自动加密原分片。
- 文件目录应受信任且可写，首次创建和补回缺失分片需要文件系统支持硬链接。单文件写入使用同目录临时文件，跨目录写入没有全局事务。读写或修复失败时会抛错，应先排查权限、磁盘及密钥服务，避免直接清空目录。

### 3. 生成 64 位机器码

v5 以 `appId` 作为 HMAC-SHA256 的密钥，对来源标识和规范化后的值计算摘要。取大写十六进制摘要的前 63 位，再结合这 63 位和生成策略计算最后一位。因此同一种策略也会出现不同尾号，读取策略请使用 `getMachineCodeStrategy()`。

### 稳定性与限制

- 产品标识、选中的来源及其值保持一致时，机器码保持一致。读取权限变化、更换主板或重装系统都可能改变来源或取值。
- 更换用户或切换目录可能导致变码。分片可以降低复制单个文件的风险，但持有两份同组未加密分片，或能解密两份密文的用户，仍能恢复种子。分片校验不能阻止整组替换或完整克隆。
- 批量部署的系统镜像或重复的固件标识可能让多台设备生成相同机器码。
