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

/**
 * 旧库迁移：早期版本 users 表以微信 openid 为账号（没有 password_hash 列）。
 * 这里把 users 重建为「手机号 + 密码哈希」结构，保留已有手机号用户的资料、状态与
 * 其关联的文件夹 / 文件（外键暂时关闭，避免 DROP TABLE 触发级联删除）。
 * 迁移过来的老账号 password_hash 为空，首次用该手机号「注册」时自动补充密码（保留原状态与管理员标记）。
 */
function migrateLegacyUsers() {
  const exists = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get();
  if (!exists) return;
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (cols.includes('password_hash')) return;

  const hasPhone = cols.includes('phone');
  const hasRealName = cols.includes('real_name');
  if (!hasPhone || !hasRealName) {
    // 极早期没有手机号的表结构：没有任何可迁移的账号数据
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec('DROP TABLE users;');
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
    return;
  }

  const lastLogin = cols.includes('last_login_at') ? 'last_login_at' : 'NULL';
  const reviewedAt = cols.includes('reviewed_at') ? 'reviewed_at' : 'NULL';
  const reviewedBy = cols.includes('reviewed_by') ? 'reviewed_by' : 'NULL';

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE TABLE users_migrating (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        phone         TEXT    NOT NULL,
        password_hash TEXT    NOT NULL,
        real_name     TEXT    NOT NULL,
        status        TEXT    NOT NULL DEFAULT 'pending',
        is_admin      INTEGER NOT NULL DEFAULT 0,
        created_at    TEXT    NOT NULL,
        last_login_at TEXT,
        reviewed_at   TEXT,
        reviewed_by   INTEGER
      )`);
    db.exec(`
      INSERT INTO users_migrating
        (id, phone, password_hash, real_name, status, is_admin, created_at, last_login_at, reviewed_at, reviewed_by)
      SELECT id, phone, '', real_name, status, is_admin, created_at, ${lastLogin}, ${reviewedAt}, ${reviewedBy}
      FROM users
      WHERE phone IS NOT NULL AND phone <> ''`);
    db.exec('DROP TABLE users;');
    db.exec('ALTER TABLE users_migrating RENAME TO users;');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}
migrateLegacyUsers();

// 建表脚本统一放在 SQL/schema.sql，启动时自动执行（幂等）
db.exec(fs.readFileSync(path.join(config.root, 'SQL', 'schema.sql'), 'utf8'));

// 兼容旧库：早期的 files 表没有 folder_id 列，启动时自动补充（NULL = 根目录）
const fileColumns = db.prepare('PRAGMA table_info(files)').all();
if (!fileColumns.some((c) => c.name === 'folder_id')) {
  db.exec('ALTER TABLE files ADD COLUMN folder_id INTEGER REFERENCES folders(id) ON DELETE CASCADE;');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_files_folder ON files(user_id, folder_id);');

const stmt = {
  userByPhone: db.prepare('SELECT * FROM users WHERE phone = ?'),
  userById: db.prepare('SELECT * FROM users WHERE id = ?'),
  insertUser: db.prepare(
    `INSERT INTO users (phone, password_hash, real_name, status, is_admin, created_at, last_login_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ),
  updateLoginSuccess: db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?'),
  setCredentials: db.prepare(
    'UPDATE users SET password_hash = ?, real_name = ?, last_login_at = ? WHERE id = ?'
  ),
  setUserStatus: db.prepare(
    `UPDATE users SET status = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?`
  ),
  setUserAdminStmt: db.prepare(
    `UPDATE users SET is_admin = 1, status = 'approved', reviewed_at = ?, reviewed_by = NULL WHERE id = ?`
  ),
  deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),

  /* ---------- 管理员一次性邀请码 ---------- */
  inviteByHash: db.prepare('SELECT * FROM admin_invites WHERE code_hash = ?'),
  insertInvite: db.prepare(
    'INSERT INTO admin_invites (code_hash, phone, created_at, expires_at) VALUES (?, ?, ?, ?)'
  ),
  consumeInvite: db.prepare(
    `UPDATE admin_invites SET used_at = ?
     WHERE code_hash = ? AND used_at IS NULL AND expires_at > ? AND (phone = '' OR phone = ?)`
  ),
  markInviteUsedBy: db.prepare('UPDATE admin_invites SET used_by = ? WHERE code_hash = ?'),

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

  countByStatus: db.prepare('SELECT COUNT(*) AS c FROM users WHERE status = ?'),
  totals: db.prepare(
    `SELECT (SELECT COUNT(*) FROM users) AS users,
            (SELECT COUNT(*) FROM files) AS files,
            (SELECT COALESCE(SUM(size), 0) FROM files) AS bytes`
  ),
};

