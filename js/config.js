'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

/** 极简 .env 读取：不覆盖已存在的环境变量，支持 # 注释与引号 */
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (_) {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    const key = m[1];
    let val = m[2];
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    } else {
      const hash = val.indexOf(' #');
      if (hash >= 0) val = val.slice(0, hash).trim();
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

function bool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

loadDotEnv(path.join(ROOT, '.env'));

const port = Number(process.env.PORT) || 3000;
const baseUrl = (process.env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, '');

// 管理员手机号：用这些手机号注册的账号自动通过审批并拥有管理员权限
const adminPhones = [
  ...new Set(
    (process.env.ADMIN_PHONES || '')
      .split(',')
      .map((s) => s.replace(/[\s-]/g, '').replace(/^\+?86(?=1\d{10}$)/, ''))
      .filter((s) => /^1[3-9]\d{9}$/.test(s))
  ),
];

const dataDir = path.resolve(ROOT, process.env.DATA_DIR || 'data');
const maxFileSizeMB = Math.max(1, Math.floor(Number(process.env.MAX_FILE_SIZE_MB) || 200));

const config = {
  root: ROOT,
  port,
  host: process.env.HOST || '0.0.0.0',
  baseUrl,
  siteName: (process.env.SITE_NAME || '文件云盘').trim() || '文件云盘',

  dataDir,
  uploadDir: path.join(dataDir, 'uploads'),
  dbFile: path.join(dataDir, 'app.db'),

  maxFileSizeMB,
  maxFileSize: maxFileSizeMB * 1024 * 1024,
  sessionDays: Math.max(1, Number(process.env.SESSION_DAYS) || 30),
  cookieSecure: bool(process.env.COOKIE_SECURE, baseUrl.startsWith('https://')),
  trustProxy: bool(process.env.TRUST_PROXY, baseUrl.startsWith('https://')),

  adminPhones,
  adminInviteCode: (process.env.ADMIN_INVITE_CODE || '').trim(),
  adminInviteTtlHours: Math.max(1, Math.floor(Number(process.env.ADMIN_INVITE_TTL_HOURS) || 24)),
};

module.exports = config;
