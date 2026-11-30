export const PLATFORM_SCHEMA = 'featherbase'

// Physical basenames owned by Featherbase at the cf88a7b convergence boundary.
// Metadata-backed user Tables are resolved separately by tableRelation().
const PLATFORM_RELATIONS = new Set([
  'access_log', 'access_request', 'access_token', 'act_as_change', 'act_as_session', 'activity_log', 'agent_auth_code', 'agent_client', 'agent_connection', 'agent_refresh_token', 'app_dataset_row', 'app_role_binding', 'app_role_from_org_chart', 'app_role_from_org_chart_rebuild', 'app_setting', 'assignment_rule',
  'approval_type', 'assignment_rule_user', 'auto_email_report', 'background_job', 'change_proposal', 'change_proposal_approver', 'change_proposal_column', 'client_script',
  'column_def', 'comment', 'custom_field', 'dashboard', 'data_scope', 'data_source',
  'dataset_miss', 'dataset_place_drop', 'dataset_snapshot', 'email_account', 'email_queue', 'email_rule',
  'email_sink', 'file', 'glossary_avoid_word', 'glossary_link', 'glossary_term', 'has_role', 'health_check_event', 'home_page', 'home_page_link', 'home_page_role',
  'import_log', 'installed_app', 'instance_settings_apply', 'internal_metadata', 'job_execution', 'leaver_sign_in', 'leaver_sign_in_rebuild', 'letter_head',
  'metadata_override', 'migration', 'notification_log', 'password_invite', 'password_reset',
  'permission', 'pre_auth_bucket', 'print_format', 'report', 'revoked_session', 'role', 'view_as_session',
  'request_log', 'runtime_action_result',
  'saved_view', 'scheduled_job', 'series', 'server_script',
  'service_level_agreement', 'share', 'sign_in_method', 'single_value', 'sla_priority', 'table_def', 'table_view_default',
  'tag_link', 'todo', 'translation', 'user_event', 'user_settings', 'version',
  // person-rename and person-resolution.
  'person', 'service_account', 'sign_in_identity', 'person_id_map',
  // #1336: a person's password hash, in a table of its own that no Table names.
  'person_credential',
  // #1346: users of the MotherDuck warehouse, kept in step daily.
  'motherduck_account',
  // #1410: screens saved as data.
  'page',
  'identifier_system', 'person_identifier', 'person_identifier_fingerprint',
  'person_match', 'person_match_member', 'person_merge',
  'org_chart_role_rule',
  'web_form', 'web_page', 'webhook', 'workflow', 'workflow_action',
  'workflow_document_state', 'workflow_transition',
])

// Table and Column describe themselves, but "table"/"column" are reserved
// SQL keywords — their physical storage is table_def/column_def (chosen at
// bootstrap specifically to dodge that collision) rather than the naive
// lowercased name every other Table gets.
const PHYSICAL_TABLE_OVERRIDES: Record<string, string> = {
  table: 'table_def',
  column: 'column_def',
}

export function tableName(table: string): string {
  const naive = table.toLowerCase().replace(/\s+/g, '_')
  return Object.hasOwn(PHYSICAL_TABLE_OVERRIDES, naive) ? PHYSICAL_TABLE_OVERRIDES[naive] : naive
}

// #432: the storage a Table resolves to, as `schema.relation`. App Tables
// carry their mapping; every other name lowercases into the platform schema,
// so "Activity Log", "activity log" and "ACTIVITY  LOG" are one relation.
export function resolvedRelation(def: {
  name: string
  physical_schema?: string | null
  physical_relation?: string | null
}): string {
  if (def.physical_schema && def.physical_relation) return `${def.physical_schema}.${def.physical_relation}`
  return platformRelation(tableName(def.name))
}

export function platformRelation(relation: string): string {
  return `${PLATFORM_SCHEMA}.${relation}`
}

// Existing SQL is routed at the tag boundary, never by a pooled search_path.
// Only syntactic relation operands with known platform basenames are changed;
// values, comments, CTE names, aliases and app/site relations are untouched.
export function qualifyPlatformSql(text: string): string {
  const relation = /(\b(?:from|join|update|into|table|references)\s+(?:(?:if\s+not\s+exists|only)\s+)?)("([a-z_][a-z0-9_]*)"|([a-z_][a-z0-9_]*))(?![a-z0-9_]|\s*\.)/gi
  const indexTarget = /(\bcreate\s+(?:unique\s+)?index\b[^;]*?\bon\s+)("([a-z_][a-z0-9_]*)"|([a-z_][a-z0-9_]*))(?![a-z0-9_]|\s*\.)/gi
  const rewrite = (_match: string, prefix: string, token: string, quoted: string, plain: string) => {
    const name = (quoted ?? plain).toLowerCase()
    // The schema stays unquoted: postgres.js 4 reads `insert into "s".t ${sql(row)}`
    // as two names after `into`, so the row became a list of identifiers.
    return PLATFORM_RELATIONS.has(name) ? `${prefix}${PLATFORM_SCHEMA}.${token}` : `${prefix}${token}`
  }

  let out = ''
  let start = 0
  let quote: "'" | '--' | '/*' | '$$' | null = null
  for (let i = 0; i <= text.length; i++) {
    if (quote === null) {
      const next = text.slice(i, i + 2)
      if (text[i] === "'" || next === '--' || next === '/*' || next === '$$') {
        const chunk = text.slice(start, i)
        out += chunk.replace(relation, rewrite).replace(indexTarget, rewrite)
        start = i
        quote = next === '--' || next === '/*' || next === '$$' ? next : "'"
        if (quote.length === 2) i++
      }
    } else if (quote === '--' && (text[i] === '\n' || i === text.length)) {
      out += text.slice(start, i)
      start = i
      quote = null
    } else if (quote === '/*' && text.slice(i, i + 2) === '*/') {
      i++
      out += text.slice(start, i + 1)
      start = i + 1
      quote = null
    } else if (quote === '$$' && text.slice(i, i + 2) === '$$' && i > start) {
      i++
      out += text.slice(start, i + 1)
      start = i + 1
      quote = null
    } else if (quote === "'" && text[i] === quote) {
      if (text[i + 1] === quote) i++
      else {
        out += text.slice(start, i + 1)
        start = i + 1
        quote = null
      }
    }
  }
  if (start < text.length) {
    const chunk = text.slice(start)
    out += quote === null ? chunk.replace(relation, rewrite).replace(indexTarget, rewrite) : chunk
  }
  return out
}
