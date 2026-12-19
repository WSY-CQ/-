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

// ---------- 微信登录：扫码（网站应用）与快捷登录（公众号网页授权）可同时配置 ----------
const wechatAppId = (process.env.WECHAT_APPID || '').trim();
const wechatSecret = (process.env.WECHAT_SECRET || '').trim();
const wechatMode = (process.env.WECHAT_MODE || 'qr').trim().toLowerCase() === 'mp' ? 'mp' : 'qr';

let qrAppId = wechatMode === 'qr' ? wechatAppId : '';
let qrSecret = wechatMode === 'qr' ? wechatSecret : '';
let mpAppId = wechatMode === 'mp' ? wechatAppId : '';
let mpSecret = wechatMode === 'mp' ? wechatSecret : '';

// 单独指定公众号 / 网站应用的凭据（覆盖上面的默认分配）
const envMpAppId = (process.env.WECHAT_MP_APPID || '').trim();
const envMpSecret = (process.env.WECHAT_MP_SECRET || '').trim();
if (envMpAppId && envMpSecret) {
  mpAppId = envMpAppId;
  mpSecret = envMpSecret;
}
const envQrAppId = (process.env.WECHAT_QR_APPID || '').trim();
const envQrSecret = (process.env.WECHAT_QR_SECRET || '').trim();
if (envQrAppId && envQrSecret) {
  qrAppId = envQrAppId;
  qrSecret = envQrSecret;
}

const qrEnabled = Boolean(qrAppId && qrSecret);
const mpEnabled = Boolean(mpAppId && mpSecret);
const wechatEnabled = qrEnabled || mpEnabled;
const devLogin = bool(process.env.DEV_LOGIN, !wechatEnabled);

let adminOpenids = (process.env.ADMIN_OPENIDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
// 开发调试模式下未配置 ADMIN_OPENIDS 时，默认账号 admin 作为管理员
const devDefaultAdmin = devLogin && adminOpenids.length === 0;
if (devDefaultAdmin) adminOpenids = ['dev:admin'];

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

  wechatEnabled,
  qrEnabled,
  mpEnabled,
  wechatAppId,
  wechatSecret,
  wechatMode,
  wechatQr: { appId: qrAppId, secret: qrSecret },
  wechatMp: { appId: mpAppId, secret: mpSecret },
  wechatRedirectUri:
    (process.env.WECHAT_REDIRECT_URI || '').trim() || `${baseUrl}/auth/wechat/callback`,
  wechatOpenBase: (process.env.WECHAT_OPEN_BASE || 'https://open.weixin.qq.com').replace(/\/+$/, ''),
  wechatApiBase: (process.env.WECHAT_API_BASE || 'https://api.weixin.qq.com').replace(/\/+$/, ''),

  devLogin,
  devDefaultAdmin,
  adminOpenids,
};

module.exports = config;
