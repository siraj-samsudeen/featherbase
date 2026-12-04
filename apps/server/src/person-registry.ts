// The handler registry for person ids (person-rename R3; person-resolution
// D6). Every text column of every relation Featherbase owns is classified, and
// only the classification decides what a re-id or a merge rewrites and what
// its post-check scans:
//
//   id              holds a principal id → rewritten and scanned
//   json-with-ids   JSON of filter triples ([column, op, value]) on the Table
//                   its `typeColumn` names → only the values whose column is a
//                   Reference to a principal (or a history column) are
//                   rewritten and scanned
//   conditional-id  holds a principal id only when a sibling type column names
//                   Person or Service Account (share.share_name when
//                   share_table = 'Person') → those rows rewritten and scanned
//   code            not a person reference (an employee code, a sign-in
//                   subject, a table name, an address) → left alone
//   free-text       prose and history snapshots → left alone, never scanned
//
// test/person-registry.test.ts holds the completeness rule: a column nobody
// classified fails it, naming the column.
// Matching is always exact-value, never a substring.
import { sql, type Sql, type TxSql } from './db'
import { PLATFORM_SCHEMA } from './platform-schema'

type ColumnClass = 'id' | 'json-with-ids' | 'conditional-id' | 'code' | 'free-text'

const PRINCIPAL_TABLES = ['Person', 'Service Account'] as const

interface ColumnSpec {
  class: ColumnClass
  /** conditional-id: the sibling column naming the row's Table. */
  typeColumn?: string
  /** A generated column follows its source; it is scanned, never written. */
  generated?: boolean
}

export interface ClassifiedColumn extends ColumnSpec {
  schema: string
  relation: string
  column: string
  /** The Table the relation stores, when metadata describes it. */
  table: string | null
  /** Why it has this class. */
  rule: string
}

export interface Classification {
  classified: ClassifiedColumn[]
  unclassified: { schema: string; relation: string; column: string; data_type: string }[]
}

const id: ColumnSpec = { class: 'id' }
const code: ColumnSpec = { class: 'code' }
const text: ColumnSpec = { class: 'free-text' }
const filters = (typeColumn: string): ColumnSpec => ({ class: 'json-with-ids', typeColumn })
const on = (typeColumn: string): ColumnSpec => ({ class: 'conditional-id', typeColumn })

