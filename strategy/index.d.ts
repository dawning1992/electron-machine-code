/**
 * 纯函数，仅适用于已知版本为 v5 的 64 位大写十六进制机器码。
 * 返回策略名称，格式或标签无效时返回 null。无法验证版本及真实性。
 */
export function getMachineCodeStrategy(code: string): 'hardware' | 'system' | 'random' | null
