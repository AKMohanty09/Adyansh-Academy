import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AdminAccount, PlatformSettings } from '../src/shared/types.ts';

interface SqliteStatement {
  run: (...params: unknown[]) => unknown;
  get: (...params: unknown[]) => Record<string, unknown> | undefined;
  all: (...params: unknown[]) => Array<Record<string, unknown>>;
}

interface SqliteDatabase {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
  close: () => void;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'adyansh-academy.sqlite');
const SCHEMA_FILE = path.resolve(process.cwd(), 'cloudflare/schema.sql');
export const LOCAL_MEDIA_DIR = path.join(DATA_DIR, 'media');
export const LOCAL_PRIVATE_DIR = path.join(DATA_DIR, 'private_attachments');

const MEDIA_CAT_TO_SCHEMA: Record<string, string> = {
  course_thumbnail: 'course_thumbnail',
  group_photo: 'announcement',
  group_message: 'announcement',
  announcement: 'announcement',
  brand_logo: 'brand_logo',
  avatar: 'student_avatar',
  category_icon: 'category_icon',
  teacher_avatar: 'teacher_avatar',
  general: 'document',
};

let sqliteDb: SqliteDatabase | null = null;
let cachedTableCount = 0;
let lastInitError = '';

function openSqliteDatabase(filePath: string): SqliteDatabase | null {
  try {
    const req = createRequire(import.meta.url);
    const mod = req('node:sqlite') as { DatabaseSync: new (p: string) => SqliteDatabase };
    return new mod.DatabaseSync(filePath);
  } catch (err) {
    lastInitError = err instanceof Error ? err.message : 'node:sqlite unavailable';
    return null;
  }
}

export function ensureLocalStorageDirs(): void {
  for (const dir of [DATA_DIR, LOCAL_MEDIA_DIR, LOCAL_PRIVATE_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

/**
 * Initializes the local D1-compatible SQLite database directly from `cloudflare/schema.sql`
 * so all 40 tables, constraints, indexes, and foreign keys run locally right inside this workspace.
 */
export function initLocalD1Database(): {
  ok: boolean;
  tableCount: number;
  dbPath: string;
  error?: string;
} {
  ensureLocalStorageDirs();
  if (sqliteDb) {
    return { ok: true, tableCount: cachedTableCount, dbPath: DB_FILE };
  }

  const db = openSqliteDatabase(DB_FILE);
  if (!db) {
    return { ok: false, tableCount: 0, dbPath: DB_FILE, error: lastInitError };
  }

  try {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA foreign_keys = ON;');
    if (fs.existsSync(SCHEMA_FILE)) {
      const schemaSql = fs.readFileSync(SCHEMA_FILE, 'utf8');
      db.exec(schemaSql);
    }
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all();
    cachedTableCount = tables.length;
    sqliteDb = db;
    lastInitError = '';
    return { ok: true, tableCount: cachedTableCount, dbPath: DB_FILE };
  } catch (err) {
    lastInitError = err instanceof Error ? err.message : 'Failed to initialize local SQLite schema';
    try {
      db.close();
    } catch {
      // ignore close error
    }
    return { ok: false, tableCount: 0, dbPath: DB_FILE, error: lastInitError };
  }
}

export function getLocalD1Status(): {
  ready: boolean;
  engine: 'local_d1_sqlite' | 'json_fallback';
  dbFile: string;
  tableCount: number;
  fileSizeBytes: number;
  error?: string;
} {
  let fileSizeBytes = 0;
  try {
    if (fs.existsSync(DB_FILE)) {
      fileSizeBytes = fs.statSync(DB_FILE).size;
    }
  } catch {
    fileSizeBytes = 0;
  }
  return {
    ready: Boolean(sqliteDb),
    engine: sqliteDb ? 'local_d1_sqlite' : 'json_fallback',
    dbFile: 'data/adyansh-academy.sqlite',
    tableCount: cachedTableCount,
    fileSizeBytes,
    ...(lastInitError ? { error: lastInitError } : {}),
  };
}

export function syncAdminToLocalD1(admin: AdminAccount | null): void {
  if (!admin) return;
  if (!sqliteDb) {
    initLocalD1Database();
  }
  if (!sqliteDb) return;
  try {
    const nowIso = new Date().toISOString();
    const userId = `usr_${admin.id}`;
    sqliteDb
      .prepare(
        `INSERT INTO users (id, email, password_hash, role, full_name, avatar_url, email_verified_at, is_active, updated_at)
         VALUES (?, ?, ?, 'admin', ?, ?, ?, 1, ?)
         ON CONFLICT(id) DO UPDATE SET
           email = excluded.email,
           password_hash = excluded.password_hash,
           full_name = excluded.full_name,
           avatar_url = excluded.avatar_url,
           updated_at = excluded.updated_at`,
      )
      .run(userId, admin.email.toLowerCase(), admin.passwordHash, admin.name, admin.avatarUrl || '', nowIso, nowIso);

    sqliteDb
      .prepare(
        `INSERT INTO administrators (id, user_id, admin_role)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET admin_role = excluded.admin_role`,
      )
      .run(admin.id, userId, admin.role || 'Super Admin');
  } catch {
    // Non-fatal mirror error when store JSON remains canonical in preview
  }
}

export function syncSettingsToLocalD1(settings: PlatformSettings): void {
  if (!sqliteDb) return;
  try {
    const nowIso = new Date().toISOString();
    sqliteDb
      .prepare(
        `INSERT INTO application_settings (key, value_json, updated_at)
         VALUES ('platform', ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`,
      )
      .run(JSON.stringify(settings), nowIso);
  } catch {
    // Non-fatal mirror error
  }
}

export function upsertLocalMediaIndex(meta: {
  id: string;
  r2Key: string;
  category: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  isPublic?: boolean;
}): void {
  if (!sqliteDb) initLocalD1Database();
  if (!sqliteDb) return;
  try {
    const schemaCategory = MEDIA_CAT_TO_SCHEMA[meta.category] || 'document';
    sqliteDb
      .prepare(
        `INSERT INTO media_objects (id, r2_key, category, original_filename, mime_type, size_bytes, is_public)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           mime_type = excluded.mime_type,
           size_bytes = excluded.size_bytes`,
      )
      .run(
        meta.id,
        meta.r2Key,
        schemaCategory,
        meta.originalFilename || meta.id,
        meta.mimeType,
        Math.max(1, meta.sizeBytes),
        meta.isPublic ? 1 : 0,
      );
  } catch {
    // Non-fatal index error
  }
}

export function deleteLocalMediaIndex(id: string): void {
  if (!sqliteDb) return;
  try {
    sqliteDb.prepare('DELETE FROM media_objects WHERE id = ?').run(id);
  } catch {
    // Non-fatal
  }
}
