import { useEffect, useRef, useState } from 'react'

/**
 * 页面动效的两件小事。
 *
 * 只用两样东西：一个「滚进来才亮」的观察器，一个「数字从 0 数到位」的计数器。
 * 都不监听 scroll —— 滚动事件在手机上最容易把主线程拖慢，交回合成器更好。
 *
 * 两个观察器都返回 **callback ref**（不是 RefObject）：页面有 loading 早返回时，
 * 真正的内容容器是数据回来之后才挂上去的，useRef 那种「只在首次 effect 里取一次」
 * 会永远读到 null。
 */

export type RevealRef<T extends HTMLElement> = (node: T | null) => void

/** 从 0 数到目标值；到位后不再动，重渲染也不会再跳一遍。 */
export function useCountUp(target: number | undefined, duration = 900) {
  const [value, setValue] = useState(0)
  const done = useRef(false)

  useEffect(() => {
    if (!target || done.current) return
    done.current = true
    const start = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      setValue(Math.round(target * eased))
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, duration])

  return target === undefined || done.current ? (target ?? 0) : value
}

/**
 * 给一个容器挂上观察器：容器里所有 `[data-reveal]` 元素进入视口时加上 `.is-in`，
 * 并按 DOM 顺序写 `--i`，CSS 用 `calc(var(--i) * 55ms)` 做阶跃。
 *
 * 首屏附近（1.2 屏以内）的直接亮，避免「不滚就一直空白」——截图、打印、
 * 或者用户进来就停在第一屏时最容易被这个坑到。
 */
export function useRevealGroup<T extends HTMLElement = HTMLDivElement>(): RevealRef<T> {
  const [root, setRoot] = useState<T | null>(null)

  useEffect(() => {
    if (!root) return
    const show = (node: HTMLElement) => node.classList.add('is-in')
    const scan = () => Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'))
    const near = () => window.innerHeight * 1.2

    if (!('IntersectionObserver' in window)) {
      scan().forEach(show)
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          show(entry.target as HTMLElement)
          observer.unobserve(entry.target)
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.05 },
    )

    /** 扫一遍容器里的可见元素：排好 --i，首屏的直接亮，其余交给观察器。 */
    const sweep = () => {
      scan().forEach((node, index) => {
        // 阶跃只用来「错开一两个」，不是排队：封顶 4 档（220ms），
        // 否则 12 个卡片的页面最后一块要等 0.6s 才开始淡入，看起来像卡住。
        node.style.setProperty('--i', String(Math.min(index, 4)))
        if (node.classList.contains('is-in')) return
        if (node.getBoundingClientRect().top < near()) show(node)
        else observer.observe(node)
      })
    }

    sweep()

    /*
     * 容器里的内容会换：真题列表在「卡片 / 行视图」之间切、筛选条件变了换一批卡、
     * 数据晚一步回来才挂上列表。这些节点都是新的（没有 .is-in），而 root 的
     * identity 没变、上面这个 effect 不会再跑一次 —— 结果就是新列表停在
     * `opacity: 0`，看起来像「切一下视图真题全没了」。所以监听子树变化重扫。
     *
     * 用 rAF 合并一次连续插入；只观察 childList，不观察 attributes，
     * 否则我们自己写 class 会把观察器和自己绕成死循环。
     */
    let queued = 0
    const mutations = new MutationObserver(() => {
      if (queued) return
      queued = requestAnimationFrame(() => {
        queued = 0
        sweep()
      })
    })
    mutations.observe(root, { childList: true, subtree: true })

    return () => {
      if (queued) cancelAnimationFrame(queued)
      mutations.disconnect()
      observer.disconnect()
    }
  }, [root])

  return setRoot
}

/** 单个元素的版本：内容懒加载、晚一拍才出现的块用它。 */
export function useReveal<T extends HTMLElement = HTMLDivElement>(): RevealRef<T> {
  const [node, setNode] = useState<T | null>(null)

  useEffect(() => {
    if (!node) return
    if (!('IntersectionObserver' in window)) {
      node.classList.add('is-in')
      return
    }
    if (node.getBoundingClientRect().top < window.innerHeight * 1.2) {
      node.classList.add('is-in')
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          node.classList.add('is-in')
          observer.unobserve(node)
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.05 },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [node])

  return setNode
}
