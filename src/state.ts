/**
 * The bridge's persistent state: per-conversation settings, group memory, the
 * access lists, open-group quota, passive-reply quota, a persona's timers and
 * the notify rate log, in one SQLite database in the state directory.
 *
 * Kept apart from history.db on purpose: group agents are told they may open
 * history.db read-only themselves, and nothing here — op and ban lists, quota,
 * other groups' memory, session ids — belongs where they can read it.
 *
 * `qq-notify` and the pairing command are processes of their own that open
 * the same file, so it runs in WAL mode with a busy timeout.
 *
 * The JSON files this state used to live in are imported on open, in one
 * transaction, whenever they are newer than the last import — see
 * `importJson`. They are left in place and never written by this code: the
 * crash rollback can check out a commit that only reads them, and with
 * access.json gone that commit would answer nobody, the owner included.
 * Deleting them is the operator's call once the new version has proven itself.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { CodexApprovalMode } from './codex.js'
import type { GroupMemoryEntry } from './turn.js'

export const STATE_DIR = process.env.QQ_STATE_DIR ?? join(homedir(), '.claude', 'channels', 'qq')

/**
 * The operator's private chat. One key, not one per openid: the bridge is
 * single-operator, and every allowlisted sender shares this session and gets
 * its replies — keying it by sender would split that session in two.
 */
export const PRIVATE_KEY = 'c2c'

/**
 * How much of the work rides along with the answer.
 *
 * `full` is the whole trace — thinking summaries, each tool with its
 * arguments, and what the shell printed back. `balanced` keeps only its
 * shape: that thinking is happening, and which tools went by. `off` is the
 * answer alone.
 *
 * None of these levels is what tells the operator the agent is alive — QQ
 * blinks a caret on a message whose stream is still open, and marks the bot
 * offline when the connection drops. Both are free and neither can lie about
 * the process being gone. These levels are only about how much detail is
 * worth the screen.
 */
export type TraceLevel = 'full' | 'balanced' | 'off'

/**
 * What survives a restart, per conversation.
 *
 * The session id matters most — without it every restart starts a fresh
 * conversation — but workdir and permission mode are just as load-bearing:
 * a bridge that forgets them silently runs the next task in the wrong
 * directory, or under stricter rules than the operator last chose.
 *
 * Absent and null both mean unset. A patch that names a field with undefined
 * or null clears it.
 */
export type ConversationState = {
  session_id?: string | null
  workdir?: string
  permission_mode?: string
  approval_mode?: CodexApprovalMode
  /** Set with /model; absent means inherit. */
  model?: string
  /** Set with /effort; absent means inherit. */
  effort?: string
  trace_level?: TraceLevel
  /** Groups only: the owner's override, set with /group name set. */
  name?: string | null
  /** Groups only: the name QQ reported, and when it was last asked for, failed or not. */
  qq_name?: string | null
  qq_name_checked_at?: number
  /** Groups only: set with /group trust. */
  trusted?: boolean
  /** Groups only: set with /group open. */
  open?: boolean
  /** Groups only: kept by the agent with qq_group_memory. */
  memory?: GroupMemoryEntry[]
}

