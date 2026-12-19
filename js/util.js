'use strict';

const crypto = require('node:crypto');

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    if (code) this.code = code;
  }
}

/** 包装异步路由，统一把异常交给 Express 错误处理 */
function wrap(fn) {
  return function wrapped(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

const nowIso = () => new Date().toISOString();

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

/** 清理文件名：去掉控制字符与路径分隔符，限制长度，保留中文 */
function sanitizeFileName(input) {
  let name = String(input == null ? '' : input)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  name = name.replace(/^\.+/, '');
  if (Buffer.byteLength(name, 'utf8') > 180) {
    const ext = (name.match(/\.[A-Za-z0-9]{1,12}$/) || [''])[0];
    let base = name.slice(0, name.length - ext.length);
    while (Buffer.byteLength(base + ext, 'utf8') > 180 && base.length > 0) base = base.slice(0, -1);
    name = base + ext;
  }
  return name || '未命名文件';
}

/** 校验并规范化文件夹名称：去控制字符、合并空白；拒绝空名、纯点号与路径/系统特殊字符 */
function normalizeFolderName(input) {
  const name = String(input == null ? '' : input)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name) return { error: '文件夹名称不能为空' };
  if (name === '.' || name === '..') return { error: '文件夹名称无效' };
  if (/[\\/:*?"<>|]/.test(name)) return { error: '文件夹名称不能包含 \\ / : * ? " < > | 等字符' };
  if (Array.from(name).length > 40) return { error: '文件夹名称不能超过 40 个字符' };
  return { name };
}

/** 校验并规范化用户姓名：中英文、空格与「·」，1-30 个字符 */
function normalizeRealName(input) {
  const raw = String(input == null ? '' : input)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[•・]/g, '·')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return { error: '请输入姓名' };
  if (!/^[\u4e00-\u9fa5A-Za-z· .\-]+$/.test(raw)) {
    return { error: '姓名只能包含中英文、空格和「·」' };
  }
  if (Array.from(raw).length > 30) return { error: '姓名不能超过 30 个字符' };
  return { name: raw };
}

/** 校验中国大陆 11 位手机号；允许输入 +86 / 空格 / 短横线 */
function normalizePhone(input) {
  let phone = String(input == null ? '' : input).replace(/[\s-]/g, '');
  if (phone.startsWith('+86')) phone = phone.slice(3);
  else if (/^86\d{11}$/.test(phone)) phone = phone.slice(2);
  if (!/^1[3-9]\d{9}$/.test(phone)) return { error: '请输入正确的 11 位手机号' };
  return { phone };
}

/** 校验密码：6–64 位，不允许空白与控制字符 */
function normalizePassword(input) {
  const pwd = String(input == null ? '' : input);
  if (pwd.length < 6) return { error: '密码长度不能少于 6 位' };
  if (pwd.length > 64) return { error: '密码长度不能超过 64 位' };
  if (/\s/.test(pwd)) return { error: '密码不能包含空格' };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(pwd)) return { error: '密码包含非法字符' };
  return { password: pwd };
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

/** 生成密码哈希：scrypt$N$r$p$saltHex$hashHex（随机 16 字节盐） */
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

/** 校验密码与数据库中的哈希是否匹配（常量时间比较） */
function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4], 'hex');
  const expected = Buffer.from(parts[5], 'hex');
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  if (!salt.length || expected.length !== SCRYPT_KEYLEN) return false;
  let actual;
  try {
    actual = crypto.scryptSync(String(password), salt, expected.length, { N, r, p });
  } catch (_) {
    return false;
  }
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/** 解析正整数 ID，非法时抛出 400 */
function parsePositiveId(raw, label) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `${label || '资源'} ID 无效`);
  return id;
}

function sanitizeMime(input) {
  const mime = String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9!#$&^_.+\-/]/g, '')
    .slice(0, 100);
  return mime || 'application/octet-stream';
}

/** 生成兼容各浏览器的 Content-Disposition（ASCII 回退 + RFC 5987 UTF-8 文件名） */
function contentDisposition(name) {
  const fallback =
    String(name)
      .replace(/[^\x20-\x7e]/g, '_')
      .replace(/["\\;]/g, '_')
      .trim() || 'download';
  const encoded = encodeURIComponent(String(name)).replace(
    /['()*!]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/** 转义 LIKE 通配符（配合 ESCAPE '\' 使用） */
function escapeLike(input) {
  return String(input).replace(/[\\%_]/g, (c) => '\\' + c);
}

module.exports = {
  HttpError,
  wrap,
  nowIso,
  sha256Hex,
  sanitizeFileName,
  sanitizeMime,
  normalizeFolderName,
  normalizeRealName,
  normalizePhone,
  normalizePassword,
  hashPassword,
  verifyPassword,
  parsePositiveId,
  contentDisposition,
  escapeLike,
};
