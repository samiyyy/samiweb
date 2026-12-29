import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  GeneratedOutputMeta,
  ServerActivityEntry,
  StoredFileMeta,
  UploadSession,
} from './types.ts';

export const DATA_ROOT = process.env.OMNICREATE_DATA_DIR
  ? path.resolve(process.env.OMNICREATE_DATA_DIR)
  : process.env.VERCEL
    ? path.join(os.tmpdir(), 'omnicreate_data')
    : path.resolve(process.cwd(), '.omnicreate_data');
export const UPLOADS_DIR = path.join(DATA_ROOT, 'uploads');
export const CHUNKS_DIR = path.join(DATA_ROOT, 'chunks');
export const OUTPUTS_DIR = path.join(DATA_ROOT, 'outputs');
const DB_PATH = path.join(DATA_ROOT, 'workspace_db.json');

interface WorkspaceDb {
  files: StoredFileMeta[];
  outputs: GeneratedOutputMeta[];
  sessions: Record<string, UploadSession>;
  activity: ServerActivityEntry[];
}

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export function ensureStorageDirs(): void {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.mkdirSync(CHUNKS_DIR, { recursive: true });
  fs.mkdirSync(OUTPUTS_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    const initial: WorkspaceDb = { files: [], outputs: [], sessions: {}, activity: [] };
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), 'utf8');
  }
}

export function isValidSafeId(id: string): boolean {
  return typeof id === 'string' && SAFE_ID_REGEX.test(id);
}

export function makeSafeId(prefix = 'id'): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function sanitizeFileName(raw: string): string {
  const base = path.basename(raw || 'untitled');
  const cleaned = base
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || 'untitled').slice(0, 180);
}

export function resolveSafePath(baseDir: string, relativeName: string): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relativeName);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Invalid file path detected.');
  }
  return resolved;
}

export function getExtension(fileName: string): string {
  const ext = path.extname(fileName || '').toLowerCase().replace('.', '');
  return ext.slice(0, 20);
}

function readDb(): WorkspaceDb {
  ensureStorageDirs();
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WorkspaceDb>;
    return {
      files: Array.isArray(parsed.files) ? parsed.files : [],
      outputs: Array.isArray(parsed.outputs) ? parsed.outputs : [],
      sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
      activity: Array.isArray(parsed.activity) ? parsed.activity : [],
    };
  } catch {
    return { files: [], outputs: [], sessions: {}, activity: [] };
  }
}