const TEXT_COLUMNS = [
  'session_id', 'workdir', 'permission_mode', 'approval_mode', 'model', 'effort', 'trace_level', 'name', 'qq_name',
] as const
const INT_COLUMNS = ['qq_name_checked_at'] as const
const BOOL_COLUMNS = ['trusted', 'open'] as const
const COLUMNS: readonly string[] = [...TEXT_COLUMNS, ...INT_COLUMNS, ...BOOL_COLUMNS]

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS conversations (
    key                TEXT PRIMARY KEY,
    session_id         TEXT,
    workdir            TEXT,
    permission_mode    TEXT,
    approval_mode      TEXT,
    model              TEXT,
    effort             TEXT,
    trace_level        TEXT,
    name               TEXT,
    qq_name            TEXT,
    qq_name_checked_at INTEGER,
    trusted            INTEGER,
    open               INTEGER
  );
  CREATE TABLE IF NOT EXISTS group_memory (
    conversation TEXT    NOT NULL,
    id           TEXT    NOT NULL,
    text         TEXT    NOT NULL,
    by           TEXT    NOT NULL,
    at           INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS group_memory_conversation ON group_memory (conversation);
  CREATE TABLE IF NOT EXISTS access_members (
    openid TEXT NOT NULL,
    list   TEXT NOT NULL CHECK (list IN ('owner', 'op', 'banned', 'friend')),
    remark TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (openid, list)
  );
  CREATE TABLE IF NOT EXISTS nicknames (
    nickname TEXT PRIMARY KEY
  );
  CREATE TABLE IF NOT EXISTS pairing (
    code       TEXT PRIMARY KEY,
    openid     TEXT    NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS quota (
    openid             TEXT PRIMARY KEY,
    last               INTEGER NOT NULL,
    day                TEXT    NOT NULL,
    count              INTEGER NOT NULL,
    session_start      INTEGER,
    session_follow_ups INTEGER,
    warned_window      INTEGER,
    warned_day         TEXT
  );
  CREATE TABLE IF NOT EXISTS passive (
    msg_id   TEXT PRIMARY KEY,
    used     INTEGER NOT NULL,
    first_at INTEGER NOT NULL,
    rejected INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS passive_last (
    openid TEXT PRIMARY KEY,
    msg_id TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS notify_sent (
    at   INTEGER NOT NULL,
    hash TEXT    NOT NULL
  );
  CREATE TABLE IF NOT EXISTS timers (
    id         TEXT PRIMARY KEY,
    cron       TEXT,
    until_at   INTEGER,
    window     INTEGER NOT NULL,
    note       TEXT    NOT NULL,
    planned_at INTEGER NOT NULL,
    fire_at    INTEGER NOT NULL
  );
`

/** The newest modification time among the JSON files when they were last imported. */
const IMPORTED_KEY = 'json_imported_mtime'

const JSON_FILES = ['session.json', 'access.json', 'passive.json', 'quota.json', 'notify-rate.json']

/**
 * Open (creating if needed) a state database. With `legacyDir`, the JSON files
 * there are imported when they are newer than the last import. Throws rather than hand back an empty
 * state: an empty access list answers nobody and an empty session row starts
 * the operator over, which is what this file exists to prevent.
 */
export function openStateDb(path: string, legacyDir: string | null = null): DatabaseSync {
  const fresh = path !== ':memory:' && !existsSync(path)
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  if (fresh) chmodSync(path, 0o600)
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(SCHEMA)
  if (legacyDir) importJson(db, legacyDir)
  return db
}

let shared: DatabaseSync | null = null

/** This process's handle on `state.db` in the state directory, opened on first use. */
export function stateDb(): DatabaseSync {
  shared ??= openStateDb(join(STATE_DIR, 'state.db'), STATE_DIR)
  return shared
}

/** Run `fn` in one write transaction, taken up front so two processes cannot interleave. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

// ------------------------------------------------------------------ meta

export function readMeta(key: string, db = stateDb()): string | null {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined
  return row?.value ?? null
}

/** null deletes the key. */
export function writeMeta(key: string, value: string | null, db = stateDb()): void {
  if (value === null) db.prepare('DELETE FROM meta WHERE key = ?').run(key)
  else db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value)
}

// --------------------------------------------------------- conversations

export function readConversation(key: string, db = stateDb()): ConversationState {
  const row = db.prepare('SELECT * FROM conversations WHERE key = ?').get(key) as Record<string, unknown> | undefined
  const state: Record<string, unknown> = {}
  if (row) {
    for (const column of COLUMNS) {
      const value = row[column]
      if (value === null || value === undefined) continue
      state[column] = (BOOL_COLUMNS as readonly string[]).includes(column) ? value === 1 : value
    }
  }
  const memory = readMemory(key, db)
  if (memory.length) state.memory = memory
  return state as ConversationState
}

/** Every conversation with a row, the private one included. */
export function conversationKeys(db = stateDb()): string[] {
  return (db.prepare('SELECT key FROM conversations').all() as { key: string }[]).map(row => row.key)
}

export function patchConversation(key: string, patch: ConversationState, db = stateDb()): void {
  transaction(db, () => writeConversation(db, key, patch))
}

function writeConversation(db: DatabaseSync, key: string, patch: ConversationState): void {
  const columns = Object.keys(patch).filter(column => column !== 'memory')
  for (const column of columns) if (!COLUMNS.includes(column)) throw new Error(`unknown conversation field ${column}`)
  const values = columns.map(column => {
    const value = (patch as Record<string, unknown>)[column]
    if (value === undefined || value === null) return null
    return typeof value === 'boolean' ? Number(value) : (value as string | number)
  })
  const names = ['key', ...columns]
  const update = columns.length
    ? `DO UPDATE SET ${columns.map(column => `${column} = excluded.${column}`).join(', ')}`
    : 'DO NOTHING'
  db.prepare(
    `INSERT INTO conversations (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')}) ON CONFLICT (key) ${update}`,
  ).run(key, ...values)
  if ('memory' in patch) {
    db.prepare('DELETE FROM group_memory WHERE conversation = ?').run(key)
    const insert = db.prepare('INSERT INTO group_memory (conversation, id, text, by, at) VALUES (?, ?, ?, ?, ?)')
    // Ids are short random strings that were never checked for collisions, so
    // they are not a key: a duplicate must not refuse the write.
    for (const e of patch.memory ?? []) insert.run(key, String(e.id ?? ''), String(e.text ?? ''), String(e.by ?? ''), Number(e.at ?? 0))
  }
}

function readMemory(key: string, db: DatabaseSync): GroupMemoryEntry[] {
  // rowid is insertion order, which is the order the entries were written in.
  const rows = db.prepare('SELECT id, text, by, at FROM group_memory WHERE conversation = ? ORDER BY rowid').all(key) as GroupMemoryEntry[]
  // Rows come back with a null prototype; callers expect plain objects.
  return rows.map(row => ({ ...row }))
}

// ---------------------------------------------------------------- access

export type Pending = { openid: string; expires_at: number }

export type Access = {
  policy: 'allowlist' | 'open'
  /** The owner: private chat, approvals, and slash commands everywhere. */
  allowed: string[]
  pending: Record<string, Pending>
  /**
   * Group members whose @ starts a turn, member_openid → remark. The owner is
   * an op without being listed here, and can never be removed.
   */
  ops: Record<string, string>
  /**
   * Names that address this bot in any group, as an @ of it does, when a
   * message from an op opens with one. Bot-wide: shared by every group.
   */
  nicknames: string[]
  /**
   * Members nothing they do wakes the bot, member_openid → remark. Their
   * messages are still recorded. Never holds the owner, nor anyone on `ops`.
   */
  banned: Record<string, string>
  /**
   * Members the owner marked as friends, member_openid → remark: in an open
   * group they get more turns a day than the public. Never holds the banned.
   */
  friends: Record<string, string>
}

const LISTS = { owner: 'allowed', op: 'ops', banned: 'banned', friend: 'friends' } as const

export function readAccess(db = stateDb()): Access {
  const access: Access = {
    policy: readMeta('access_policy', db) === 'open' ? 'open' : 'allowlist',
    allowed: [],
    pending: {},
    ops: {},
    nicknames: [],
    banned: {},
    friends: {},
  }
  const members = db.prepare('SELECT openid, list, remark FROM access_members ORDER BY rowid').all() as {
    openid: string
    list: keyof typeof LISTS
    remark: string
  }[]
  for (const { openid, list, remark } of members) {
    if (list === 'owner') access.allowed.push(openid)
    else access[LISTS[list]][openid] = remark
  }
  access.nicknames = (db.prepare('SELECT nickname FROM nicknames ORDER BY rowid').all() as { nickname: string }[])
    .map(row => row.nickname)
  for (const row of db.prepare('SELECT code, openid, expires_at FROM pairing').all() as (Pending & { code: string })[]) {
    access.pending[row.code] = { openid: row.openid, expires_at: row.expires_at }
  }
  return access
}

/** Replace the whole access state with `a`. */
export function writeAccess(a: Access, db = stateDb()): void {
  transaction(db, () => replaceAccess(db, a))
}

function replaceAccess(db: DatabaseSync, a: Access): void {
  writeMeta('access_policy', a.policy, db)
  db.exec('DELETE FROM access_members; DELETE FROM nicknames; DELETE FROM pairing;')
  const member = db.prepare('INSERT OR REPLACE INTO access_members (openid, list, remark) VALUES (?, ?, ?)')
  for (const openid of a.allowed) member.run(openid, 'owner', '')
  for (const [list, field] of Object.entries(LISTS)) {
    if (field === 'allowed') continue
    for (const [openid, remark] of Object.entries(a[field])) member.run(openid, list, remark)
  }
  const nickname = db.prepare('INSERT OR IGNORE INTO nicknames (nickname) VALUES (?)')
  for (const n of a.nicknames) nickname.run(n)
  const pairing = db.prepare('INSERT INTO pairing (code, openid, expires_at) VALUES (?, ?, ?)')
  for (const [code, p] of Object.entries(a.pending)) pairing.run(code, p.openid, p.expires_at)
}

/** access.json's shape, made safe: anything malformed is dropped, never trusted. */
export function normalizeAccess(raw: Partial<Access>): Access {
  const record = (v: unknown) =>
    Object.fromEntries(Object.entries(typeof v === 'object' && v ? v : {}).filter(([, r]) => typeof r === 'string')) as Record<string, string>
  return {
    policy: raw.policy === 'open' ? 'open' : 'allowlist',
    allowed: Array.isArray(raw.allowed) ? raw.allowed.filter(x => typeof x === 'string') : [],
    pending: typeof raw.pending === 'object' && raw.pending ? (raw.pending as Record<string, Pending>) : {},
    ops: record(raw.ops),
    nicknames: Array.isArray(raw.nicknames) ? raw.nicknames.filter(x => typeof x === 'string' && x) : [],
    banned: record(raw.banned),
    friends: record(raw.friends),
  }
}

// ----------------------------------------------------------------- quota

export type QuotaEntry = {
  /** When the last accepted turn started. */
  last: number
  /** The Beijing calendar day `count` belongs to. */
  day: string
  count: number
  /** The session under way: when it began, and how many follow-ups it has had. */
  session?: { start: number; followUps: number }
  /** `last` of the cooldown window a refusal was already sent for. */
  warnedWindow?: number
  /** The day a daily-limit refusal was already sent on. */
  warnedDay?: string
}

type QuotaRow = {
  openid: string
  last: number
  day: string
  count: number
  session_start: number | null
  session_follow_ups: number | null
  warned_window: number | null
  warned_day: string | null
}

export function readQuota(db = stateDb()): Record<string, QuotaEntry> {
  const all: Record<string, QuotaEntry> = {}
  for (const row of db.prepare('SELECT * FROM quota').all() as QuotaRow[]) {
    const e: QuotaEntry = { last: row.last, day: row.day, count: row.count }
    if (row.session_start !== null) e.session = { start: row.session_start, followUps: row.session_follow_ups ?? 0 }
    if (row.warned_window !== null) e.warnedWindow = row.warned_window
    if (row.warned_day !== null) e.warnedDay = row.warned_day
    all[row.openid] = e
  }
  return all
}

/** Replace every quota entry with `all`. */
export function writeQuota(all: Record<string, QuotaEntry>, db = stateDb()): void {
  transaction(db, () => replaceQuota(db, all))
}

function replaceQuota(db: DatabaseSync, all: Record<string, QuotaEntry>): void {
  db.exec('DELETE FROM quota')
  const insert = db.prepare(
    'INSERT INTO quota (openid, last, day, count, session_start, session_follow_ups, warned_window, warned_day) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
  for (const [openid, e] of Object.entries(all)) {
    insert.run(openid, e.last, e.day, e.count, e.session?.start ?? null, e.session?.followUps ?? null, e.warnedWindow ?? null, e.warnedDay ?? null)
  }
}

// --------------------------------------------------------------- passive

export type PassiveEntry = { used: number; firstAt: number; rejected?: boolean }

export type PassiveState = { last: Record<string, string>; quota: Record<string, PassiveEntry> }

export function readPassive(db = stateDb()): PassiveState {
  const state: PassiveState = { last: {}, quota: {} }
  for (const row of db.prepare('SELECT openid, msg_id FROM passive_last').all() as { openid: string; msg_id: string }[]) {
    state.last[row.openid] = row.msg_id
  }
  const rows = db.prepare('SELECT msg_id, used, first_at, rejected FROM passive').all() as {
    msg_id: string
    used: number
    first_at: number
    rejected: number
  }[]
  for (const row of rows) {
    state.quota[row.msg_id] = { used: row.used, firstAt: row.first_at, ...(row.rejected ? { rejected: true } : {}) }
  }
  return state
}

/** Replace the passive-reply state with `state`. */
export function writePassive(state: PassiveState, db = stateDb()): void {
  transaction(db, () => replacePassive(db, state))
}

function replacePassive(db: DatabaseSync, state: PassiveState): void {
  db.exec('DELETE FROM passive_last; DELETE FROM passive;')
  const last = db.prepare('INSERT INTO passive_last (openid, msg_id) VALUES (?, ?)')
  for (const [openid, msgId] of Object.entries(state.last)) last.run(openid, msgId)
  const quota = db.prepare('INSERT INTO passive (msg_id, used, first_at, rejected) VALUES (?, ?, ?, ?)')
  for (const [msgId, e] of Object.entries(state.quota)) quota.run(msgId, e.used, e.firstAt, e.rejected ? 1 : 0)
}

// ---------------------------------------------------------------- notify

export type NotifySent = { at: number; hash: string }

export function readNotifySent(db = stateDb()): NotifySent[] {
  return (db.prepare('SELECT at, hash FROM notify_sent ORDER BY rowid').all() as NotifySent[]).map(row => ({ ...row }))
}

/** Replace the notify send log with `sent`. */
export function writeNotifySent(sent: NotifySent[], db = stateDb()): void {
  transaction(db, () => replaceNotifySent(db, sent))
}

function replaceNotifySent(db: DatabaseSync, sent: NotifySent[]): void {
  db.exec('DELETE FROM notify_sent')
  const insert = db.prepare('INSERT INTO notify_sent (at, hash) VALUES (?, ?)')
  for (const s of sent) insert.run(s.at, s.hash)
}

// ------------------------------------------------------------- migration

/**
 * A JSON file's contents, or undefined when it does not exist. One that will
 * not parse throws when `required`; otherwise it reads as absent, which is
 * what the code that wrote it used to do with it.
 */
function readJson(path: string, required: boolean): any {
  if (!existsSync(path)) return undefined
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (err) {
    if (required) throw new Error(`cannot import ${path}: ${(err as Error).message}`)
    console.error(`[state] ${path} unreadable, imported as empty: ${(err as Error).message}`)
    return undefined
  }
}

/** The fields of a conversation as session.json held them; anything else is left behind. */
function conversationFields(raw: Record<string, unknown>): ConversationState {
  const state: Record<string, unknown> = {}
  for (const field of [...COLUMNS, 'memory']) if (raw[field] !== undefined) state[field] = raw[field]
  return state as ConversationState
}

function newestJsonMtime(dir: string): number {
  let newest = 0
  for (const file of JSON_FILES) {
    const path = join(dir, file)
    if (existsSync(path)) newest = Math.max(newest, statSync(path).mtimeMs)
  }
  return newest
}

/**
 * Import the JSON files whenever they are newer than the last import, which
 * on the first open is always. After that only code predating this database
 * writes them — a crash rollback to an old commit, or an old bridge still
 * running while a newer process opened this file first — and whatever it
 * wrote is the latest state, so it replaces what is here. Deleting the files
 * ends this for good.
 *
 * session.json and access.json must parse: importing them as empty would
 * start the operator over and answer nobody. The rest only ever held counts.
 */
function importJson(db: DatabaseSync, dir: string): void {
  const due = () => newestJsonMtime(dir) > Number(readMeta(IMPORTED_KEY, db) ?? -1)
  if (!due()) return
  transaction(db, () => {
    // Checked again inside the write lock: another process may have imported
    // between the check above and taking it.
    if (!due()) return
    const mtime = newestJsonMtime(dir)

    const session = readJson(join(dir, 'session.json'), true)
    const access = readJson(join(dir, 'access.json'), true)
    const quota = readJson(join(dir, 'quota.json'), false)
    const passive = readJson(join(dir, 'passive.json'), false)
    const sent = readJson(join(dir, 'notify-rate.json'), false)

    db.exec('DELETE FROM conversations; DELETE FROM group_memory;')
    const { conversations, stopped_at, stopped_by, stopped_error, ...priv } = session ?? {}
    if (session) {
      writeConversation(db, PRIVATE_KEY, conversationFields(priv))
      for (const [key, state] of Object.entries(conversations ?? {})) {
        writeConversation(db, key, conversationFields(state as Record<string, unknown>))
      }
    }
    writeMeta('stopped_at', stopped_at ? String(stopped_at) : null, db)
    writeMeta('stopped_by', stopped_by ? String(stopped_by) : null, db)
    writeMeta('stopped_error', stopped_error ? String(stopped_error) : null, db)
    replaceAccess(db, normalizeAccess(access ?? {}))
    replaceQuota(db, quota && typeof quota === 'object' ? quota : {})
    replacePassive(db, { last: passive?.last ?? {}, quota: passive?.quota ?? {} })
    replaceNotifySent(db, Array.isArray(sent) ? sent : [])

    writeMeta(IMPORTED_KEY, String(mtime), db)
  })
}