/* ------------------------------- 用户 ------------------------------- */

function getUserById(id) {
  return stmt.userById.get(id);
}

function getUserByPhone(phone) {
  return stmt.userByPhone.get(phone);
}

/** 注册新用户；手机号已存在时返回 null（由调用方提示 409） */
function createUser({ phone, passwordHash, realName, status, isAdmin, createdAt }) {
  const now = createdAt || nowIso();
  try {
    const info = stmt.insertUser.run(
      phone,
      passwordHash,
      realName,
      status || 'pending',
      isAdmin ? 1 : 0,
      now,
      now
    );
    return stmt.userById.get(Number(info.lastInsertRowid));
  } catch (err) {
    if (/UNIQUE constraint failed/i.test(String(err && err.message))) return null;
    throw err;
  }
}

/** 在 IMMEDIATE 事务中执行 fn，自动提交或回滚 */
function runInTransaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** 生成管理员一次性邀请码记录（codeHash 为明文邀请码的 SHA-256） */
function createAdminInvite(codeHash, phone, expiresAt) {
  const now = nowIso();
  stmt.insertInvite.run(codeHash, phone || '', now, expiresAt);
  return stmt.inviteByHash.get(codeHash);
}

function hasAdminInvite(codeHash) {
  return Boolean(stmt.inviteByHash.get(codeHash));
}

/**
 * 使用一次性管理员邀请码注册：校验并消费邀请码与创建管理员账号在同一事务中完成。
 * 邀请码无效、过期、已使用或手机号不匹配时返回 null。
 */
function createUserWithAdminInvite({ phone, passwordHash, realName, codeHash, createdAt }) {
  const now = createdAt || nowIso();
  return runInTransaction(() => {
    const consumed = stmt.consumeInvite.run(now, codeHash, now, phone);
    if (consumed.changes === 0) return null;
    const info = stmt.insertUser.run(phone, passwordHash, realName, 'approved', 1, now, now);
    const userId = Number(info.lastInsertRowid);
    stmt.markInviteUsedBy.run(userId, codeHash);
    return stmt.userById.get(userId);
  });
}

/** 旧版微信账号首次用手机号注册时补充密码与姓名（保留原状态、管理员标记与数据） */
function upgradeLegacyUser(id, passwordHash, realName, at) {
  stmt.setCredentials.run(passwordHash, realName, at || nowIso(), id);
  return stmt.userById.get(id);
}

/** 登录成功后更新最近登录时间 */
function touchLogin(id, at) {
  stmt.updateLoginSuccess.run(at || nowIso(), id);
  return stmt.userById.get(id);
}

function setUserStatus(id, status, reviewerId) {
  stmt.setUserStatus.run(status, nowIso(), reviewerId, id);
}

/** 命令行工具使用：直接把某个用户提升为管理员并审批通过 */
function setUserAdmin(id) {
  stmt.setUserAdminStmt.run(nowIso(), id);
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

/** 管理员用户列表：带状态/关键字筛选，附带每人文件数量与占用（不暴露密码与文件内容） */
function adminListUsers(status, q) {
  const where = [];
  const params = [];
  if (['pending', 'approved', 'rejected', 'disabled'].includes(status)) {
    where.push('u.status = ?');
    params.push(status);
  }
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push("(u.real_name LIKE ? ESCAPE '\\' OR u.phone LIKE ? ESCAPE '\\')");
    params.push(like, like);
  }
  const sql = `
    SELECT u.id, u.phone, u.real_name, u.status, u.is_admin,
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
  return runInTransaction(() => {
    const rows = stmt.filesInFolder.all(userId, folderId);
    stmt.deleteFilesInFolder.run(userId, folderId);
    const info = stmt.deleteFolderForUser.run(folderId, userId);
    return { deleted: info.changes > 0, files: rows };
  });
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

function listFiles(userId, limit, offset) {
  if (limit == null) return stmt.filesByUser.all(userId);
  return db
    .prepare(
      `SELECT f.id, f.original_name, f.mime, f.size, f.sha256, f.created_at, f.folder_id, d.name AS folder_name
       FROM files f LEFT JOIN folders d ON d.id = f.folder_id AND d.user_id = f.user_id
       WHERE f.user_id = ? ORDER BY f.id DESC LIMIT ? OFFSET ?`
    )
    .all(userId, limit, offset || 0);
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
  getUserById,
  getUserByPhone,
  createUser,
  createAdminInvite,
  hasAdminInvite,
  createUserWithAdminInvite,
  upgradeLegacyUser,
  touchLogin,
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
