// #1473: what the shared sidebar shows under a person's name. The platform keeps
// no employee records: the job and its store come from the app that describes
// people (`people.describe`, the read the Person Label uses), named as the
// person reads those records, as the Person Label names them (#1345).
import { sql } from './db'
import { everyoneRoles } from './everyone-roles'
import { describePeople } from './person-standing'
import { readableTitles, recordKey } from './record-titles'

/** A record the person may read, by its own title. */
export interface AccountRecord { table: string; id: string; name: string }

export interface AccountJob {
  /** The business role's title, else the job's own words. */
  role: string
  /** The business role's record, where the person may read it. */
  role_record?: AccountRecord
  /** The job's store, where the person may read it. */
  site?: AccountRecord
}

export interface AccountFacts {
  /** The person's top job today, or null when no app says one. */
  job: AccountJob | null
  /** The roles every signed-in person holds (System Settings): they say nothing about who someone is. */
  everyone_roles: string[]
}

/** The highest job the app names for the person today, in the Person Label's words: the business role the
 *  job gives (else the job's own words), then its store, each record only where the person may read it. */
export async function topJob(person: string): Promise<AccountJob | null> {
  const standing = (await describePeople([person])).get(person)!
  const job = standing.status === 'current' ? standing.jobs[0] : undefined
  if (!job) return null
  const refs = [job.business_role, job.site].filter((r): r is NonNullable<typeof r> => !!r).map((r) => ({ table: r.table, row_id: r.id }))
  const titles = await readableTitles(refs, person)
  const named = (r?: { table: string; id: string }): AccountRecord | undefined => {
    const name = r && titles.get(recordKey({ table: r.table, row_id: r.id }))
    return r && name ? { table: r.table, id: r.id, name } : undefined
  }
  const role = named(job.business_role), site = named(job.site)
  return { role: role?.name ?? job.job, ...(role ? { role_record: role } : {}), ...(site ? { site } : {}) }
}

export async function accountFacts(person: string): Promise<AccountFacts> {
  return { job: await topJob(person), everyone_roles: await everyoneRoles(sql) }
}
