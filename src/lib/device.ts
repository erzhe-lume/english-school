// 三种输入形态分开对待：手机（底部导航）、平板（触摸 + 641–1200）、桌面。
// 平板的差别不是「窄一点的桌面」——它会用笔、会用手掌压屏幕、会用手指滚页，
// 所以批注这层必须按输入方式分叉，而不是照抄桌面。
export type DeviceMode = 'phone' | 'tablet' | 'desktop'

export function readDeviceMode(
  width = window.innerWidth,
  coarse = window.matchMedia('(pointer: coarse)').matches,
): DeviceMode {
  if (width <= 640) return 'phone'
  // 1280/1366 的横屏平板（iPad Pro 12.9 横放 1366、Surface 1280）也是平板：
  // 它们用笔、用手指滚，只是比竖屏宽。判「平板」看的是指针粗细，不是宽度上限。
  if (width <= 1366 && coarse) return 'tablet'
  return 'desktop'
}

export function watchDeviceMode(onChange: (mode: DeviceMode) => void) {
  const apply = () => onChange(readDeviceMode())
  apply()
  const query = window.matchMedia('(pointer: coarse)')
  window.addEventListener('resize', apply)
  query.addEventListener?.('change', apply)
  return () => {
    window.removeEventListener('resize', apply)
    query.removeEventListener?.('change', apply)
  }
}
