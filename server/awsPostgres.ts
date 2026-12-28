import { Pool, types } from 'pg';
import type { PlatformSettings } from '../src/shared/types.ts';
import type { PlatformDatabase } from './store.ts';
import {
  buildPlatformTableRows,
  conflictKeyForTable,
  DIAGNOSTIC_TABLES,
  extractMissingColumnName,
  hydratePlatformDatabaseFromRows,
  isUuid,
  PLATFORM_UPSERT_ORDER,
  stripMissingColumnsFromRows,
} from './supabase.ts';

// Keep PostgreSQL DATE and TIMESTAMP values as ISO strings just like PostgREST
types.setTypeParser(1082, (val: string) => val);
types.setTypeParser(1114, (val: string) => {
  const parsed = Date.parse(val);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : val;
});
types.setTypeParser(1184, (val: string) => {
  const parsed = Date.parse(val);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : val;
});

const IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function quoteIdent(ident: string): string {
  if (!IDENT_RE.test(ident)) {
    throw new Error(`Unsafe SQL identifier: ${ident}`);
  }
  return `"${ident}"`;
}

export function normalizeAwsDatabaseUrl(raw?: string): string {
  if (!raw) return '';
  let val = raw.trim().replace(/^(AWS_DATABASE_URL|DATABASE_URL)\s*=\s*/i, '');
  val = val.replace(/^["'\s]+|["'\s]+$/g, '');
  return val;
}

export function getAwsDatabaseUrl(): string {
  return (
    normalizeAwsDatabaseUrl(process.env.AWS_DATABASE_URL) ||
    normalizeAwsDatabaseUrl(process.env.DATABASE_URL)
  );
}

export function isAwsPostgresConfigured(): boolean {
  const url = getAwsDatabaseUrl();
  return Boolean(url && /^postgres(ql)?:\/\//i.test(url));
}

export function describeAwsPostgresEndpoint(): string {
  const url = getAwsDatabaseUrl();
  if (!url) return 'not configured';
  try {
    const parsed = new URL(url);
    const dbName = parsed.pathname.replace(/^\//, '') || 'postgres';
    return `${parsed.hostname}:${parsed.port || '5432'}/${dbName}`;
  } catch {
    return 'configured (custom connection string)';
  }
}

let cachedPool: Pool | null = null;
let cachedPoolUrl = '';

export function getAwsPostgresPool(): Pool | null {
  const url = getAwsDatabaseUrl();
  if (!url || !/^postgres(ql)?:\/\//i.test(url)) return null;
  if (cachedPool && cachedPoolUrl === url) return cachedPool;

  if (cachedPool) {
    void cachedPool.end().catch(() => {});
  }

  const sslSetting = (process.env.AWS_DATABASE_SSL || '').trim().toLowerCase();
  const useSsl = sslSetting !== 'false' && sslSetting !== 'disable';

  cachedPool = new Pool({
    connectionString: url,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: Math.max(2, Math.min(30, Number(process.env.AWS_DATABASE_POOL_MAX || 12) || 12)),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  cachedPoolUrl = url;
  return cachedPool;
}

async function selectAllPg(pool: Pool, table: string): Promise<Record<string, any>[]> {
  const result = await pool.query(`SELECT * FROM ${quoteIdent(table)}`);
  return (result.rows || []) as Record<string, any>[];
}

async function selectOptionalPg(pool: Pool, table: string): Promise<Record<string, any>[]> {
  try {
    return await selectAllPg(pool, table);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    const msg = err instanceof Error ? err.message : String(err);
    if (code === '42P01' || /does not exist/i.test(msg)) {
      console.warn(`[AWS RDS PostgreSQL] Optional table "${table}" not yet created in schema.`);
      return [];
    }
    throw err;
  }
}

export async function loadDatabaseFromAwsPostgres(
  defaultSettings: PlatformSettings,
): Promise<PlatformDatabase> {
  const pool = getAwsPostgresPool();
  if (!pool) {
    throw new Error('AWS_DATABASE_URL (or DATABASE_URL) is missing or invalid.');
  }

  const [
    adminsRows,
    studentsRows,
    coursesRows,
    enrollmentsRows,
    subjectsRows,
    chaptersRows,
    mcqSetsRows,
    questionsRows,
    optionsRows,
    versionsRows,
    practiceAttemptsRows,
    practiceAnswersRows,
    practiceResultsRows,
    paymentsRows,
    bankStatementsRows,
    bankTransactionsRows,
    paymentLogsRows,
    webhookEventsRows,
    communitiesRows,
    invitesRows,
    membershipsRows,
    announcementsRows,
    ticketsRows,
    ticketMessagesRows,
    notificationsRows,
    auditRows,
    settingsRows,
    couponsRows,
    categoriesRows,
    subcategoriesRows,
    teachersRows,
    studyMaterialsRows,
    liveClassesRows,
    liveAttendanceRows,
    liveChatRows,
    liveMutesRows,
    livePollsRows,
    livePollResponsesRows,
    recordedVideosRows,
  ] = await Promise.all([
    selectAllPg(pool, 'admins'),
    selectAllPg(pool, 'students'),
    selectAllPg(pool, 'courses'),
    selectAllPg(pool, 'course_enrollments'),
    selectAllPg(pool, 'subjects'),
    selectAllPg(pool, 'chapters'),
    selectAllPg(pool, 'mcq_sets'),
    selectAllPg(pool, 'questions'),
    selectAllPg(pool, 'question_options'),
    selectAllPg(pool, 'question_versions'),
    selectAllPg(pool, 'practice_attempts'),
    selectAllPg(pool, 'practice_answers'),
    selectAllPg(pool, 'practice_results'),
    selectAllPg(pool, 'payment_orders'),
    selectAllPg(pool, 'upi_bank_statements'),
    selectAllPg(pool, 'upi_bank_transactions'),
    selectAllPg(pool, 'payment_verification_logs'),
    selectAllPg(pool, 'payment_webhook_events'),
    selectAllPg(pool, 'telegram_communities'),
    selectAllPg(pool, 'telegram_invite_links'),
    selectAllPg(pool, 'community_memberships'),
    selectAllPg(pool, 'announcements'),
    selectAllPg(pool, 'support_tickets'),
    selectAllPg(pool, 'support_messages'),
    selectAllPg(pool, 'notifications'),
    selectAllPg(pool, 'admin_audit_logs'),
    selectAllPg(pool, 'platform_settings'),
    selectOptionalPg(pool, 'coupons'),
    selectOptionalPg(pool, 'categories'),
    selectOptionalPg(pool, 'subcategories'),
    selectOptionalPg(pool, 'teachers'),
    selectOptionalPg(pool, 'study_materials'),
    selectOptionalPg(pool, 'live_classes'),
    selectOptionalPg(pool, 'live_class_attendance'),
    selectOptionalPg(pool, 'live_class_chat_messages'),
    selectOptionalPg(pool, 'live_class_mutes'),
    selectOptionalPg(pool, 'live_class_polls'),
    selectOptionalPg(pool, 'live_class_poll_responses'),
    selectOptionalPg(pool, 'recorded_videos'),
  ]);

  return hydratePlatformDatabaseFromRows(
    {
      adminsRows,
      studentsRows,
      coursesRows,
      enrollmentsRows,
      subjectsRows,
      chaptersRows,
      mcqSetsRows,
      questionsRows,
      optionsRows,
      versionsRows,
      practiceAttemptsRows,
      practiceAnswersRows,
      practiceResultsRows,
      paymentsRows,
      bankStatementsRows,
      bankTransactionsRows,
      paymentLogsRows,
      webhookEventsRows,
      communitiesRows,
      invitesRows,
      membershipsRows,
      announcementsRows,
      ticketsRows,
      ticketMessagesRows,
      notificationsRows,
      auditRows,
      settingsRows,
      couponsRows,
      categoriesRows,
      subcategoriesRows,
      teachersRows,
      studyMaterialsRows,
      liveClassesRows,
      liveAttendanceRows,
      liveChatRows,
      liveMutesRows,
      livePollsRows,
      livePollResponsesRows,
      recordedVideosRows,
    },
    defaultSettings,
  );
}

class AwsPostgresSyncer {
  private lastIds = new Map<string, Set<string>>();
  private lastHashes = new Map<string, Map<string, string>>();
  private tableColumnsCache = new Map<string, Set<string>>();
  private missingColumnsByTable = new Map<string, Set<string>>();
  private loggedHints = new Set<string>();
  private syncing = false;
  private dirty = false;
  private pendingDb: PlatformDatabase | null = null;
  public lastError = '';
  public lastTableErrors: Record<string, string> = {};

  private logOnce(key: string, msg: string): void {
    if (this.loggedHints.has(key)) return;
    this.loggedHints.add(key);
    console.info(msg);
  }

  private hashRow(table: string, row: Record<string, any>): string {
    if (table === 'platform_settings') {
      const { updated_at: _ts, ...stable } = row;
      return JSON.stringify(stable);
    }
    return JSON.stringify(row);
  }

  private async getTableColumns(pool: Pool, table: string): Promise<Set<string> | null> {
    const cached = this.tableColumnsCache.get(table);
    if (cached) return cached;
    try {
      const res = await pool.query<{ column_name: string }>(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [table],
      );
      if (res.rows.length === 0) return null;
      const cols = new Set(res.rows.map((r) => r.column_name));
      this.tableColumnsCache.set(table, cols);
      return cols;
    } catch {
      return null;
    }
  }

  private async upsertRowsBatch(
    pool: Pool,
    table: string,
    rows: Record<string, any>[],
    conflictKey: string,
    ignoreDuplicates = false,
  ): Promise<void> {
    if (rows.length === 0) return;

    const existingCols = await this.getTableColumns(pool, table);
    const missingSet = this.missingColumnsByTable.get(table) || new Set<string>();

    const allKeys = Array.from(
      new Set(
        rows.flatMap((r) => Object.keys(r)).filter((col) => {
          if (missingSet.has(col)) return false;
          if (existingCols && !existingCols.has(col)) return false;
          return IDENT_RE.test(col);
        }),
      ),
    );
    if (allKeys.length === 0) return;

    const conflictCols = conflictKey
      .split(',')
      .map((s) => s.trim())
      .filter((s) => IDENT_RE.test(s));

    const quotedTable = quoteIdent(table);
    const colListSql = allKeys.map(quoteIdent).join(', ');
    const conflictSql = conflictCols.map(quoteIdent).join(', ');
    const updateCols = allKeys.filter((c) => !conflictCols.includes(c));
    const onConflictSql =
      ignoreDuplicates || updateCols.length === 0
        ? `ON CONFLICT (${conflictSql}) DO NOTHING`
        : `ON CONFLICT (${conflictSql}) DO UPDATE SET ${updateCols
            .map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`)
            .join(', ')}`;

    const CHUNK_SIZE = 100;
    for (let offset = 0; offset < rows.length; offset += CHUNK_SIZE) {
      const chunk = rows.slice(offset, offset + CHUNK_SIZE);
      const values: unknown[] = [];
      const rowPlaceholders: string[] = [];

      for (const row of chunk) {
        const placeholders: string[] = [];
        for (const col of allKeys) {
          const val = row[col] === undefined ? null : row[col];
          values.push(val);
          placeholders.push(`$${values.length}`);
        }
        rowPlaceholders.push(`(${placeholders.join(', ')})`);
      }

      const sql = `INSERT INTO ${quotedTable} (${colListSql}) VALUES ${rowPlaceholders.join(', ')} ${onConflictSql}`;
      await pool.query(sql, values);
    }
  }

  private async upsertWithRetry(
    pool: Pool,
    table: string,
    rows: Record<string, any>[],
    conflictKey: string,
  ): Promise<void> {
    const knownMissing = this.missingColumnsByTable.get(table);
    let working =
      knownMissing && knownMissing.size > 0
        ? stripMissingColumnsFromRows(rows, knownMissing)
        : rows;

    for (let attempt = 0; attempt < 24; attempt++) {
      try {
        await this.upsertRowsBatch(pool, table, working, conflictKey);
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const missingCol = extractMissingColumnName(msg);
        if (missingCol && missingCol !== 'id') {
          let tableSet = this.missingColumnsByTable.get(table);
          if (!tableSet) {
            tableSet = new Set<string>();
            this.missingColumnsByTable.set(table, tableSet);
          }
          tableSet.add(missingCol);
          this.logOnce(
            `col:${table}.${missingCol}`,
            `[AWS RDS PostgreSQL] Column "${table}.${missingCol}" is missing in schema — skipping until database/aws-rds-schema.sql is applied.`,
          );
          working = stripMissingColumnsFromRows(working, [missingCol]);
          continue;
        }

        if (table === 'announcements' && /status_check|recipient_scope_check/i.test(msg)) {
          working = working.map((r) => ({
            ...r,
            status: r.status === 'failed' ? 'sent' : r.status,
            recipient_scope: r.recipient_scope === 'course_group' ? 'course_students' : r.recipient_scope,
          }));
          continue;
        }

        if (table === 'payment_orders' && /payment_method_check/i.test(msg)) {
          working = working.map((r) => ({
            ...r,
            payment_method: r.payment_method === 'upi' || r.payment_method === 'qr' ? r.payment_method : null,
          }));
          continue;
        }

        throw err;
      }
    }
    throw new Error(`Upsert ${table}: exceeded retry limit`);
  }

  seedSnapshot(db: PlatformDatabase): void {
    const tables = buildPlatformTableRows(db);
    this.lastIds.clear();
    this.lastHashes.clear();
    this.lastTableErrors = {};
    this.lastError = '';
    for (const [table, rows] of Object.entries(tables)) {
      const idSet = new Set<string>();
      const hashMap = new Map<string, string>();
      for (const r of rows) {
        const key = String(r.id ?? `${r.question_id}:${r.option_index}`);
        idSet.add(key);
        hashMap.set(key, this.hashRow(table, r));
      }
      this.lastIds.set(table, idSet);
      this.lastHashes.set(table, hashMap);
    }
  }

  enqueue(db: PlatformDatabase): void {
    this.pendingDb = JSON.parse(JSON.stringify(db)) as PlatformDatabase;
    this.dirty = true;
    if (!this.syncing) {
      void this.flush();
    }
  }

  async flushNow(db: PlatformDatabase): Promise<{ ok: boolean; error?: string }> {
    this.pendingDb = JSON.parse(JSON.stringify(db)) as PlatformDatabase;
    this.dirty = true;
    while (this.syncing) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await this.flush();
    if (this.lastError) {
      return { ok: false, error: this.lastError };
    }
    return { ok: true };
  }

  async forceFullPush(
    db: PlatformDatabase,
  ): Promise<{ ok: boolean; error?: string; tableErrors: Record<string, string> }> {
    this.lastHashes.clear();
    this.tableColumnsCache.clear();
    const res = await this.flushNow(db);
    return { ...res, tableErrors: { ...this.lastTableErrors } };
  }

  private async flush(): Promise<void> {
    this.syncing = true;
    while (this.dirty && this.pendingDb) {
      this.dirty = false;
      const snapshot = this.pendingDb;
      try {
        const tableErrors = await this.pushDiff(snapshot);
        this.lastTableErrors = tableErrors;
        const entries = Object.entries(tableErrors);
        if (entries.length > 0) {
          this.lastError = entries.map(([t, msg]) => `${t}: ${msg}`).join(' | ');
          console.error('[AWS RDS PostgreSQL sync errors]', this.lastError);
        } else {
          this.lastError = '';
        }
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'AWS RDS PostgreSQL sync failed';
        console.error('[AWS RDS PostgreSQL sync error]', this.lastError);
      }
    }
    this.syncing = false;
  }

  private async pushDiff(db: PlatformDatabase): Promise<Record<string, string>> {
    const pool = getAwsPostgresPool();
    if (!pool) return {};
    const allTables = buildPlatformTableRows(db);
    const tableErrors: Record<string, string> = {};

    const removedByTable = new Map<string, string[]>();
    for (const table of PLATFORM_UPSERT_ORDER) {
      const prevIds = this.lastIds.get(table) || new Set<string>();
      const currentIds = new Set((allTables[table] || []).map((r) => String(r.id)));
      const removed: string[] = [];
      for (const oldId of prevIds) {
        if (!currentIds.has(oldId)) removed.push(oldId);
      }
      if (removed.length > 0) removedByTable.set(table, removed);
    }

    for (const table of [...PLATFORM_UPSERT_ORDER].reverse()) {
      const removed = removedByTable.get(table);
      if (removed && removed.length > 0) {
        const validIds = removed.filter((id) => table === 'platform_settings' || isUuid(id));
        if (validIds.length > 0) {
          try {
            await pool.query(
              `DELETE FROM ${quoteIdent(table)} WHERE id = ANY($1::${table === 'platform_settings' ? 'text' : 'uuid'}[])`,
              [validIds],
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            tableErrors[table] = `Delete failed: ${msg}`;
            continue;
          }
        }
        const current = this.lastIds.get(table);
        if (current) {
          for (const id of removed) current.delete(id);
        }
        removedByTable.delete(table);
      }
    }

    for (const table of PLATFORM_UPSERT_ORDER) {
      const rows = allTables[table] || [];
      const prevHashes = this.lastHashes.get(table) || new Map<string, string>();
      const changed: Record<string, any>[] = [];
      const nextIds = new Set<string>();
      const nextHashes = new Map<string, string>();

      for (const r of rows) {
        const id = String(r.id);
        const hash = this.hashRow(table, r);
        nextIds.add(id);
        nextHashes.set(id, hash);
        if (prevHashes.get(id) !== hash) {
          changed.push(r);
        }
      }

      let tableSucceeded = true;
      if (changed.length > 0) {
        try {
          await this.upsertWithRetry(pool, table, changed, conflictKeyForTable(table));
        } catch (err) {
          tableSucceeded = false;
          tableErrors[table] = err instanceof Error ? err.message : String(err);
        }

        if (tableSucceeded && table === 'questions') {
          try {
            for (const qRow of changed) {
              const qId = String(qRow.id);
              const qObj = db.questions.find((q) => q.id === qId);
              if (!qObj) continue;
              const optRows = qObj.options.map((text, idx) => ({
                question_id: qId,
                option_index: idx,
                option_text: text,
                is_correct: idx === qObj.correctOptionIndex,
              }));
              await this.upsertRowsBatch(pool, 'question_options', optRows, 'question_id,option_index');
              const latestV = qObj.versions[qObj.versions.length - 1];
              if (latestV) {
                await pool.query(
                  'DELETE FROM question_versions WHERE question_id = $1 AND version = $2',
                  [qId, latestV.version],
                );
                await pool.query(
                  `INSERT INTO question_versions (question_id, version, question_text, options_json, correct_option_index, explanation, edited_by, created_at)
                   VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)`,
                  [
                    qId,
                    latestV.version,
                    latestV.questionText,
                    JSON.stringify(latestV.options),
                    latestV.correctOptionIndex,
                    latestV.explanation,
                    isUuid(latestV.editedBy) ? latestV.editedBy : null,
                    latestV.editedAt,
                  ],
                );
              }
            }
          } catch (err) {
            tableErrors.question_options = err instanceof Error ? err.message : String(err);
          }
        }

        if (tableSucceeded && table === 'payment_orders') {
          try {
            for (const oRow of changed) {
              const oObj = db.payments.find((p) => p.id === oRow.id);
              if (!oObj) continue;
              await pool.query('DELETE FROM payment_verification_logs WHERE payment_order_id = $1', [oObj.id]);
              for (const l of oObj.logs) {
                await pool.query(
                  `INSERT INTO payment_verification_logs (payment_order_id, action, actor, details, created_at)
                   VALUES ($1, $2, $3, $4::jsonb, $5)`,
                  [
                    oObj.id,
                    l.action,
                    l.actor,
                    JSON.stringify({ note: l.note, reason: l.reason || null, metadata: l.metadata || null }),
                    l.at,
                  ],
                );
              }
            }
          } catch (err) {
            tableErrors.payment_verification_logs = err instanceof Error ? err.message : String(err);
          }
        }
      }

      if (table === 'practice_attempts') {
        try {
          const ansRows = allTables.practice_answers || [];
          const prevAnsHashes = this.lastHashes.get('practice_answers') || new Map<string, string>();
          const nextAnsHashes = new Map<string, string>();
          const changedAns: Record<string, any>[] = [];
          for (const r of ansRows) {
            const key = String(r.id);
            const h = JSON.stringify(r);
            nextAnsHashes.set(key, h);
            if (prevAnsHashes.get(key) !== h) {
              changedAns.push({
                attempt_id: r.attempt_id,
                question_id: r.question_id,
                selected_index: r.selected_index,
                is_marked_for_review: r.is_marked_for_review,
                updated_at: r.updated_at,
              });
            }
          }
          if (changedAns.length > 0) {
            await this.upsertRowsBatch(pool, 'practice_answers', changedAns, 'attempt_id,question_id');
          }
          this.lastHashes.set('practice_answers', nextAnsHashes);
        } catch (err) {
          tableErrors.practice_answers = err instanceof Error ? err.message : String(err);
        }
      }

      if (tableSucceeded) {
        this.lastHashes.set(table, nextHashes);
        this.lastIds.set(table, new Set(nextIds));
      }
    }

    if (db.processedWebhookEvents.length > 0) {
      try {
        await this.upsertRowsBatch(
          pool,
          'payment_webhook_events',
          db.processedWebhookEvents.map((eventId) => ({
            provider_event_id: eventId,
            signature_valid: true,
            payload: JSON.stringify({}),
          })),
          'provider_event_id',
          true,
        );
      } catch (err) {
        tableErrors.payment_webhook_events = err instanceof Error ? err.message : String(err);
      }
    }

    return tableErrors;
  }
}

export const awsPostgresSyncer = new AwsPostgresSyncer();

export async function deleteRowFromAwsPostgres(table: string, id: string): Promise<void> {
  const pool = getAwsPostgresPool();
  if (!pool || !isUuid(id)) return;
  await pool.query(`DELETE FROM ${quoteIdent(table)} WHERE id = $1`, [id]);
}

export async function fetchAwsPostgresTableCounts(): Promise<{
  counts: Record<string, number | null>;
  errors: Record<string, string>;
}> {
  const pool = getAwsPostgresPool();
  const counts: Record<string, number | null> = {};
  const errors: Record<string, string> = {};
  if (!pool) {
    return { counts, errors: { _client: 'AWS RDS PostgreSQL is not configured.' } };
  }
  await Promise.all(
    DIAGNOSTIC_TABLES.map(async (table) => {
      try {
        const res = await pool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM ${quoteIdent(table)}`,
        );
        counts[table] = Number(res.rows[0]?.cnt ?? 0);
      } catch (err) {
        counts[table] = null;
        errors[table] = err instanceof Error ? err.message : String(err);
      }
    }),
  );
  return { counts, errors };
}
