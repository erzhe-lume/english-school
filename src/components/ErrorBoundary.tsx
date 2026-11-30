import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
  where: string
}

/**
 * 渲染期异常的兜底。React 的错误边界只能捕「渲染/生命周期」里的同步错误，
 * 事件处理器与 Promise 里的异常仍要靠各自的 catch —— 所以这里只保证
 * 「一屏崩了不把整个应用变白」，并给用户一条能自己走出去的路。
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, where: '' }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // 位置信息比堆栈更实用：能直接看出是哪棵子树崩的。
    const where = info.componentStack?.split('\n')[1]?.trim() ?? ''
    this.setState({ where })
    console.error('[render] 渲染异常', error, info.componentStack)
  }

  private reset = () => {
    this.setState({ error: null, where: '' })
  }

  private reload = () => {
    window.location.assign('/')
  }

  render() {
    const { error, where } = this.state
    if (!error) return this.props.children
    return (
      <div className="page">
        <section className="card state-panel" role="alert">
          <p className="eyebrow">SOMETHING BROKE</p>
          <h2>这一屏渲染失败，其他页面还能用。</h2>
          <p className="muted">
            {error.message || '未知错误'}
            {where ? `（${where}）` : ''}
          </p>
          <p className="micro-note">
            你的作答与生词都存在服务端，重新打开不会丢；如果是刚升级过页面，可能是缓存里的旧
            chunk，刷新一次通常就好。
          </p>
          <div className="button-row">
            <button className="btn" type="button" onClick={this.reset}>
              重试这一屏
            </button>
            <button className="btn btn-ghost" type="button" onClick={this.reload}>
              回到今日
            </button>
          </div>
        </section>
      </div>
    )
  }
}
