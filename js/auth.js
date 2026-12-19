'use strict';

const crypto = require('node:crypto');
const express = require('express');
const config = require('./config');
const db = require('./db');
const { HttpError, wrap, nowIso, sha256Hex, normalizeRealName, normalizePhone } = require('./util');

const COOKIE_SID = 'sid';
const COOKIE_STATE = 'oauth_state';
const COOKIE_MODE = 'oauth_mode';

/** 是否已完成姓名 + 手机号绑定（未绑定的微信用户只能访问 /register 与注册接口） */
function isUserRegistered(u) {
  return Boolean(u && u.real_name && u.phone);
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
    nickname: u.nickname,
    avatar: u.avatar,
    status: u.status,
    isAdmin: u.is_admin === 1,
    realName: u.real_name || '',
    phone: u.phone || '',
    registered: isUserRegistered(u),
    createdAt: u.created_at,
    lastLoginAt: u.last_login_at,
  };
}

function publicConfig() {
  return {
    siteName: config.siteName,
    wechatEnabled: config.wechatEnabled,
    wechatQrEnabled: config.qrEnabled,
    wechatMpEnabled: config.mpEnabled,
    devLogin: config.devLogin,
    maxFileSize: config.maxFileSize,
    maxFileSizeMB: config.maxFileSizeMB,
    sessionDays: config.sessionDays,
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

/* ------------------------------- 微信 OAuth ------------------------------- */

const STATE_COOKIE_OPTS = {
  maxAge: 600,
  path: '/auth',
  httpOnly: true,
  secure: config.cookieSecure,
  sameSite: 'Lax',
};

async function fetchJson(url) {
  const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!resp.ok) throw new Error(`wechat api http ${resp.status}`);
  return resp.json();
}

function cleanText(input, maxLen) {
  // eslint-disable-next-line no-control-regex
  const s = String(input == null ? '' : input)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();
  return s.slice(0, maxLen);
}

function normalizeAvatar(url) {
  let u = cleanText(url, 500);
  if (u.startsWith('http://')) u = 'https://' + u.slice('http://'.length);
  return /^https:\/\//.test(u) ? u : '';
}

function oauthCredentials(mode) {
  if (mode === 'mp') {
    return {
      appId: config.wechatMp.appId,
      secret: config.wechatMp.secret,
      scope: 'snsapi_userinfo',
      path: '/connect/oauth2/authorize',
      enabled: config.mpEnabled,
    };
  }
  return {
    appId: config.wechatQr.appId,
    secret: config.wechatQr.secret,
    scope: 'snsapi_login',
    path: '/connect/qrconnect',
    enabled: config.qrEnabled,
  };
}

function buildAuthorizeUrl(mode, state) {
  const creds = oauthCredentials(mode);
  const params = new URLSearchParams({
    appid: creds.appId,
    redirect_uri: config.wechatRedirectUri,
    response_type: 'code',
    scope: creds.scope,
    state,
  });
  return `${config.wechatOpenBase}${creds.path}?${params.toString()}#wechat_redirect`;
}

/** 用 code 换取微信用户资料：先 access_token，再 userinfo（失败时退化为仅 openid） */
async function resolveWechatProfile(code, mode) {
  const creds = oauthCredentials(mode);
  const tokenUrl =
    `${config.wechatApiBase}/sns/oauth2/access_token?appid=${encodeURIComponent(creds.appId)}` +
    `&secret=${encodeURIComponent(creds.secret)}&code=${encodeURIComponent(code)}&grant_type=authorization_code`;
  const tokenData = await fetchJson(tokenUrl);
  if (!tokenData || tokenData.errcode || !tokenData.openid) {
    const detail = tokenData && (tokenData.errmsg || tokenData.errcode);
    throw new Error(`微信授权失败：${detail || '未知错误'}`);
  }
  const profile = {
    openid: String(tokenData.openid).slice(0, 128),
    unionid: cleanText(tokenData.unionid || '', 128),
    nickname: '微信用户',
    avatar: '',
  };
  try {
    const infoUrl =
      `${config.wechatApiBase}/sns/userinfo?access_token=${encodeURIComponent(tokenData.access_token || '')}` +
      `&openid=${encodeURIComponent(tokenData.openid)}&lang=zh_CN`;
    const info = await fetchJson(infoUrl);
    if (info && !info.errcode && (!info.openid || String(info.openid) === String(tokenData.openid))) {
      profile.nickname = cleanText(info.nickname, 64) || '微信用户';
      profile.avatar = normalizeAvatar(info.headimgurl);
      profile.unionid = cleanText(info.unionid || '', 128) || profile.unionid;
    }
  } catch (err) {
    console.warn('[wechat] 获取用户资料失败，退化为仅使用 openid 登录：', err.message);
  }
  return profile;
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

// 发起微信登录：?mode=qr（网站应用扫码）或 ?mode=mp（公众号快捷登录）
router.get('/auth/wechat', (req, res) => {
  const requested = String(req.query.mode || '').toLowerCase();
  let mode = requested === 'mp' || requested === 'qr' ? requested : config.qrEnabled ? 'qr' : 'mp';
  if (!config.wechatEnabled) {
    return res.redirect(
      '/login?error=' + encodeURIComponent('尚未配置微信登录参数（WECHAT_APPID / WECHAT_SECRET）')
    );
  }
  const creds = oauthCredentials(mode);
  if (!creds.enabled) {
    const msg =
      mode === 'mp'
        ? '尚未配置微信快捷登录参数（公众号 WECHAT_MP_APPID / WECHAT_MP_SECRET）'
        : '尚未配置微信扫码登录参数（网站应用 WECHAT_APPID / WECHAT_SECRET）';
    return res.redirect('/login?error=' + encodeURIComponent(msg));
  }
  const state = crypto.randomBytes(16).toString('hex');
  appendCookie(res, COOKIE_STATE, state, STATE_COOKIE_OPTS);
  appendCookie(res, COOKIE_MODE, mode, STATE_COOKIE_OPTS);
  res.redirect(buildAuthorizeUrl(mode, state));
});

// 微信授权回调（扫码与快捷登录共用；具体方式写在 oauth_mode Cookie 中）
router.get(
  '/auth/wechat/callback',
  wrap(async (req, res) => {
    const clearOAuthCookies = () => {
      const expired = { ...STATE_COOKIE_OPTS, maxAge: 0 };
      appendCookie(res, COOKIE_STATE, '', expired);
      appendCookie(res, COOKIE_MODE, '', expired);
    };
    const fail = (msg) => {
      clearOAuthCookies();
      res.redirect('/login?error=' + encodeURIComponent(msg));
    };
    if (!config.wechatEnabled) return fail('尚未配置微信登录参数');
    const { code, state } = req.query;
    const cookies = parseCookies(req.headers.cookie || '');
    const saved = cookies[COOKIE_STATE];
    const savedMode = cookies[COOKIE_MODE] === 'mp' ? 'mp' : cookies[COOKIE_MODE] === 'qr' ? 'qr' : '';
    const mode = savedMode || (config.qrEnabled ? 'qr' : 'mp');
    if (!state || !saved || String(state) !== saved) {
      return fail('登录状态已过期或校验失败，请重新登录');
    }
    if (!oauthCredentials(mode).enabled) {
      return fail('对应的微信登录方式未配置，请重新选择登录方式');
    }
    if (!code) return fail('微信授权未返回 code，请重新登录');
    try {
      const profile = await resolveWechatProfile(String(code), mode);
      const user = db.loginOrRegister(profile);
      createSession(res, user.id, req);
      clearOAuthCookies();
      // 未绑定姓名与手机号的新微信用户，先进入注册界面
      res.redirect(isUserRegistered(user) ? '/' : '/register');
    } catch (err) {
      console.error('[wechat] 登录失败：', err.message);
      const isAuthErr = String(err.message || '').startsWith('微信授权失败');
      fail(isAuthErr ? err.message : '无法连接微信服务器，请稍后重试');
    }
  })
);

// 提交注册绑定信息（姓名 + 手机号）
router.post(
  '/api/register',
  requireLogin,
  wrap(async (req, res) => {
    const current = db.getUserById(req.user.id);
    if (!current) throw new HttpError(401, '请先登录', 'unauthorized');
    if (isUserRegistered(current)) throw new HttpError(409, '账号已完成绑定，无需重复提交');
    const body = req.body || {};
    const nameResult = normalizeRealName(body.realName != null ? body.realName : body.name);
    if (nameResult.error) throw new HttpError(400, nameResult.error);
    const phoneResult = normalizePhone(body.phone);
    if (phoneResult.error) throw new HttpError(400, phoneResult.error);

    const occupied = db.getUserByPhone(phoneResult.phone);
    if (occupied && occupied.id !== current.id) {
      throw new HttpError(409, '该手机号已绑定其他微信账号');
    }
    const updated = db.completeRegistration(current.id, nameResult.name, phoneResult.phone, nowIso());
    if (!updated) throw new HttpError(409, '该手机号已绑定其他微信账号');
    res.json({
      ok: true,
      user: publicUser(updated),
      message:
        updated.status === 'approved'
          ? '信息已提交，账号已通过审批'
          : '申请已提交，请等待管理员审批',
    });
  })
);

// 开发调试登录（仅在启用 DEV_LOGIN 或未配置微信登录时可用）
router.post(
  '/auth/dev-login',
  wrap(async (req, res) => {
    if (!config.devLogin) throw new HttpError(403, '开发调试登录未启用，请使用微信登录');
    const username = String((req.body && req.body.username) || '').trim();
    if (!/^[A-Za-z0-9_\-\u4e00-\u9fa5]{1,20}$/.test(username)) {
      throw new HttpError(400, '账号需为 1-20 位中英文、数字、下划线或短横线');
    }
    const user = db.loginOrRegister({
      openid: 'dev:' + username,
      nickname: username,
      avatar: '',
      unionid: '',
    });
    createSession(res, user.id, req);
    res.json({ ok: true, user: publicUser(user) });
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
  isUserRegistered,
};