// Platform relations, by basename. `*` is the class of any column of that
// relation not named: relations made of configuration or bookkeeping only.
// Person-carrying columns are always named one by one.
const EXPLICIT: Record<string, Record<string, ColumnSpec>> = {
  person: {
    row_id: id, email: code, username: code, full_name: text, password_hash: code, language: code,
    // #1267: a fixed choice (Consultant, Vendor), never free text.
    user_image: code, theme: code, external_label: code,
  },
  service_account: { row_id: id, label: text, display_name: text },
  person_id_map: { '*': code },
  // #1346: a MotherDuck user; only `person` names a principal.
  motherduck_account: { person: id, username: code, email: code, full_name: text, roles: code, account_status: code, review_ticket: code },
  // #1336: the person's own password, as the person row's column was: a merge
  // or re-id never moves a password to another person, so it is not rewritten.
  person_credential: { person_id: code, password_hash: code },
  access_request: { person: id, email: code, app: text, app_name: code, declined_by: id, declined_reason: text },
  // Who was given what from Waiting for access, and by whom.
  access_approval: { person: id, email: code, app: text, app_name: code, about: text, roles_given: text, access_given: text, refused: text, approved_by: id, approved_at: code },
  access_log: { user: id, operation: code, ref_table: code, reference_name: on('ref_table'), method: code, scope: code, reason: text, snapshot: text },
  access_token: { id: code, label: text, token_hash: code, person: id, service_account: id, agent_connection: code },
  // #1207: an agent's sign-in. The agent's name is what it calls itself.
  agent_auth_code: { code_hash: code, client_id: code, person: id, redirect_uri: code, code_challenge: code, return_place: code },
  agent_client: { id: code, client_name: text },
  agent_connection: { id: code, person: id, client_id: code, client_name: text, return_place: code, ended_reason: code },
  agent_refresh_token: { token_hash: code, connection_id: code },
  activity_log: { user: id, operation: text, full_name: text, ip_address: code, sign_in_method: code },
  // #620: an app's settings (configuration, never a person) and which roles carry its roles.
  app_role_binding: { app: code, app_role: code, bound_role: code },
  app_setting: { app: code, setting: code, value: text },
  approval_type: { app: code, approval_type: code, title: text, mode: code },
  assignment_rule: { ref_table: code, description: text, assign_condition: text, assign_to_field: code, last_user: id },
  assignment_rule_user: { user: id },
  auto_email_report: { '*': code },
  background_job: { method: code, payload: text, job_status: code, error: text, trigger: code },
  // #975: a proposed change. Its values and the app's description are about the row, not a person.
  change_proposal: { app: code, target_table: code, target_row: on('target_table'), maker: id, proposal_state: code, about: text, decided_by: id, decision_reason: text, result_row: on('target_table'),
    // #1191: applied_rows holds the base rows an applied change touched, never a person.
    approval_type: code, approval_mode: code, applied_rows: text },
  change_proposal_column: { column_name: code, original_value: text, proposed_value: text, review_base_value: text },
  change_proposal_approver: { person: id, role: code },
  client_script: { ref_table: code, script: text },
  column_def: { '*': code, label: text },
  comment: { ref_table: code, ref_name: on('ref_table'), content: text },
  custom_field: { '*': code, label: text },
  dashboard: { label: text, config: text },
  data_scope: { person: id, service_account: id, allow_table: code, for_value: on('allow_table') },
  data_source: { '*': code, last_error: text },
  // #772: a pasted token's ciphertext and a database's kept table list; never a person.
  data_source_catalog: { '*': code },
  table_copy: { '*': code },
  copy_refresh_schedule: { '*': code },
  // #927: a master sync's rule, the source values last seen and the differences
  // raised. A master row may be a Person, and source values may name people:
  // both are left as free text, never read as identifiers.
  master_sync: { '*': code },
  master_sync_snapshot: { copied_table: code, source_key: code, master_row: text, source_values: text },
  master_sync_difference: { '*': code, master_row: text, source_value: text, featherbase_value: text, ticket_payload: text, ticket_error: text },
  // #625: an app dataset's rows: warehouse figures, no person in them.
  app_dataset_row: { '*': code },
  dataset_miss: { '*': code },
  // #667: which filter keys a dataset could not apply; no person, label or value.
  dataset_place_drop: { '*': code },
  dataset_snapshot: { dataset: code, state: code, definition_version: code, triggered_by: id, error: text },
  email_account: { '*': code },
  email_queue: {
    sender: code, recipient: code, subject: text, body: text, send_status: code, error: text, ref_table: code,
    reference_name: on('ref_table'), attachments: text,
  },
  email_rule: { '*': code, subject: text, message: text },
  email_sink: { '*': text },
  file: { file_name: text, file_url: code, mime_type: code, ref_table: code, ref_name: on('ref_table'), thumbnail_url: code },
  // #629: glossary terms are prose about words; the rest name apps, Tables and columns.
  glossary_term: { term: text, app: code, definition: text, examples: text, app_key: code, app_wording: text, picture: code },
  glossary_avoid_word: { word: text, reason: text },
  glossary_link: { link_table: code, link_column: code },
  // #465 D8: a health check's changes of state; the message is prose.
  health_check_event: { check_key: code, severity: code, message: text },
  // The generated pair follows parent/parenttype (rewritten via `parent`).
  has_role: { person: id, service_account: id, role: code },
  // Shortcuts hold Table names and links, never a person id.
  home_page: { label: text, icon: code, module: code, shortcuts: code },
  // #1410: a page's definition is left alone, as a dashboard's config is: a person id written into one of its filters is not rewritten.
  page: { title: text, module: code, status: code, description: text, definition: text },
  home_page_link: { label: text, type: code, link_to: code },
  home_page_role: { role: code },
  import_log: { '*': code, error_summary: text, touched: text },
  installed_app: { '*': code },
  // #465 D5: who sent the last settings file; the rest name the file's source and fields.
  // managed_values holds the settings the file set (configuration, never a person).
  instance_settings_apply: { applied_by: id, environment: code, revision: code, run: code, managed_paths: code, managed_values: code },
  internal_metadata: { '*': code },
  job_execution: { job: code, method: code, outcome: code, error: text, result: text },
  leaver_sign_in: { person: id, section: code, why: text, ways_in: text },
  // #1453: who holds an app role from the org chart; why names their places.
  app_role_from_org_chart: { person: id, app: code, app_role: code, why: text },
  app_role_from_org_chart_rebuild: { summary: text },
  org_chart_role_rule: { app: code, app_role: code },
  leaver_sign_in_rebuild: { summary: text },
  letter_head: { '*': text },
  metadata_override: { '*': code },
  migration: { '*': code },
  notification_log: { for_user: id, subject: text, ref_table: code, ref_name: on('ref_table') },
  password_invite: { id: code, person: id, token_hash: code, invited_by: id, email: code },
  password_reset: { token: code, user: id },
  // #1468: who made each server call. The names are as they were then; the message is what the caller was told.
  request_log: {
    person: id, person_name: text, viewing_as: id, viewing_as_name: text, key_label: text, kind: code, outcome: code, ref_table: code,
    ref_row: on('ref_table'), operation: code, message: text, error_type: code, method: code, path: code, started_from: code, started_by: code, started_label: text, page: code,
  },
  permission: { '*': code },
  pre_auth_bucket: { '*': code },
  print_format: { ref_table: code, template: text, letter_head: code },
  report: { ref_table: code, config: text, report_type: code, report_script: code },
  revoked_session: { jti: code, person_id: id },
  view_as_session: { session_id: code, tester: id, person: id, act_session: code },
  // #1469: the images are a row's own values, kept for Undo.
  act_as_session: { id: code, tester: id, undone_by: id },
  act_as_change: { session: code, tester: id, person: id, ref_table: code, ref_name: on('ref_table'), kind: code, before: text, after: text, shown: code, title: text, skipped: text },
  role: { '*': code },
  runtime_action_result: { caller: id, app: code, action: code, idempotency_key: code, payload: text, result: text, authorization: text },
  // #1259: layout is one of table, split or panel.
  saved_view: { ref_table: code, label: text, filters: filters('ref_table'), layout: code },
  scheduled_job: { '*': code, description: text },
  series: { '*': code },
  server_script: { '*': code, script: text },
  service_level_agreement: { '*': code },
  share: { share_table: code, share_name: on('share_table'), person: id, service_account: id },
  sign_in_method: { '*': code, label: text },
  single_value: { '*': code },
  sla_priority: { '*': code },
  table_def: { '*': code, description: text, label: text, archived_by: id, archived_note: text },
  // #1282 A4: settings name only the Table's columns and view choices.
  table_view_default: { ref_table: code, settings: text, undoes: code },
  tag_link: { ref_table: code, ref_name: on('ref_table'), tag: code },
  todo: { allocated_to: id, ref_table: code, reference_name: on('ref_table'), description: text, todo_status: code, priority: code },
  translation: { language: code, source_text: text, translated_text: text },
  user_event: { kind: code, ref_key: text, label: text, sub_label: text, path: text },
  user_settings: { user: id, table_name: code, settings: text },
  version: { ref_table: code, ref_name: on('ref_table'), data: text },
  webhook: { '*': code },
  workflow: { '*': code },
  import_source: { ref_table: code, ref_name: on('ref_table'), values: text, run_id: code },
  import_conflict: { ref_table: code, ref_name: on('ref_table'), field: code, kept: text, incoming: text, editor: id, run_id: code },
  workflow_action: { ref_table: code, ref_name: on('ref_table'), action: code, from_state: code, to_state: code, actor: id },
  workflow_document_state: { '*': code },
  workflow_transition: { '*': code, condition: text },
  sign_in_identity: {
    id: code, person_id: id, method: code, subject: code, sign_in_name: code, email: code, display_name: text,
    pending_email: code, linked_by: id, ended_reason: code, hosted_domain: code,
  },
  // person-resolution (0102).
  identifier_system: { '*': code, label: text },
  person_identifier: {
    id: code, person_id: id, system: code, assigner: code, value: code, value_hint: code, record_identifier_id: code,
    worker_type: code, source: code, recorded_by: id, edited_by: id, note: text,
  },
  person_identifier_fingerprint: { '*': code },
  person_match: { '*': code, decided_by: id, decision_note: text, reopen_reason: text },
  person_match_member: { '*': code, person_id: id },
  person_merge: { '*': code, survivor_id: id, loser_id: id, merged_by: id, undone_by: id, note: text, moved: text, deleted: text, survivorship: text, scope_choices: text, leftovers: text },
}

