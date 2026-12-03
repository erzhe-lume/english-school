// 三种输入形态分开对待：手机（底部导航）、平板（触摸 + 641–1200）、桌面。
// 平板的差别不是「窄一点的桌面」——它会用笔、会用手掌压屏幕、会用手指滚页，
// 所以批注这层必须按输入方式分叉，而不是照抄桌面。
export type DeviceMode = 'phone' | 'tablet' | 'desktop'

export function readDeviceMode(
  width = window.innerWidth,
  coarse = window.matchMedia('(pointer: coarse)').matches,
): DeviceMode {
  if (width <= 640) return 'phone'
  if (width <= 1200 && coarse) return 'tablet'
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
