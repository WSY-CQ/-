'use strict';

const crypto = require('node:crypto');
const express = require('express');
const config = require('./config');
const db = require('./db');
const {
  HttpError,
  wrap,
  nowIso,
  sha256Hex,
  normalizeRealName,
  normalizePhone,
  normalizePassword,
  hashPassword,
  verifyPassword,
} = require('./util');

const COOKIE_SID = 'sid';

// 用于账号不存在时执行一次等价耗时的哈希校验，避免通过响应时间探测手机号是否已注册
const DUMMY_HASH = hashPassword('jobweb-dummy-password');

// 可选：通过环境变量注入一个初始管理员一次性邀请码（库中不存在该摘要时写入）
if (config.adminInviteCode) {
  const seedHash = sha256Hex(config.adminInviteCode);
  if (!db.hasAdminInvite(seedHash)) {
    const expiresAt = new Date(Date.now() + config.adminInviteTtlHours * 3600 * 1000).toISOString();
    db.createAdminInvite(seedHash, '', expiresAt);
  }
}

/* ----------------------------- Cookie 工具 ----------------------------- */

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    let val = part.slice(idx + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    try {
      out[key] = decodeURIComponent(val);
    } catch (_) {
      out[key] = val;
    }
  }
  return out;
}

function serializeCookie(name, value, { maxAge, path = '/', httpOnly = true, secure = false, sameSite = 'Lax' } = {}) {
  let s = `${name}=${value}`;
  if (maxAge !== undefined) s += `; Max-Age=${Math.floor(maxAge)}`;
  s += `; Path=${path}`;
  if (httpOnly) s += '; HttpOnly';
  if (secure) s += '; Secure';
  s += `; SameSite=${sameSite}`;
  return s;
}

function appendCookie(res, name, value, opts) {
  const prev = res.getHeader('Set-Cookie');
  const list = prev ? (Array.isArray(prev) ? prev : [String(prev)]) : [];
  list.push(serializeCookie(name, value, opts));
  res.setHeader('Set-Cookie', list);
}

/* ------------------------------- 对外视图 ------------------------------- */

function publicUser(u) {
  return {
    id: u.id,
    realName: u.real_name || '',
    nickname: u.real_name || '',
    phone: u.phone || '',
    status: u.status,
    isAdmin: u.is_admin === 1,
    createdAt: u.created_at,
    lastLoginAt: u.last_login_at,
  };
}

function publicConfig() {
  return {
    siteName: config.siteName,
    maxFileSize: config.maxFileSize,
    maxFileSizeMB: config.maxFileSizeMB,
    sessionDays: config.sessionDays,
    passwordMinLength: 6,
    passwordMaxLength: 64,
  };
}

/* ------------------------------- 会话管理 ------------------------------- */

function createSession(res, userId, req) {
  const token = crypto.randomBytes(32).toString('hex');
  const maxAgeSec = config.sessionDays * 24 * 3600;
  const expiresAt = new Date(Date.now() + maxAgeSec * 1000).toISOString();
  const ip = String(req.ip || req.socket?.remoteAddress || '').slice(0, 64);
  db.createSession(sha256Hex(token), userId, expiresAt, ip, req.get('user-agent') || '');
  appendCookie(res, COOKIE_SID, token, {
    maxAge: maxAgeSec,
    path: '/',
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'Lax',
  });
}

function clearSessionCookie(res) {
  appendCookie(res, COOKIE_SID, '', {
    maxAge: 0,
    path: '/',
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'Lax',
  });
}

function getSessionHash(req) {
  const token = parseCookies(req.headers.cookie || '')[COOKIE_SID];
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  return sha256Hex(token);
}

/* ------------------------------- 中间件 ------------------------------- */

function attachUser(req, res, next) {
  req.user = null;
  req.sessionHash = null;
  const hash = getSessionHash(req);
  if (hash) {
    const user = db.getSessionUser(hash);
    if (user) {
      req.user = user;
      req.sessionHash = hash;
    }
  }
  next();
}

function requireLogin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '请先登录', code: 'unauthorized' });
  next();
}

/** 仅审批通过的用户可以调用业务接口 */
function requireApproved(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '请先登录', code: 'unauthorized' });
  if (req.user.status !== 'approved') {
    const code = req.user.status;
    const msg =
      code === 'pending'
        ? '账号正在等待管理员审批'
        : code === 'rejected'
          ? '账号审批未通过'
          : '账号已被停用';
    return res.status(403).json({ error: msg, code, status: code });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '请先登录', code: 'unauthorized' });
  if (req.user.status !== 'approved' || req.user.is_admin !== 1) {
    return res.status(403).json({ error: '需要管理员权限', code: 'forbidden' });
  }
  next();
}

/* ------------------------------- 登录失败限流 ------------------------------- */

const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILS = 8;
const PHONE_MAX_FAILS = 20;
const MAX_FAILURE_KEYS = 10000;

function createFailureLimiter(maxFails) {
  const records = new Map(); // key -> { count, resetAt }
  return {
    isLocked(key, now) {
      const rec = records.get(key);
      if (!rec) return false;
      if (rec.resetAt <= now) {
        records.delete(key);
        return false;
      }
      return rec.count >= maxFails;
    },
    record(key, now) {
      if (records.size >= MAX_FAILURE_KEYS) {
        for (const [k, v] of records) {
          if (v.resetAt <= now) records.delete(k);
        }
        if (records.size >= MAX_FAILURE_KEYS) {
          let excess = records.size - Math.floor(MAX_FAILURE_KEYS / 2);
          for (const k of records.keys()) {
            if (excess-- <= 0) break;
            records.delete(k);
          }
        }
      }
      const rec = records.get(key);
      if (!rec || rec.resetAt <= now) {
        records.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
      } else {
        rec.count += 1;
      }
    },
    clear(key) {
      records.delete(key);
    },
  };
}