/** The class a metadata column gets from its type, outside platform Tables. */
function byColumnType(columnType: string, referenceTable: string | null): { spec: ColumnSpec; rule: string } | null {
  if (columnType === 'Reference')
    return (PRINCIPAL_TABLES as readonly string[]).includes(referenceTable ?? '')
      ? { spec: id, rule: `Reference → ${referenceTable}` }
      : { spec: code, rule: `Reference → ${referenceTable ?? '?'}` }
  if (['Text', 'Long Text'].includes(columnType)) return { spec: text, rule: columnType }
  if (columnType === 'JSON') return { spec: text, rule: 'JSON on an app Table' }
  if (['Data', 'Choice', 'Attach', 'Attach Image', 'Date', 'Datetime', 'Int', 'Float', 'Currency', 'Check'].includes(columnType))
    return { spec: code, rule: `${columnType} on an app Table` }
  return null
}

interface MetaColumn {
  table: string
  system: boolean
  kind: string
  column_name: string
  column_type: string
  reference_table: string | null
}

/** Classify every text-like column of every relation Featherbase owns: the
 *  platform schema plus every app Table's own storage. */
export async function classifyColumns(db: Sql | TxSql = sql): Promise<Classification> {
  const tables = await db`
    select name, system, kind, coalesce(physical_schema, ${PLATFORM_SCHEMA}) as schema,
      coalesce(physical_relation, regexp_replace(lower(name), '\\s+', '_', 'g')) as relation
    from table_def where data_source is null and kind <> 'settings'`
  const tableByRelation = new Map<string, { name: string; system: boolean; kind: string }>()
  for (const t of tables) tableByRelation.set(`${t.schema}.${t.relation}`, { name: String(t.name), system: t.system === true, kind: String(t.kind) })
  const metaRows = (await db`
    select c.parent as table, t.system, t.kind, c.column_name, c.column_type, c.reference_table
    from column_def c join table_def t on t.name = c.parent`) as unknown as MetaColumn[]
  const metaByTable = new Map<string, Map<string, MetaColumn>>()
  for (const m of metaRows) {
    if (!metaByTable.has(m.table)) metaByTable.set(m.table, new Map())
    metaByTable.get(m.table)!.set(m.column_name, m)
  }
  const appSchemas = [...new Set(tables.map((t) => String(t.schema)))]
  const columns = await db`
    select c.table_schema as schema, c.table_name as relation, c.column_name, c.data_type,
      c.is_generated = 'ALWAYS' as generated
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema in ${db(appSchemas)}
      and c.data_type in ('character varying', 'text', 'character', 'json', 'jsonb')
    order by c.table_schema, c.table_name, c.ordinal_position`

  const out: Classification = { classified: [], unclassified: [] }
  for (const c of columns) {
    const schema = String(c.schema)
    const relation = String(c.relation)
    const column = String(c.column_name)
    const owner = tableByRelation.get(`${schema}.${relation}`) ?? null
    const push = (spec: ColumnSpec, rule: string) =>
      out.classified.push({ ...spec, ...(c.generated ? { generated: true } : {}), schema, relation, column, table: owner?.name ?? null, rule })
    const explicit = schema === PLATFORM_SCHEMA && Object.hasOwn(EXPLICIT, relation) ? EXPLICIT[relation] : undefined
    if (explicit && Object.hasOwn(explicit, column)) {
      push(explicit[column], 'declared')
      continue
    }
    // History columns on every relation: who created and last changed a row,
    // and (#859) who retired it.
    if (column === 'created_by' || column === 'updated_by' || column === 'retired_by') {
      push(id, 'history')
      continue
    }
    // #859: why a row was retired, in the retiring person's words.
    if (column === 'retired_reason') {
      push(text, 'standard column')
      continue
    }
    if (column === 'row_id' || column === 'submission_status' || column === 'parentfield' || column === 'parenttype') {
      push(code, 'standard column')
      continue
    }
    // A child row's parent is a principal id exactly when it hangs off one.
    if (column === 'parent' && owner?.kind === 'sub_table') {
      push(on('parenttype'), 'child row parent')
      continue
    }
    if (explicit?.['*']) {
      push(explicit['*'], 'declared for the whole relation')
      continue
    }
    const meta = owner ? metaByTable.get(owner.name)?.get(column) : undefined
    // A platform Table's columns are declared one by one above; only an app
    // Table's columns are classified from their metadata type.
    if (meta && !(owner?.system && schema === PLATFORM_SCHEMA && meta.column_type !== 'Reference')) {
      const typed = byColumnType(meta.column_type, meta.reference_table)
      if (typed) {
        push(typed.spec, typed.rule)
        continue
      }
    }
    out.unclassified.push({ schema, relation, column, data_type: String(c.data_type) })
  }
  return out
}
