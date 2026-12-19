-- ============================================================
-- 文件云盘（jobweb）数据库建表脚本 —— SQLite 3
-- 由 js/db.js 在服务启动时自动执行（均为 IF NOT EXISTS，可重复执行）。
-- 运行时数据库文件：data/app.db（首次启动自动创建，已 .gitignore，不提交到仓库）
-- 表：users 用户 / folders 个人文件夹 / files 文件元数据 / sessions 登录会话
-- ============================================================

-- 用户表：登录账号为 11 位手机号，password_hash 保存 scrypt 哈希（不保存明文密码）
-- status 取值 pending | approved | rejected | disabled
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  phone         TEXT    NOT NULL, -- 登录账号（11 位大陆手机号，全站唯一）
  password_hash TEXT    NOT NULL, -- scrypt$N$r$p$salt$hash
  real_name     TEXT    NOT NULL, -- 注册时填写的姓名
  status        TEXT    NOT NULL DEFAULT 'pending', -- pending | approved | rejected | disabled
  is_admin      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL,
  last_login_at TEXT,
  reviewed_at   TEXT,
  reviewed_by   INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone ON users(phone);

-- 文件夹表：每个用户自己的文件夹（单层），同一用户下名称唯一（忽略大小写）
CREATE TABLE IF NOT EXISTS folders (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  created_at TEXT    NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_folders_user_name ON folders(user_id, name COLLATE NOCASE);

-- 文件表：folder_id 为 NULL 表示放在「根目录」（未归类）
-- original_name 为展示/下载名，stored_name 为磁盘文件名（data/uploads/<user_id>/ 下）
CREATE TABLE IF NOT EXISTS files (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  folder_id     INTEGER REFERENCES folders(id) ON DELETE CASCADE,
  original_name TEXT    NOT NULL,
  stored_name   TEXT    NOT NULL,
  mime          TEXT    NOT NULL DEFAULT 'application/octet-stream',
  size          INTEGER NOT NULL DEFAULT 0,
  sha256        TEXT    NOT NULL DEFAULT '',
  created_at    TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_user ON files(user_id, id DESC);

-- 会话表：id 为会话 Token 的 SHA-256 摘要，不保存明文 Token
CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT    PRIMARY KEY, -- sha256(session token)
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL,
  expires_at  TEXT    NOT NULL,
  ip          TEXT    NOT NULL DEFAULT '',
  user_agent  TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- 管理员一次性邀请码表：只保存邀请码的 SHA-256 摘要，明文仅在生成时输出一次
-- phone 非空表示仅允许该手机号使用；used_at 非空表示已消费
CREATE TABLE IF NOT EXISTS admin_invites (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code_hash   TEXT    NOT NULL UNIQUE,
  phone       TEXT    NOT NULL DEFAULT '',
  created_at  TEXT    NOT NULL,
  expires_at  TEXT    NOT NULL,
  used_at     TEXT,
  used_by     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_admin_invites_phone ON admin_invites(phone);
