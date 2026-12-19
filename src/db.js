'use strict';

const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');
const { nowIso, escapeLike } = require('./util');

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(config.uploadDir, { recursive: true });

const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  openid        TEXT    NOT NULL UNIQUE,
  unionid       TEXT    NOT NULL DEFAULT '',
  nickname      TEXT    NOT NULL DEFAULT '',
  avatar        TEXT    NOT NULL DEFAULT '',
  status        TEXT    NOT NULL DEFAULT 'pending', -- pending | approved | rejected | disabled
  is_admin      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL,
  last_login_at TEXT,
  reviewed_at   TEXT,
  reviewed_by   INTEGER
);

CREATE TABLE IF NOT EXISTS files (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  original_name TEXT    NOT NULL,
  stored_name   TEXT    NOT NULL,
  mime          TEXT    NOT NULL DEFAULT 'application/octet-stream',
  size          INTEGER NOT NULL DEFAULT 0,
  sha256        TEXT    NOT NULL DEFAULT '',
  created_at    TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_user ON files(user_id, id DESC);

CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT    PRIMARY KEY, -- sha256(session token)
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL,
  expires_at  TEXT    NOT NULL,
  ip          TEXT    NOT NULL DEFAULT '',
  user_agent  TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`);

const stmt = {
  userByOpenid: db.prepare('SELECT * FROM users WHERE openid = ?'),
  userById: db.prepare('SELECT * FROM users WHERE id = ?'),
  insertUser: db.prepare(
    `INSERT INTO users (openid, unionid, nickname, avatar, status, is_admin, created_at, last_login_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ),
  updateProfile: db.prepare(
    `UPDATE users SET unionid = ?, nickname = ?, avatar = ?, last_login_at = ? WHERE id = ?`
  ),
  setAdminApproved: db.prepare(
    `UPDATE users SET is_admin = 1, status = 'approved', reviewed_at = ?, reviewed_by = NULL WHERE id = ?`
  ),
  setUserStatus: db.prepare(
    `UPDATE users SET status = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?`
  ),
  deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),

  insertSession: db.prepare(
    'INSERT INTO sessions (id, user_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)'
  ),
  sessionUser: db.prepare(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.expires_at > ?`
  ),
  deleteSession: db.prepare('DELETE FROM sessions WHERE id = ?'),
  purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),

  insertFile: db.prepare(
    `INSERT INTO files (user_id, original_name, stored_name, mime, size, sha256, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ),
  fileById: db.prepare('SELECT * FROM files WHERE id = ?'),
  fileByIdForUser: db.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?'),
  filesByUser: db.prepare(
    `SELECT id, original_name, mime, size, sha256, created_at
     FROM files WHERE user_id = ? ORDER BY id DESC`
  ),
  deleteFileForUser: db.prepare('DELETE FROM files WHERE id = ? AND user_id = ?'),

  countByStatus: db.prepare('SELECT COUNT(*) AS c FROM users WHERE status = ?'),
  totals: db.prepare(
    `SELECT (SELECT COUNT(*) FROM users) AS users,
            (SELECT COUNT(*) FROM files) AS files,
            (SELECT COALESCE(SUM(size), 0) FROM files) AS bytes`
  ),
};

/* ------------------------------- 用户 ------------------------------- */

/**
 * 登录（或注册）用户。环境变量 ADMIN_OPENIDS 中的 openid 自动成为管理员并直接通过审批；
 * 其余新用户为 pending，等待管理员审批。
 */
function loginOrRegister(profile) {
  const now = nowIso();
  const envAdmin = config.adminOpenids.includes(profile.openid);
  let user = stmt.userByOpenid.get(profile.openid);
  if (!user) {
    stmt.insertUser.run(
      profile.openid,
      profile.unionid || '',
      profile.nickname || '微信用户',
      profile.avatar || '',
      envAdmin ? 'approved' : 'pending',
      envAdmin ? 1 : 0,
      now,
      now
    );
    user = stmt.userByOpenid.get(profile.openid);
  } else {
    stmt.updateProfile.run(
      profile.unionid || user.unionid || '',
      profile.nickname || user.nickname || '微信用户',
      profile.avatar || user.avatar || '',
      now,
      user.id
    );
    if (envAdmin && (user.is_admin !== 1 || user.status !== 'approved')) {
      stmt.setAdminApproved.run(now, user.id);
    }
    user = stmt.userById.get(user.id);
  }
  return user;
}

