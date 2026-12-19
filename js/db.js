'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');
const { nowIso, escapeLike } = require('./util');

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(config.uploadDir, { recursive: true });

const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

// 兼容旧库：早期 users 表没有姓名 / 手机号 / 注册时间列，先补列，再执行建表脚本里的唯一索引
if (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'").get()) {
  const userColumns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!userColumns.includes('real_name')) {
    db.exec("ALTER TABLE users ADD COLUMN real_name TEXT NOT NULL DEFAULT '';");
  }
  if (!userColumns.includes('phone')) {
    db.exec("ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT '';");
  }
  if (!userColumns.includes('registered_at')) {
    db.exec('ALTER TABLE users ADD COLUMN registered_at TEXT;');
  }
}

// 建表脚本统一放在 SQL/schema.sql，启动时自动执行（幂等）
db.exec(fs.readFileSync(path.join(config.root, 'SQL', 'schema.sql'), 'utf8'));

// 兼容旧库：早期的 files 表没有 folder_id 列，启动时自动补充（NULL = 根目录）
const fileColumns = db.prepare('PRAGMA table_info(files)').all();
if (!fileColumns.some((c) => c.name === 'folder_id')) {
  db.exec('ALTER TABLE files ADD COLUMN folder_id INTEGER REFERENCES folders(id) ON DELETE CASCADE;');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_files_folder ON files(user_id, folder_id);');

const stmt = {
  userByOpenid: db.prepare('SELECT * FROM users WHERE openid = ?'),
  userById: db.prepare('SELECT * FROM users WHERE id = ?'),
  userByPhone: db.prepare("SELECT * FROM users WHERE phone = ? AND phone <> ''"),
  completeRegistration: db.prepare(
    'UPDATE users SET real_name = ?, phone = ?, registered_at = ? WHERE id = ?'
  ),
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

  /* ---------- 文件夹 ---------- */
  insertFolder: db.prepare('INSERT INTO folders (user_id, name, created_at) VALUES (?, ?, ?)'),
  folderByIdForUser: db.prepare('SELECT * FROM folders WHERE id = ? AND user_id = ?'),
  foldersByUser: db.prepare(
    `SELECT d.id, d.name, d.created_at,
            (SELECT COUNT(*) FROM files f WHERE f.folder_id = d.id AND f.user_id = d.user_id) AS file_count,
            (SELECT COALESCE(SUM(f.size), 0) FROM files f WHERE f.folder_id = d.id AND f.user_id = d.user_id) AS file_bytes
     FROM folders d WHERE d.user_id = ? ORDER BY d.id ASC`
  ),
  countFoldersByUser: db.prepare('SELECT COUNT(*) AS c FROM folders WHERE user_id = ?'),
  deleteFolderForUser: db.prepare('DELETE FROM folders WHERE id = ? AND user_id = ?'),
  filesInFolder: db.prepare('SELECT id, stored_name FROM files WHERE user_id = ? AND folder_id = ?'),
  deleteFilesInFolder: db.prepare('DELETE FROM files WHERE user_id = ? AND folder_id = ?'),

  /* ---------- 文件 ---------- */
  insertFile: db.prepare(
    `INSERT INTO files (user_id, folder_id, original_name, stored_name, mime, size, sha256, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ),
  fileById: db.prepare('SELECT * FROM files WHERE id = ?'),
  fileByIdForUser: db.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?'),
  fileDetailForUser: db.prepare(
    `SELECT f.*, d.name AS folder_name
     FROM files f LEFT JOIN folders d ON d.id = f.folder_id AND d.user_id = f.user_id
     WHERE f.id = ? AND f.user_id = ?`
  ),
  filesByUser: db.prepare(
    `SELECT f.id, f.original_name, f.mime, f.size, f.sha256, f.created_at, f.folder_id, d.name AS folder_name
     FROM files f LEFT JOIN folders d ON d.id = f.folder_id AND d.user_id = f.user_id
     WHERE f.user_id = ? ORDER BY f.id DESC`
  ),
  moveFileForUser: db.prepare('UPDATE files SET folder_id = ? WHERE id = ? AND user_id = ?'),
  deleteFileForUser: db.prepare('DELETE FROM files WHERE id = ? AND user_id = ?'),

  countByStatus: db.prepare(
    `SELECT COUNT(*) AS c FROM users
     WHERE status = ? AND real_name <> '' AND phone <> ''`
  ),
  totals: db.prepare(
    `SELECT (SELECT COUNT(*) FROM users WHERE real_name <> '' AND phone <> '') AS users,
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

function getUserByPhone(phone) {
  return stmt.userByPhone.get(phone);
}

/** 提交注册信息（姓名 + 手机号）；手机号已被其他账号绑定时返回 null */
function completeRegistration(id, realName, phone, registeredAt) {
  try {
    stmt.completeRegistration.run(realName, phone, registeredAt, id);
    return stmt.userById.get(id);
  } catch (err) {
    if (/UNIQUE constraint failed/i.test(String(err && err.message))) return null;
    throw err;
  }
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
  const where = ["u.real_name <> ''", "u.phone <> ''"];
  const params = [];
  if (['pending', 'approved', 'rejected', 'disabled'].includes(status)) {
    where.push('u.status = ?');
    params.push(status);
  }
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push(
      "(u.nickname LIKE ? ESCAPE '\\' OR u.openid LIKE ? ESCAPE '\\' " +
        "OR u.real_name LIKE ? ESCAPE '\\' OR u.phone LIKE ? ESCAPE '\\')"
    );
    params.push(like, like, like, like);
  }
  const sql = `
    SELECT u.id, u.openid, u.unionid, u.nickname, u.avatar, u.status, u.is_admin,
           u.real_name, u.phone, u.created_at, u.registered_at, u.last_login_at, u.reviewed_at,
           (SELECT COUNT(*) FROM files f WHERE f.user_id = u.id) AS file_count,
           (SELECT COALESCE(SUM(f.size), 0) FROM files f WHERE f.user_id = u.id) AS file_bytes
    FROM users u
    WHERE ${where.join(' AND ')}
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

/* ------------------------------- 文件夹 ------------------------------- */

function listFolders(userId) {
  return stmt.foldersByUser.all(userId);
}

function getFolderForUser(id, userId) {
  return stmt.folderByIdForUser.get(id, userId);
}

function countFolders(userId) {
  const row = stmt.countFoldersByUser.get(userId);
  return row ? Number(row.c) : 0;
}

/** 新建文件夹；同名（忽略大小写）时返回 null，由调用方提示 409 */
function insertFolder(userId, name, createdAt) {
  try {
    const info = stmt.insertFolder.run(userId, name, createdAt);
    return stmt.folderByIdForUser.get(Number(info.lastInsertRowid), userId);
  } catch (err) {
    if (/UNIQUE constraint failed/i.test(String(err && err.message))) return null;
    throw err;
  }
}

/**
 * 删除文件夹及其中的全部文件记录（事务内完成），返回被删文件的 stored_name 列表，
 * 供调用方清理磁盘上的物理文件。
 */
function deleteFolderWithFiles(userId, folderId) {
  const rows = stmt.filesInFolder.all(userId, folderId);
  db.exec('BEGIN IMMEDIATE');
  try {
    stmt.deleteFilesInFolder.run(userId, folderId);
    const info = stmt.deleteFolderForUser.run(folderId, userId);
    db.exec('COMMIT');
    return { deleted: info.changes > 0, files: rows };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/* ------------------------------- 文件 ------------------------------- */

function insertFile(userId, folderId, originalName, storedName, mime, size, sha256, createdAt) {
  const info = stmt.insertFile.run(
    userId,
    folderId == null ? null : folderId,
    originalName,
    storedName,
    mime,
    size,
    sha256,
    createdAt
  );
  return stmt.fileDetailForUser.get(Number(info.lastInsertRowid), userId);
}

function listFiles(userId) {
  return stmt.filesByUser.all(userId);
}

function getFileForUser(id, userId) {
  return stmt.fileByIdForUser.get(id, userId);
}

/** 把文件移动到指定文件夹（folderId 为 null 表示移回根目录），返回更新后的文件 */
function moveFileForUser(id, userId, folderId) {
  const info = stmt.moveFileForUser.run(folderId == null ? null : folderId, id, userId);
  return info.changes > 0 ? stmt.fileDetailForUser.get(id, userId) : null;
}

function deleteFileForUser(id, userId) {
  return stmt.deleteFileForUser.run(id, userId).changes > 0;
}

module.exports = {
  db,
  loginOrRegister,
  getUserById,
  getUserByOpenid,
  getUserByPhone,
  completeRegistration,
  setUserStatus,
  setUserAdmin,
  countUsersByStatus,
  overview,
  adminListUsers,
  createSession,
  getSessionUser,
  deleteSession,
  purgeExpiredSessions,
  listFolders,
  getFolderForUser,
  countFolders,
  insertFolder,
  deleteFolderWithFiles,
  insertFile,
  listFiles,
  getFileForUser,
  moveFileForUser,
  deleteFileForUser,
  deleteUserSessions: (userId) => stmt.deleteUserSessions.run(userId),
};
