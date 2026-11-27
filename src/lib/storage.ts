/**
 * localStorage 的安全封装。
 *
 * 为什么需要：Safari 开启「阻止所有 Cookie」、iOS 隐私模式、以及配额写满时，
 * `localStorage.getItem()` 本身就会抛 SecurityError / QuotaExceededError。
 * 这些偏好在组件初始化时读取（useState 的初始值里），一旦抛错整棵树都渲染不出来，
 * 用户看到的是白屏而不是「设置没生效」。
 *
 * 所以：读失败就当没存过，写失败就当没写，界面继续工作。
 */

export function readSetting(key: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeSetting(key: string, value: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // 存不下不影响本次会话内的使用。
  }
}

export function removeSetting(key: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(key)
  } catch {
    // 同上。
  }
}

/** 读一个数字型偏好，解析不了就用 fallback。 */
export function readNumber(key: string, fallback: number): number {
  const raw = readSetting(key)
  if (raw === null) return fallback
  const value = Number(raw)
  return Number.isFinite(value) ? value : fallback
}