function getUserById(id) {
  return stmt.userById.get(id);
}

function getUserByOpenid(openid) {
  return stmt.userByOpenid.get(openid);
}

function setUserStatus(id, status, reviewerId) {
  stmt.setUserStatus.run(status, nowIso(), reviewerId, id);
}

/** 命令行工具使用：直接把某个用户提升为管理员并审批通过 */
function setUserAdmin(id) {
  db.prepare("UPDATE users SET is_admin = 1, status = 'approved' WHERE id = ?").run(id);
}

function countUsersByStatus(status) {
  const row = stmt.countByStatus.get(status);
  return row ? Number(row.c) : 0;
}

function overview() {
  const totals = stmt.totals.get();
  return {
    pending: countUsersByStatus('pending'),
    approved: countUsersByStatus('approved'),
    rejected: countUsersByStatus('rejected'),
    disabled: countUsersByStatus('disabled'),
    totalUsers: Number(totals.users),
    totalFiles: Number(totals.files),
    totalBytes: Number(totals.bytes),
  };
}

/** 管理员用户列表：带状态/关键字筛选，附带每人文件数量与占用（不暴露文件内容） */
function adminListUsers(status, q) {
  const where = [];
  const params = [];
  if (['pending', 'approved', 'rejected', 'disabled'].includes(status)) {
    where.push('u.status = ?');
    params.push(status);
  }
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push("(u.nickname LIKE ? ESCAPE '\\' OR u.openid LIKE ? ESCAPE '\\')");
    params.push(like, like);
  }
  const sql = `
    SELECT u.id, u.openid, u.unionid, u.nickname, u.avatar, u.status, u.is_admin,
           u.created_at, u.last_login_at, u.reviewed_at,
           (SELECT COUNT(*) FROM files f WHERE f.user_id = u.id) AS file_count,
           (SELECT COALESCE(SUM(f.size), 0) FROM files f WHERE f.user_id = u.id) AS file_bytes
    FROM users u
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY CASE u.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'disabled' THEN 2 ELSE 3 END,
             u.last_login_at DESC, u.id DESC
    LIMIT 500`;
  return db.prepare(sql).all(...params);
}

/* ------------------------------- 会话 ------------------------------- */

function createSession(sessionHash, userId, expiresAt, ip, userAgent) {
  stmt.insertSession.run(sessionHash, userId, nowIso(), expiresAt, ip || '', (userAgent || '').slice(0, 255));
}

function getSessionUser(sessionHash) {
  return stmt.sessionUser.get(sessionHash, nowIso());
}

function deleteSession(sessionHash) {
  stmt.deleteSession.run(sessionHash);
}

function purgeExpiredSessions() {
  stmt.purgeSessions.run(nowIso());
}

/* ------------------------------- 文件 ------------------------------- */

function insertFile(userId, originalName, storedName, mime, size, sha256, createdAt) {
  const info = stmt.insertFile.run(userId, originalName, storedName, mime, size, sha256, createdAt);
  return stmt.fileById.get(Number(info.lastInsertRowid));
}

function listFiles(userId) {
  return stmt.filesByUser.all(userId);
}

function getFileForUser(id, userId) {
  return stmt.fileByIdForUser.get(id, userId);
}

function deleteFileForUser(id, userId) {
  return stmt.deleteFileForUser.run(id, userId).changes > 0;
}

module.exports = {
  db,
  loginOrRegister,
  getUserById,
  getUserByOpenid,
  setUserStatus,
  setUserAdmin,
  countUsersByStatus,
  overview,
  adminListUsers,
  createSession,
  getSessionUser,
  deleteSession,
  purgeExpiredSessions,
  insertFile,
  listFiles,
  getFileForUser,
  deleteFileForUser,
  deleteUserSessions: (userId) => stmt.deleteUserSessions.run(userId),
};
