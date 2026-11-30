import { readSetting, writeSetting } from './storage'

/**
 * 「进过主界面」的标记。
 *
 * 单独放一个模块：`App.tsx` 要在首屏判断它，而开始页本身是懒加载的 chunk，
 * 从页面模块里 import 会把整页拉进首包。
 */
export const LANDING_ENTERED_KEY = 'es:entered'

export function hasEnteredApp(): boolean {
  return readSetting(LANDING_ENTERED_KEY) === '1'
}

export function markEnteredApp(): void {
  writeSetting(LANDING_ENTERED_KEY, '1')
}
