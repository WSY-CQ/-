'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const config = require('./config');
const db = require('./db');
const { requireApproved } = require('./auth');
const {
  HttpError,
  wrap,
  nowIso,
  sanitizeFileName,
  sanitizeMime,
  parsePositiveId,
  contentDisposition,
} = require('./util');

/**
 * 把请求体原始字节流写入 tmpPath，同时统计大小并计算 sha256。
 * 超过 maxSize 立即中止并抛出 413。
 */
function receiveToFile(req, tmpPath, maxSize) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(tmpPath);
    const hash = crypto.createHash('sha256');
    let size = 0;
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      if (err) {
        out.destroy();
        reject(err);
      } else {
        resolve(value);
      }
    };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxSize) {
        req.pause();
        finish(new HttpError(413, `文件超过大小限制（最大 ${config.maxFileSizeMB} MB）`));
        return;
      }
      hash.update(chunk);
      if (!out.write(chunk)) {
        req.pause();
        out.once('drain', () => {
          if (!settled) req.resume();
        });
      }
    });
    req.on('end', () => {
      if (settled) return;
      out.end(() => finish(null, { size, sha256: hash.digest('hex') }));
    });
    req.on('aborted', () => finish(new HttpError(400, '上传已中断')));
    req.on('close', () => {
      if (!req.complete) finish(new HttpError(400, '上传已中断'));
    });
    req.on('error', (err) => finish(err));
    out.on('error', (err) => finish(err));
  });
}

function toFileJson(row) {
  return {
    id: row.id,
    name: row.original_name,
    size: row.size,
    mime: row.mime,
    sha256: row.sha256,
    createdAt: row.created_at,
    folderId: row.folder_id == null ? null : Number(row.folder_id),
    folderName: row.folder_name || '',
    downloadUrl: `/api/files/${row.id}/download`,
  };
}

function parseId(raw) {
  return parsePositiveId(raw, '文件');
}

function parseFolderId(raw) {
  return parsePositiveId(raw, '文件夹');
}

const router = express.Router();

// 仅返回当前登录用户自己的文件
router.get(
  '/api/files',
  requireApproved,
  wrap(async (req, res) => {
    let limit = null;
    let offset = 0;
    if (req.query.limit !== undefined) {
      limit = parsePositiveId(req.query.limit, '分页大小');
      if (limit > 500) throw new HttpError(400, '分页大小不能超过 500');
      if (req.query.offset !== undefined) offset = Math.max(0, Number(req.query.offset) || 0);
    }
    const rows = db.listFiles(req.user.id, limit, offset);
    const totalBytes = rows.reduce((sum, r) => sum + Number(r.size), 0);
    res.json({ files: rows.map(toFileJson), count: rows.length, totalBytes });
  })
);

