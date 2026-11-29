import { registerJob } from '../jobs'
import { purgeRequestLog } from '../request-log'

// #1468: the Request Log's retention. Daily (its Scheduled Job arrives with migration 0187), and on Run Now.
registerJob('purge_request_log', async (_payload, ctx) => {
  const gone = await purgeRequestLog()
  ctx.setResult(`${gone} ${gone === 1 ? 'row' : 'rows'} removed`)
})
