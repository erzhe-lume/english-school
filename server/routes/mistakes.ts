import { Router } from 'express'

import { requireUser } from '../auth'
import { registerMistakesCollections } from './mistakes-collections'
import { registerMistakesDrill } from './mistakes-drill'
import { registerMistakesList } from './mistakes-list'
import { registerMistakesUnits } from './mistakes-units'

/**
 * 错题相关端点（清单 / 复习册 / 册子 / 重做与逐题操作）。
 *
 * 拆成四个文件是为了让每个文件只管一件事：原来一个 761 行的文件里混着
 * 「错题清单」「复习册聚合」「自定义册子」「重做判分」四套不同的查询与写路径。
 * 路由注册顺序要紧：`/units`、`/collections` 必须在 `/:questionId/...` 之前，
 * 否则 `units` 会被当成题号参数。
 */
export const mistakesRouter = Router()

mistakesRouter.use(requireUser)
registerMistakesUnits(mistakesRouter)
registerMistakesCollections(mistakesRouter)
registerMistakesDrill(mistakesRouter)
registerMistakesList(mistakesRouter)
