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
  parsePositiveId,
  contentDisposition,
  escapeLike,
};
