'use strict';

const express = require('express');
const db = require('./db');
const { requireAdmin } = require('./auth');
const { HttpError, wrap } = require('./util');

const ALLOWED_STATUS = ['approved', 'rejected', 'disabled', 'pending'];

function toAdminUserJson(u) {
  const registered = Boolean(u.real_name && u.phone);
  return {
    id: u.id,
    openid: u.openid,
    nickname: u.nickname,
    avatar: u.avatar,
    realName: u.real_name || '',
    phone: u.phone || '',
    registered,
    status: u.status,
    isAdmin: u.is_admin === 1,
    createdAt: u.created_at,
    registeredAt: u.registered_at || null,
    lastLoginAt: u.last_login_at,
    reviewedAt: u.reviewed_at,
    fileCount: Number(u.file_count || 0),
    fileBytes: Number(u.file_bytes || 0),
  };
}

const router = express.Router();

router.use('/api/admin', requireAdmin);

// 统计概览
router.get(
  '/api/admin/overview',
  wrap(async (req, res) => {
    res.json({ overview: db.overview() });
  })
);

// 用户列表（按状态/关键字筛选；只含文件数量与体积，不含文件内容）
router.get(
  '/api/admin/users',
  wrap(async (req, res) => {
    const status = String(req.query.status || 'all');
    const q = String(req.query.q || '').trim().slice(0, 50);
    const rows = db.adminListUsers(status, q);
    res.json({ users: rows.map(toAdminUserJson) });
  })
);

// 审批/停用/恢复用户
router.post(
  '/api/admin/users/:id/status',
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, '用户 ID 无效');
    const status = String((req.body && req.body.status) || '');
    if (!ALLOWED_STATUS.includes(status)) throw new HttpError(400, '无效的账号状态');

    const target = db.getUserById(id);
    if (!target) throw new HttpError(404, '用户不存在');
    if (target.id === req.user.id) throw new HttpError(400, '不能修改自己的账号状态');
    if (target.is_admin === 1) throw new HttpError(403, '不能修改管理员账号的状态');
    if (status === 'approved' && !(target.real_name && target.phone)) {
      throw new HttpError(409, '该用户尚未提交姓名和手机号，暂不能通过审批');
    }

    db.setUserStatus(id, status, req.user.id);
    const updated = db.getUserById(id);
    res.json({
      ok: true,
      user: {
        id: updated.id,
        nickname: updated.nickname,
        status: updated.status,
        reviewedAt: updated.reviewed_at,
      },
    });
  })
);

module.exports = router;
