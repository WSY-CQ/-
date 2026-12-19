'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const express = require('express');
const config = require('./config');
const db = require('./db');
const { requireApproved } = require('./auth');
const { HttpError, wrap, nowIso, normalizeFolderName, parsePositiveId } = require('./util');

const MAX_FOLDERS_PER_USER = 100;

function folderJson(row) {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    fileCount: Number(row.file_count || 0),
    fileBytes: Number(row.file_bytes || 0),
  };
}

const router = express.Router();

// 列出当前用户自己的文件夹（含每个文件夹的文件数与占用）
router.get(
  '/api/folders',
  requireApproved,
  wrap(async (req, res) => {
    const rows = db.listFolders(req.user.id);
    res.json({ folders: rows.map(folderJson), count: rows.length });
  })
);

// 新建文件夹：{ name }
router.post(
  '/api/folders',
  requireApproved,
  wrap(async (req, res) => {
    const check = normalizeFolderName(req.body && req.body.name);
    if (check.error) throw new HttpError(400, check.error);
    if (db.countFolders(req.user.id) >= MAX_FOLDERS_PER_USER) {
      throw new HttpError(400, `最多只能创建 ${MAX_FOLDERS_PER_USER} 个文件夹`);
    }
    const row = db.insertFolder(req.user.id, check.name, nowIso());
    if (!row) throw new HttpError(409, `已有同名文件夹「${check.name}」`);
    res.status(201).json({ folder: folderJson(row) });
  })
);

// 删除文件夹：同时删除其中的全部文件（数据库记录 + 磁盘文件），只能删自己的
router.delete(
  '/api/folders/:id',
  requireApproved,
  wrap(async (req, res) => {
    const id = parsePositiveId(req.params.id, '文件夹');
    const folder = db.getFolderForUser(id, req.user.id);
    if (!folder) throw new HttpError(404, '文件夹不存在');
    const { files } = db.deleteFolderWithFiles(req.user.id, id);
    const userDir = path.join(config.uploadDir, String(req.user.id));
    await Promise.all(
      files.map((f) =>
        fsp.rm(path.join(userDir, f.stored_name), { force: true }).catch((err) => {
          console.error(`[delete] 清理文件夹物理文件失败（${f.stored_name}）：`, err.message);
        })
      )
    );
    res.json({ ok: true, deletedFiles: files.length });
  })
);

module.exports = router;