// 上传：请求体为文件原始字节，文件名放在 X-File-Name（encodeURIComponent 编码）中；
// 目标文件夹放在 X-Folder-Id 中（可选，缺省或不传 = 根目录）
router.post(
  '/api/files',
  requireApproved,
  wrap(async (req, res) => {
    const userId = req.user.id;
    const rawName = req.get('x-file-name');
    if (!rawName) throw new HttpError(400, '缺少文件名（X-File-Name）');
    let decodedName;
    try {
      decodedName = decodeURIComponent(rawName);
    } catch (_) {
      throw new HttpError(400, '文件名编码无效');
    }
    const originalName = sanitizeFileName(decodedName);

    // 目标文件夹：必须属于当前用户
    let folderId = null;
    const rawFolder = req.get('x-folder-id');
    if (rawFolder !== undefined && String(rawFolder).trim() !== '') {
      folderId = parseFolderId(rawFolder);
      if (!db.getFolderForUser(folderId, userId)) throw new HttpError(404, '目标文件夹不存在');
    }

    const declared = Number(req.get('content-length'));
    if (Number.isFinite(declared) && declared > config.maxFileSize) {
      res.set('Connection', 'close');
      throw new HttpError(413, `文件超过大小限制（最大 ${config.maxFileSizeMB} MB）`);
    }

    let mime = '';
    try {
      mime = decodeURIComponent(req.get('x-file-type') || '');
    } catch (_) {
      mime = '';
    }
    mime = sanitizeMime(mime);

    const userDir = path.join(config.uploadDir, String(userId));
    await fsp.mkdir(userDir, { recursive: true });
    const storedName = `${Date.now()}-${crypto.randomUUID()}`;
    const tmpPath = path.join(userDir, storedName + '.part');
    const finalPath = path.join(userDir, storedName);

    let received;
    try {
      received = await receiveToFile(req, tmpPath, config.maxFileSize);
    } catch (err) {
      await fsp.rm(tmpPath, { force: true }).catch(() => {});
      if (err instanceof HttpError && err.status === 413) res.set('Connection', 'close');
      throw err;
    }

    if (!received || received.size === 0) {
      await fsp.rm(tmpPath, { force: true }).catch(() => {});
      throw new HttpError(400, '不能上传空文件');
    }

    // 上传过程中目标文件夹可能已被删除，落库前再确认一次
    if (folderId !== null && !db.getFolderForUser(folderId, userId)) {
      await fsp.rm(tmpPath, { force: true }).catch(() => {});
      throw new HttpError(400, '目标文件夹已被删除，请重新选择后上传');
    }

    await fsp.rename(tmpPath, finalPath);
    let row;
    try {
      row = db.insertFile(
        userId,
        folderId,
        originalName,
        storedName,
        mime,
        received.size,
        received.sha256,
        nowIso()
      );
    } catch (err) {
      await fsp.rm(finalPath, { force: true }).catch((rmErr) => {
        console.error('[upload] 落库失败后清理孤儿文件失败：', rmErr.message);
      });
      throw err;
    }
    res.status(201).json({ file: toFileJson(row) });
  })
);

// 移动文件到指定文件夹：{ folderId: 文件夹ID | null }，null 表示移回根目录
router.patch(
  '/api/files/:id',
  requireApproved,
  wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const row = db.getFileForUser(id, req.user.id);
    if (!row) throw new HttpError(404, '文件不存在');

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (!Object.prototype.hasOwnProperty.call(body, 'folderId')) {
      throw new HttpError(400, '缺少 folderId');
    }
    let folderId = null;
    if (body.folderId !== null && body.folderId !== '') {
      folderId = parseFolderId(body.folderId);
      if (!db.getFolderForUser(folderId, req.user.id)) throw new HttpError(404, '目标文件夹不存在');
    }
    const updated = db.moveFileForUser(id, req.user.id, folderId);
    if (!updated) throw new HttpError(404, '文件不存在');
    res.json({ file: toFileJson(updated) });
  })
);

// 下载：只能下载自己的文件（SQL 条件同时限定 id 与 user_id）
router.get(
  '/api/files/:id/download',
  requireApproved,
  wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const row = db.getFileForUser(id, req.user.id);
    if (!row) throw new HttpError(404, '文件不存在');
    const filePath = path.join(config.uploadDir, String(req.user.id), row.stored_name);
    let stat;
    try {
      stat = await fsp.stat(filePath);
    } catch (_) {
      throw new HttpError(404, '文件已丢失');
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', contentDisposition(row.original_name));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    const stream = fs.createReadStream(filePath);
    stream.on('error', (err) => {
      console.error('[download] 读取失败：', err.message);
      if (!res.headersSent) res.status(500).json({ error: '文件读取失败' });
      else res.destroy(err);
    });
    stream.pipe(res);
  })
);

// 删除：只能删除自己的文件
router.delete(
  '/api/files/:id',
  requireApproved,
  wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const row = db.getFileForUser(id, req.user.id);
    if (!row) throw new HttpError(404, '文件不存在');
    db.deleteFileForUser(id, req.user.id);
    await fsp
      .rm(path.join(config.uploadDir, String(req.user.id), row.stored_name), { force: true })
      .catch((err) => {
        console.error(`[delete] 清理物理文件失败（${row.stored_name}）：`, err.message);
      });
    res.json({ ok: true });
  })
);

module.exports = router;
