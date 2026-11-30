import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { useToast } from '../toast'

/**
 * 未登录也能用到最后一步：游客先随便用，只有在真要把东西存进「账号」时才拦一次。
 *
 * 拦下来之前先记下当前地址（`?next=`），登录页填完会直接送回来，
 * 不需要用户自己再从首页一路点回去——这就是「拦完接回原动作」。
 */
export function useAuthGate() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const { show } = useToast()

  return useCallback(
    (action: () => void): boolean => {
      if (user && !user.isGuest) {
        action()
        return true
      }
      show('这一步要登录：游客期的记录会一起升上来', 'info')
      const here = `${location.pathname}${location.search}`
      navigate(`/login?next=${encodeURIComponent(here)}`)
      return false
    },
    [user, navigate, location.pathname, location.search, show],
  )
}
