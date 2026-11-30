/**
 * 记忆排程的实际实现已挪到 shared/srs.ts（前后端共用、可单测）。
 * 这里保留原来的导出路径，server/srs.ts 与既有调用方不用改 import。
 */
export {
  INTERVALS,
  MAX_BOX,
  EASE_AFTER,
  FAST_MS,
  SLOW_MS,
  intervalForBox,
  nextBox,
  describeInterval,
  describeBox,
} from '../shared/srs'
export type { ReviewHistory } from '../shared/srs'
