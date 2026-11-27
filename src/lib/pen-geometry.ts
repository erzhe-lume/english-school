/**
 * 批注与笔迹的坐标换算。抽出来单独放，是因为它出错时最难复现：
 * 坐标一旦按设备像素存盘，换屏、旋转、缩放之后整页批注都会错位。
 * 约定：存盘一律用 0–1 的归一化坐标（相对批注容器），渲染时再乘回当前尺寸。
 */

export interface NormalizedPoint {
  x: number
  y: number
}

export interface RectLike {
  left: number
  top: number
  width: number
  height: number
}

/**
 * 把指针的视口坐标换成本地归一化坐标。
 * rect 尺寸为 0（容器还没布局、被 display:none 隐藏）时返回 null —— 这种时候
 * 算出来的坐标是 NaN 或无穷大，落库会污染整份批注。
 */
export function clampPoint(clientX: number, clientY: number, rect: RectLike): NormalizedPoint | null {
  if (!rect.width || !rect.height) return null
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null
  return {
    x: Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)),
    y: Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)),
  }
}

/**
 * 橡皮擦命中判定：归一化坐标要先乘回当前像素尺寸再比距离，
 * 阈值以像素计，这样在窄屏上擦除手感与宽屏一致。
 */
export function strokeNear(
  points: ReadonlyArray<readonly number[]>,
  x: number,
  y: number,
  width: number,
  height: number,
  threshold: number,
): boolean {
  // 容器还没尺寸时，任何归一化点乘回去都是 0，会把所有笔画误判成「擦到了」。
  if (!width || !height) return false
  const thresholdSq = threshold * threshold
  for (const point of points) {
    const dx = (point[0] - x) * width
    const dy = (point[1] - y) * height
    if (dx * dx + dy * dy <= thresholdSq) return true
  }
  return false
}
