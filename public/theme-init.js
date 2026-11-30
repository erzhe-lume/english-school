/* 首屏主题引导：必须在样式表之前执行，否则会先画一帧白底再变暗。
   独立成文件是为了让 CSP 的 script-src 能去掉 'unsafe-inline'。
   Safari 的隐私模式会让 localStorage 直接抛错，所以整体包在 try 里。 */
try {
  document.documentElement.dataset.theme =
    localStorage.getItem('es:theme') === 'night' ? 'night' : 'day'
} catch {
  document.documentElement.dataset.theme = 'day'
}
