/** 采集和重置接口的稳定错误码。业务逻辑应判断 code，避免匹配中文提示。 */
export type MachineCodeErrorCode =
  | 'ERR_INVALID_ARGUMENT'
  | 'ERR_ELECTRON_NOT_READY'
  | 'ERR_NATIVE_MODULE'
  | 'ERR_INSUFFICIENT_SHARES'
  | 'ERR_SECURE_STORAGE_UNAVAILABLE'
  | 'ERR_SHARE_ENCRYPTION'
  | 'ERR_STORAGE_IO'
  | 'ERR_SHARE_VERIFICATION'
  | 'ERR_SHARE_CONFLICT'
  | 'ERR_SEED_RESET_FAILED'

/** 采集和重置错误的类型声明。可选 cause 保存底层异常，可能包含本地路径。 */
export interface MachineCodeError extends Error {
  readonly code: MachineCodeErrorCode
  readonly cause?: unknown
}

/**
 * 在 Electron 主进程 ready 后同步生成 64 位大写十六进制机器码。
 * 请使用 getMachineCodeStrategy 解析策略。
 * @param appId 固定产品标识。更改产品标识或设备来源可能导致变码。
 * @param dir 私有绝对目录，显式传入时仅使用其子目录，省略时分散到用户目录。纯 Node 兜底时必填。
 * 仅随机兜底时创建或修复二取三分片。有效分片不足时抛错。
 * @throws {MachineCodeError} 参数错误、原生模块加载、存储或解密失败时抛错。
 */
export function getMachineCode(appId: string, dir?: string): string

/** 同次采集的 64 位大写十六进制机器码与来源，不含原始标识。 */
export type MachineCodeInfo = { code: string } & (
  | { strategy: 'hardware'; source: 'IOPlatformUUID' | 'SMBIOS UUID' | 'device-tree serial-number' | 'board_serial'; storage: null }
  | { strategy: 'system'; source: 'MachineGuid' | '/etc/machine-id' | '/var/lib/dbus/machine-id'; storage: null }
  | { strategy: 'random'; source: 'machine-code.seed'; storage: 'safeStorage' | 'plaintext' }
)

/**
 * 主进程 ready 后同步获取机器码和实际来源，与 getMachineCode 共用派生规则。
 * @param appId 固定产品标识。
 * @param dir 与 getMachineCode 使用相同目录约定。仅随机兜底时读写分片。
 * @returns 当前采集结果，无法查询历史机器码的来源。
 * @throws {MachineCodeError} 参数、原生模块、存储或解密失败时抛错。
 */
export function getMachineCodeInfo(appId: string, dir?: string): MachineCodeInfo

export { getMachineCodeStrategy } from './strategy/index'

/**
 * 由业务方确认权限后在主进程同步重置随机种子。须独占写入，不可自动重试。
 * 仅改变指定产品在该目录布局中的随机码，不影响其他产品、硬件码和系统码。
 * @param appId 与采集时完全一致的非空产品标识。
 * @param dir 与采集相同的私有绝对目录，省略时使用 Electron 默认分散布局。
 * @throws {MachineCodeError} 产品标识或目录无效、环境未就绪或重置失败。失败时检查 cause 和分片状态。
 */
export function resetMachineCodeSeed(appId: string, dir?: string): void