function writeDb(db: WorkspaceDb): void {
  ensureStorageDirs();
  const payload = JSON.stringify(db, null, 2);
  const tmpPath = `${DB_PATH}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, DB_PATH);
  } catch {
    fs.writeFileSync(DB_PATH, payload, 'utf8');
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure
    }
  }
}

export function listStoredFiles(): StoredFileMeta[] {
  return readDb().files;
}

export function getStoredFile(id: string): StoredFileMeta | undefined {
  if (!isValidSafeId(id)) return undefined;
  return readDb().files.find((f) => f.id === id);
}

export function upsertStoredFile(meta: StoredFileMeta): StoredFileMeta {
  const db = readDb();
  const idx = db.files.findIndex((f) => f.id === meta.id);
  if (idx >= 0) {
    db.files[idx] = meta;
  } else {
    db.files.unshift(meta);
  }
  writeDb(db);
  return meta;
}

export function updateStoredFileMeta(
  id: string,
  patch: Partial<Pick<StoredFileMeta, 'name' | 'folder' | 'status' | 'summary' | 'errorMessage'>>
): StoredFileMeta | undefined {
  const db = readDb();
  const idx = db.files.findIndex((f) => f.id === id);
  if (idx < 0) return undefined;
  db.files[idx] = { ...db.files[idx], ...patch };
  writeDb(db);
  return db.files[idx];
}

export function deleteStoredFile(id: string): StoredFileMeta | undefined {
  if (!isValidSafeId(id)) return undefined;
  const db = readDb();
  const idx = db.files.findIndex((f) => f.id === id);
  if (idx < 0) return undefined;
  const [removed] = db.files.splice(idx, 1);
  writeDb(db);
  if (removed?.diskName) {
    try {
      const target = resolveSafePath(UPLOADS_DIR, removed.diskName);
      if (fs.existsSync(target)) fs.unlinkSync(target);
    } catch {
      // Ignore missing file on cleanup
    }
  }
  return removed;
}

export function listGeneratedOutputs(): GeneratedOutputMeta[] {
  return readDb().outputs;
}

export function getGeneratedOutput(id: string): GeneratedOutputMeta | undefined {
  if (!isValidSafeId(id)) return undefined;
  return readDb().outputs.find((o) => o.id === id);
}

export function upsertGeneratedOutput(meta: GeneratedOutputMeta): GeneratedOutputMeta {
  const db = readDb();
  const idx = db.outputs.findIndex((o) => o.id === meta.id);
  if (idx >= 0) {
    db.outputs[idx] = meta;
  } else {
    db.outputs.unshift(meta);
  }
  writeDb(db);
  return meta;
}

export function renameGeneratedOutput(id: string, title: string): GeneratedOutputMeta | undefined {
  const db = readDb();
  const idx = db.outputs.findIndex((o) => o.id === id);
  if (idx < 0) return undefined;
  db.outputs[idx] = { ...db.outputs[idx], title: title.trim().slice(0, 180) };
  writeDb(db);
  return db.outputs[idx];
}

export function deleteGeneratedOutput(id: string): GeneratedOutputMeta | undefined {
  if (!isValidSafeId(id)) return undefined;
  const db = readDb();
  const idx = db.outputs.findIndex((o) => o.id === id);
  if (idx < 0) return undefined;
  const [removed] = db.outputs.splice(idx, 1);
  writeDb(db);
  if (removed?.diskName) {
    try {
      const target = resolveSafePath(OUTPUTS_DIR, removed.diskName);
      if (fs.existsSync(target)) fs.unlinkSync(target);
    } catch {
      // Ignore cleanup errors
    }
  }
  return removed;
}

export function createUploadSession(session: UploadSession): UploadSession {
  const db = readDb();
  db.sessions[session.uploadId] = session;
  writeDb(db);
  const sessionDir = resolveSafePath(CHUNKS_DIR, session.uploadId);
  fs.mkdirSync(sessionDir, { recursive: true });
  return session;
}

export function getUploadSession(uploadId: string): UploadSession | undefined {
  if (!isValidSafeId(uploadId)) return undefined;
  return readDb().sessions[uploadId];
}

export function markChunkReceived(uploadId: string, chunkIndex: number): UploadSession | undefined {
  const db = readDb();
  const session = db.sessions[uploadId];
  if (!session) return undefined;
  if (!session.receivedChunks.includes(chunkIndex)) {
    session.receivedChunks.push(chunkIndex);
    session.receivedChunks.sort((a, b) => a - b);
    writeDb(db);
  }
  return session;
}

export function deleteUploadSession(uploadId: string): void {
  const db = readDb();
  if (db.sessions[uploadId]) {
    delete db.sessions[uploadId];
    writeDb(db);
  }
  try {
    const sessionDir = resolveSafePath(CHUNKS_DIR, uploadId);
    if (fs.existsSync(sessionDir)) fs.rmSync(sessionDir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors
  }
}

export function appendActivity(
  entry: Omit<ServerActivityEntry, 'id' | 'createdAt'>
): ServerActivityEntry {
  const db = readDb();
  const record: ServerActivityEntry = {
    id: makeSafeId('act'),
    ...entry,
    createdAt: new Date().toISOString(),
  };
  db.activity.unshift(record);
  if (db.activity.length > 250) {
    db.activity = db.activity.slice(0, 250);
  }
  writeDb(db);
  return record;
}

export function listActivity(): ServerActivityEntry[] {
  return readDb().activity;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val < 10 && exp > 0 ? val.toFixed(1) : Math.round(val)} ${units[exp]}`;
}
