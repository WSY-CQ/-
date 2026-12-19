'use strict';

const path = require('node:path');
const express = require('express');
const config = require('./config');
const db = require('./db');
const auth = require('./auth');
const filesRouter = require('./files');
const foldersRouter = require('./folders');
const adminRouter = require('./admin');
const { HttpError } = require('./util');

// 页面、样式、前端脚本分别放在 HTML / css / js 三个目录
const HTML_DIR = path.join(config.root, 'HTML');
const CSS_DIR = path.join(config.root, 'css');
const JS_DIR = path.join(config.root, 'js');
// js/ 同时存放后端代码，只对外暴露这些浏览器端脚本
const PAGE_SCRIPTS = new Set(['common.js', 'app.js', 'login.js', 'register.js']);
const app = express();

app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', 1);

// 基础安全响应头
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self'; " +
      "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
  next();
});

app.use(auth.attachUser);

// JSON 请求体解析（上传接口是原始字节流，跳过 JSON 解析）
const jsonParser = express.json({ limit: '64kb' });
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path === '/api/files') return next();
  return jsonParser(req, res, next);
});

// 简易 CSRF 防护：所有写操作必须带自定义请求头（跨站表单无法伪造）
app.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (req.get('x-requested-with') === 'jobweb') return next();
  if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
    return res.status(403).json({ error: '非法请求来源', code: 'bad_request' });
  }
  return next();
});

app.get('/healthz', (req, res) => {
  try {
    db.db.prepare('SELECT 1 AS ok').get();
    res.json({ ok: true, db: 'ok', time: new Date().toISOString() });
  } catch (err) {
    console.error('[healthz] 数据库检查失败：', err.message);
    res.status(503).json({ ok: false, db: 'error' });
  }
});

// 静态资源：样式目录整目录开放（不含敏感内容），后端 js 仅按白名单下发页面脚本
const noCache = (res) => res.setHeader('Cache-Control', 'no-cache');
app.use(
  '/css',
  express.static(CSS_DIR, {
    index: false,
    etag: true,
    setHeaders: noCache,
  })
);
app.get('/favicon.svg', (req, res) => {
  noCache(res);
  res.sendFile(path.join(HTML_DIR, 'favicon.svg'));
});
app.get('/js/:file', (req, res, next) => {
  if (!PAGE_SCRIPTS.has(req.params.file)) return next();
  noCache(res);
  res.sendFile(path.join(JS_DIR, req.params.file));
});

// 接口与登录路由
app.use(auth.router);
app.use(filesRouter);
app.use(foldersRouter);
app.use(adminRouter);

app.use('/api', (req, res) => res.status(404).json({ error: '接口不存在' }));
app.use('/auth', (req, res) => res.status(404).json({ error: '接口不存在' }));

// 页面路由
app.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(HTML_DIR, 'login.html'));
});

// 注册页（未登录可访问；已登录用户直接回首页）
app.get('/register', (req, res) => {
  if (req.user) return res.redirect('/');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(HTML_DIR, 'register.html'));
});

app.get('/', (req, res) => {
  if (!req.user) return res.redirect('/login');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(HTML_DIR, 'index.html'));
});

app.get('/admin', (req, res) => {
  if (!req.user) return res.redirect('/login');
  if (req.user.status !== 'approved' || req.user.is_admin !== 1) return res.redirect('/');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(HTML_DIR, 'index.html'));
});

// 兜底
app.use((req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
    return res.status(404).json({ error: '接口不存在' });
  }
  if (req.method === 'GET') return res.redirect('/');
  return res.status(404).type('text/plain').send('404 Not Found');
});

// 统一错误处理
app.use((err, req, res, next) => {
  if (res.headersSent) return res.destroy();
  let status = 500;
  let message = '服务器内部错误';
  let code;
  if (err instanceof HttpError) {
    status = err.status;
    message = err.message;
    code = err.code;
  } else if (err && err.type === 'entity.too.large') {
    status = 413;
    message = '请求体过大';
  } else if (err && err.type === 'entity.parse.failed') {
    status = 400;
    message = '请求格式错误';
  } else if (err && err.code === 'ECONNRESET') {
    status = 400;
    message = '连接已中断';
  } else {
    console.error('[error]', err);
  }
  if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
    return res.status(status).json(code ? { error: message, code } : { error: message });
  }
  return res.status(status).type('text/plain').send(message);
});

/* ------------------------------- 启动 ------------------------------- */

if (require.main === module) {
  db.purgeExpiredSessions();
  const sessionPurgeTimer = setInterval(() => {
    try {
      db.purgeExpiredSessions();
    } catch (err) {
      console.error('[session] 清理过期会话失败：', err.message);
    }
  }, 60 * 60 * 1000).unref();

  const server = app.listen(config.port, config.host, () => {
    const lines = [];
    lines.push(`[启动] ${config.siteName} 已启动：${config.baseUrl}`);
    lines.push(`  监听地址：${config.host}:${config.port}`);
    lines.push(`  数据库：${config.dbFile}`);
    lines.push(`  上传目录：${config.uploadDir}`);
    lines.push('  登录方式：手机号 + 密码（新注册用户需管理员审批）');
    if (config.adminPhones.length === 0) {
      lines.push('  [提示] 尚未配置管理员 ADMIN_PHONES：请先注册，再执行 npm run make-admin -- <手机号> 设为管理员');
    } else {
      lines.push(`  管理员手机号：已配置 ${config.adminPhones.length} 个（用这些手机号注册会自动通过审批）`);
    }
    console.log(lines.join('\n'));
  });

  const shutdown = () => {
    clearInterval(sessionPurgeTimer);
    server.close(() => {
      try {
        db.db.close();
      } catch (_) {
        /* ignore */
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = app;