const ipPhoneLimiter = createFailureLimiter(LOGIN_MAX_FAILS);
const phoneLimiter = createFailureLimiter(PHONE_MAX_FAILS);

function attemptKey(req, phone) {
  return `${req.ip || req.socket?.remoteAddress || ''}|${phone}`;
}

/* ------------------------------- 路由 ------------------------------- */

const router = express.Router();

// 登录页配置（公开）
router.get('/api/auth/config', (req, res) => {
  res.json(publicConfig());
});

// 当前登录用户信息
router.get('/api/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: '请先登录', code: 'unauthorized' });
  const user = publicUser(req.user);
  if (req.user.is_admin === 1) user.pendingCount = db.countUsersByStatus('pending');
  res.json({ user, config: publicConfig() });
});

// 注册：姓名 + 手机号（即登录账号）+ 密码；提交后默认待审批，ADMIN_PHONES 中的手机号自动通过
router.post(
  '/api/auth/register',
  wrap(async (req, res) => {
    const body = req.body || {};
    const nameResult = normalizeRealName(body.realName != null ? body.realName : body.name);
    if (nameResult.error) throw new HttpError(400, nameResult.error);
    const phoneResult = normalizePhone(body.phone);
    if (phoneResult.error) throw new HttpError(400, phoneResult.error);
    const passwordResult = normalizePassword(body.password);
    if (passwordResult.error) throw new HttpError(400, passwordResult.error);
    if (body.confirmPassword !== undefined && String(body.confirmPassword) !== String(body.password)) {
      throw new HttpError(400, '两次输入的密码不一致');
    }

    const inviteCode = String(body.inviteCode || '').trim();
    const now = nowIso();
    const passwordHash = hashPassword(passwordResult.password);
    let user = db.getUserByPhone(phoneResult.phone);
    if (user) {
      if (user.password_hash) throw new HttpError(409, '该手机号已注册，请直接登录');
      // 旧版微信账号升级：补充密码与姓名，保留原审批状态、管理员标记与文件
      user = db.upgradeLegacyUser(user.id, passwordHash, nameResult.name, now);
    } else if (config.adminPhones.includes(phoneResult.phone)) {
      // 管理员手机号注册必须持有有效的一次性邀请码，防止他人抢注成为管理员
      if (!inviteCode) {
        throw new HttpError(403, '管理员手机号注册需要填写一次性邀请码', 'invite_required');
      }
      try {
        user = db.createUserWithAdminInvite({
          phone: phoneResult.phone,
          passwordHash,
          realName: nameResult.name,
          codeHash: sha256Hex(inviteCode),
          createdAt: now,
        });
      } catch (err) {
        if (/UNIQUE constraint failed/i.test(String(err && err.message))) {
          throw new HttpError(409, '该手机号已注册，请直接登录');
        }
        throw err;
      }
      if (!user) throw new HttpError(403, '管理员邀请码无效、已使用或已过期', 'invite_invalid');
    } else {
      user = db.createUser({
        phone: phoneResult.phone,
        passwordHash,
        realName: nameResult.name,
        status: 'pending',
        isAdmin: false,
        createdAt: now,
      });
      if (!user) throw new HttpError(409, '该手机号已注册，请直接登录');
    }

    createSession(res, user.id, req);
    res.status(201).json({
      ok: true,
      user: publicUser(user),
      message:
        user.status === 'approved'
          ? '注册成功，账号已通过审批，可以正常使用'
          : '注册申请已提交，请等待管理员审批',
    });
  })
);

// 登录：账号为手机号 + 密码
router.post(
  '/api/auth/login',
  wrap(async (req, res) => {
    const body = req.body || {};
    const phoneResult = normalizePhone(body.phone);
    if (phoneResult.error) throw new HttpError(400, phoneResult.error);
    const password = body.password == null ? '' : String(body.password);
    if (!password) throw new HttpError(400, '请输入密码');
    if (password.length > 128) throw new HttpError(400, '手机号或密码错误');

    const now = Date.now();
    const key = attemptKey(req, phoneResult.phone);
    if (ipPhoneLimiter.isLocked(key, now) || phoneLimiter.isLocked(phoneResult.phone, now)) {
      throw new HttpError(429, '登录失败次数过多，请 10 分钟后再试');
    }

    const user = db.getUserByPhone(phoneResult.phone);
    let ok = false;
    if (user && user.password_hash) ok = verifyPassword(password, user.password_hash);
    else verifyPassword(password, DUMMY_HASH);
    if (!ok) {
      ipPhoneLimiter.record(key, now);
      phoneLimiter.record(phoneResult.phone, now);
      throw new HttpError(401, '手机号或密码错误');
    }

    ipPhoneLimiter.clear(key);
    phoneLimiter.clear(phoneResult.phone);
    const updated = db.touchLogin(user.id, nowIso());
    createSession(res, updated.id, req);
    res.json({ ok: true, user: publicUser(updated), message: '登录成功' });
  })
);

// 退出登录
router.post('/auth/logout', (req, res) => {
  if (req.sessionHash) db.deleteSession(req.sessionHash);
  clearSessionCookie(res);
  res.json({ ok: true });
});

module.exports = {
  router,
  attachUser,
  requireLogin,
  requireApproved,
  requireAdmin,
  publicUser,
  publicConfig,
  parseCookies,
};
