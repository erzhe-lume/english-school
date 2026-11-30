/**
 * 账号备份的入口（历史文件名）。
 *
 * v0.70 把 705 行拆成两个方向：读在 `account-export.ts`，写在 `account-import.ts`，
 * 公共格式与清洗工具在 `account-shared.ts`。这里保留同名 re-export，
 * 路由与测试的 import 一行都不用改。
 */
export { buildAccountBackup } from './account-export'
export { applyAccountBackup, clearAccountData } from './account-import'
export { BACKUP_APP, BACKUP_VERSION, isOurBackup, oversizedField } from './account-shared'
export type { BackupShape, ImportedCounts } from './account-shared'
