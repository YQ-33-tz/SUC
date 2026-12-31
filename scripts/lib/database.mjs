import { mkdirSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const USERNAME_PATTERN = /^[A-Za-z0-9_\-\u4e00-\u9fa5]{2,24}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class DatabaseError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'DatabaseError';
    this.status = status;
  }
}

export function openDatabase(dbPath) {
  mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      username_key TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
  `);
  return db;
}

function normalizeUsername(username) {
  return String(username || '').trim();
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPassword(password, salt, expectedHash) {
  const actual = Buffer.from(hashPassword(password, salt), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function publicUser(row) {
  if (!row) return null;
  return {
    username: row.username,
    email: row.email,
    createdAt: row.created_at,
  };
}

export function createAuthService(db, { sessionDays = 30 } = {}) {
  const sessionMs = Math.max(1, Number(sessionDays) || 30) * 24 * 60 * 60 * 1000;

  const findUserByKey = db.prepare('SELECT * FROM users WHERE username_key = ?');
  const insertUser = db.prepare(
    'INSERT INTO users (username, username_key, email, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const countUsersStmt = db.prepare('SELECT COUNT(*) AS total FROM users');
  const insertSession = db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
  );
  const findSession = db.prepare(
    `SELECT users.* FROM sessions
     JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
  );
  const deleteSessionStmt = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const deleteExpiredStmt = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

  return {
    register({ username, email, password } = {}) {
      const name = normalizeUsername(username);
      const mail = String(email || '').trim();
      const pass = String(password || '');

      if (!name) throw new DatabaseError(400, '请输入用户名。');
      if (!USERNAME_PATTERN.test(name)) {
        throw new DatabaseError(400, '用户名需为 2–24 个字符，只能包含中文、英文字母、数字、下划线和连字符。');
      }
      if (!EMAIL_PATTERN.test(mail)) throw new DatabaseError(400, '请输入有效的邮箱地址。');
      if (pass.length < 8) throw new DatabaseError(400, '密码至少需要 8 位。');
      if (pass.length > 64) throw new DatabaseError(400, '密码不能超过 64 位。');
      if (!/[A-Za-z]/.test(pass) || !/\d/.test(pass)) {
        throw new DatabaseError(400, '密码需同时包含字母与数字。');
      }

      const key = name.toLowerCase();
      if (findUserByKey.get(key)) {
        throw new DatabaseError(409, '该用户名已被注册，请换一个。');
      }

      const salt = crypto.randomBytes(16).toString('hex');
      const hash = hashPassword(pass, salt);
      const createdAt = new Date().toISOString();
      try {
        insertUser.run(name, key, mail, hash, salt, createdAt);
      } catch (error) {
        if (String(error && error.message).includes('UNIQUE')) {
          throw new DatabaseError(409, '该用户名已被注册，请换一个。');
        }
        throw error;
      }
      const row = findUserByKey.get(key);
      return publicUser(row);
    },

    login({ username, password } = {}) {
      const name = normalizeUsername(username);
      const pass = String(password || '');
      if (!name || !pass) throw new DatabaseError(400, '请输入用户名和密码。');
      const row = findUserByKey.get(name.toLowerCase());
      if (!row || !verifyPassword(pass, row.password_salt, row.password_hash)) {
        throw new DatabaseError(401, '用户名或密码不正确。');
      }
      return publicUser(row);
    },

    createSession(username) {
      const row = findUserByKey.get(String(username || '').toLowerCase());
      if (!row) throw new DatabaseError(400, '用户不存在。');
      const token = crypto.randomBytes(32).toString('hex');
      const now = Date.now();
      const createdAt = new Date(now).toISOString();
      const expiresAt = new Date(now + sessionMs).toISOString();
      deleteExpiredStmt.run(new Date(now).toISOString());
      insertSession.run(hashToken(token), row.id, createdAt, expiresAt);
      return { token, expiresAt };
    },

    getUserBySessionToken(token) {
      if (!token) return null;
      const row = findSession.get(hashToken(token), new Date().toISOString());
      return publicUser(row);
    },

    deleteSession(token) {
      if (!token) return;
      deleteSessionStmt.run(hashToken(token));
    },

    countUsers() {
      return Number(countUsersStmt.get().total);
    },
  };
}
