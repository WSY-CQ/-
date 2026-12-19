'use strict';

/**
 * 端到端测试：不依赖任何测试框架，直接启动真实服务进程并用 fetch 模拟浏览器。
 * 运行：npm test
 * 覆盖：手机号 + 密码注册 / 登录、密码哈希存储、审批、登录限流、文件与文件夹隔离、
 *       多类型上传下载，以及旧版微信账号数据库的自动迁移。
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TMP_ROOT = await fsp.mkdtemp(path.join(os.tmpdir(), 'jobweb-test-'));

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  \x1b[32m✓\x1b[0m ' + name);
  } catch (err) {
    failed++;
    console.log('  \x1b[31m✗\x1b[0m ' + name);
    console.log('    ' + String((err && err.stack) || err).split('\n').slice(0, 4).join('\n    '));
  }
}

/* ------------------------------ 进程管理 ------------------------------ */

const children = [];

async function startServer(env, port) {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'js/server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      BASE_URL: `http://127.0.0.1:${port}`,
      DATA_DIR: '',
      ADMIN_PHONES: '',
      MAX_FILE_SIZE_MB: '',
      SESSION_DAYS: '',
      SITE_NAME: '',
      COOKIE_SECURE: '',
      TRUST_PROXY: '',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  let output = '';
  child.stdout.on('data', (d) => (output += d.toString()));
  child.stderr.on('data', (d) => (output += d.toString()));
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`服务启动失败：\n${output}`);
    try {
      const res = await fetch(base + '/healthz');
      if (res.ok) return { child, base, getOutput: () => output };
    } catch (_) {
      /* not ready */
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`服务启动超时：\n${output}`);
}

async function stopAll() {
  await Promise.all(
    children.map(
      (c) =>
        new Promise((resolve) => {
          if (c.exitCode !== null) return resolve();
          c.once('exit', resolve);
          c.kill();
          setTimeout(() => {
            try {
              c.kill('SIGKILL');
            } catch (_) {
              /* ignore */
            }
            resolve();
          }, 1500);
        })
    )
  );
}

/* ------------------------------ 模拟浏览器 ------------------------------ */

function makeClient(base) {
  const cookies = new Map();

  async function request(pathname, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (cookies.size) {
      headers.Cookie = [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    const res = await fetch(base + pathname, { ...opts, headers, redirect: 'manual' });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const line of setCookies) {
      const [pair, ...attrs] = line.split(';');
      const idx = pair.indexOf('=');
      const key = pair.slice(0, idx).trim();
      const val = pair.slice(idx + 1).trim();
      const expired = attrs.some((a) => /^\s*Max-Age=0\s*$/i.test(a));
      if (!val || expired) cookies.delete(key);
      else cookies.set(key, val);
    }
    return res;
  }

  const jsonReq = (method, p, body) =>
    request(p, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'jobweb' },
      body: JSON.stringify(body),
    });

  return {
    cookies,
    request,
    get: (p, o = {}) => request(p, { ...o, method: 'GET' }),
    json: async (p, opts = {}) => {
      const res = await request(p, opts);
      let data = null;
      try {
        data = await res.json();
      } catch (_) {
        /* ignore */
      }
      return { res, data };
    },
    login: (phone, password) => jsonReq('POST', '/api/auth/login', { phone, password }),
    register: (realName, phone, password, confirmPassword = password) =>
      jsonReq('POST', '/api/auth/register', { realName, phone, password, confirmPassword }),
    logout: () => request('/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'jobweb' } }),
    upload: (name, content, type = 'application/octet-stream', extraHeaders = {}) =>
      request('/api/files', {
        method: 'POST',
        headers: {
          'X-Requested-With': 'jobweb',
          'X-File-Name': encodeURIComponent(name),
          'X-File-Type': encodeURIComponent(type),
          ...extraHeaders,
        },
        body: content,
      }),
    adminSetStatus: (id, status) => jsonReq('POST', `/api/admin/users/${id}/status`, { status }),
  };
}

function location(res) {
  return res.headers.get('location') || '';
}

/* ============================== 场景一：手机号密码注册 / 登录 / 审批 ============================== */

const PORT1 = await getFreePort();
const DATA1 = path.join(TMP_ROOT, 'data1');
const srv1 = await startServer(
  {
    DATA_DIR: DATA1,
    MAX_FILE_SIZE_MB: '1',
    SESSION_DAYS: '7',
    ADMIN_PHONES: '13800000000,13800000009',
    TRUST_PROXY: '1',
  },
  PORT1
);
const base1 = srv1.base;

console.log('\n场景一：手机号 + 密码注册、登录、审批、文件与文件夹隔离');

const anon = makeClient(base1);
const admin = makeClient(base1);
const alice = makeClient(base1);
const bob = makeClient(base1);
const carol = makeClient(base1);

let adminId = 0;
let aliceId = 0;
let bobId = 0;
let carolId = 0;
let aliceFileA = null;
let aliceFileB = null;
let bobFile = null;

await test('健康检查与 CSP 响应头：数据库探测正常，CSP 不含 unsafe-inline 与外部图片源', async () => {
  const res = await anon.get('/healthz');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.db, 'ok');
  const csp = res.headers.get('content-security-policy') || '';
  assert.ok(csp.includes("style-src 'self'"));
  assert.ok(csp.includes("img-src 'self' data:"));
  assert.equal(csp.includes('unsafe-inline'), false);
  assert.equal(csp.includes('http:'), false);
});

await test('未登录访问控制：页面跳转 /login，注册页与登录页可访问', async () => {
  const r1 = await anon.get('/');
  assert.equal(r1.status, 302);
  assert.equal(location(r1), '/login');
  const r2 = await anon.get('/admin');
  assert.equal(r2.status, 302);
  assert.equal(location(r2), '/login');

  const login = await anon.get('/login');
  assert.equal(login.status, 200);
  const loginHtml = await login.text();
  assert.ok(loginHtml.includes('手机号'));
  assert.ok(loginHtml.includes('type="password"'));
  assert.ok(loginHtml.includes('立即注册'));
  assert.ok(loginHtml.includes('/register'));

  const reg = await anon.get('/register');
  assert.equal(reg.status, 200);
  const regHtml = await reg.text();
  assert.ok(regHtml.includes('realNameInput'));
  assert.ok(regHtml.includes('phoneInput'));
  assert.ok(regHtml.includes('passwordInput'));
  assert.ok(regHtml.includes('confirmInput'));
  assert.ok(regHtml.includes('id="waitDialog"'));

  for (const p of ['/api/me', '/api/files', '/api/folders', '/api/admin/overview']) {
    const res = await anon.get(p);
    assert.equal(res.status, 401, p + ' 未登录应返回 401');
  }
});

await test('/api/auth/config 返回登录页配置（不再包含微信相关字段）', async () => {
  const { res, data } = await anon.json('/api/auth/config');
  assert.equal(res.status, 200);
  assert.equal(data.siteName, '文件云盘');
  assert.equal(data.maxFileSizeMB, 1);
  assert.equal(data.passwordMinLength, 6);
  assert.equal('wechatEnabled' in data, false);
  assert.equal('devLogin' in data, false);
});

await test('写接口缺少 X-Requested-With 返回 403（CSRF 防护）', async () => {
  const r1 = await anon.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '13800000001', password: 'Passw0rd!' }),
  });
  assert.equal(r1.status, 403);
  const r2 = await anon.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ realName: '张三', phone: '13800000001', password: 'Passw0rd!' }),
  });
  assert.equal(r2.status, 403);
});

await test('注册校验：姓名 / 手机号 / 密码 / 确认密码非法返回 400 且不创建账号', async () => {
  for (const badName of ['', '   ', '张三123', '<script>', 'x'.repeat(31)]) {
    const r = await alice.register(badName, '13800000001', 'Passw0rd!');
    assert.equal(r.status, 400, '应拒绝姓名: ' + JSON.stringify(badName));
  }
  for (const badPhone of ['', '12345', '12800000001', '1380000000', '138000000011', 'abcdefghijk']) {
    const r = await alice.register('张三', badPhone, 'Passw0rd!');
    assert.equal(r.status, 400, '应拒绝手机号: ' + JSON.stringify(badPhone));
  }
  for (const badPwd of ['', '12345', 'a'.repeat(65), 'has space1', 'tab\tpass']) {
    const r = await alice.register('张三', '13800000001', badPwd);
    assert.equal(r.status, 400, '应拒绝密码: ' + JSON.stringify(badPwd));
  }
  const mismatch = await alice.register('张三', '13800000001', 'Passw0rd!', 'Passw0rd?');
  assert.equal(mismatch.status, 400);
  assert.match((await mismatch.json()).error, /两次输入的密码不一致/);

  // 没有账号被创建
  const notFound = await makeClient(base1).login('13800000001', 'Passw0rd!');
  assert.equal(notFound.status, 401);
  assert.match((await notFound.json()).error, /手机号或密码错误/);
});

await test('ADMIN_PHONES 中的手机号必须凭一次性邀请码注册才能成为管理员', async () => {
  const noInvite = await makeClient(base1).register('抢注者', '13800000000', 'Hacker@123456');
  assert.equal(noInvite.status, 403);
  assert.equal((await noInvite.json()).code, 'invite_required');

  const badInvite = await makeClient(base1).request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'jobweb' },
    body: JSON.stringify({
      realName: '抢注者',
      phone: '13800000000',
      password: 'Hacker@123456',
      inviteCode: 'wrong-code-000',
    }),
  });
  assert.equal(badInvite.status, 403);
  assert.equal((await badInvite.json()).code, 'invite_invalid');

  const gen = spawnSync(process.execPath, ['js/make-invite.js', '13800000000'], {
    cwd: ROOT,
    env: {
      ...process.env,
      DATA_DIR: DATA1,
      ADMIN_PHONES: '13800000000,13800000009',
    },
    encoding: 'utf8',
  });
  assert.equal(gen.status, 0, gen.stderr);
  const inviteCode = (gen.stdout.match(/邀请码：(\S+)/) || [])[1];
  assert.ok(inviteCode, 'CLI 应输出一次性邀请码');

  const res = await admin.json('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'jobweb' },
    body: JSON.stringify({
      realName: '管理员',
      phone: '13800000000',
      password: 'Admin@123456',
      inviteCode,
    }),
  });
  assert.equal(res.res.status, 201);
  const body = res.data;

  // 邀请码已消费，不能再次用于其他管理员手机号
  const reuse = await makeClient(base1).request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'jobweb' },
    body: JSON.stringify({
      realName: '复用者',
      phone: '13800000009',
      password: 'Reuse@123456',
      inviteCode,
    }),
  });
  assert.equal(reuse.status, 403);
  assert.equal((await reuse.json()).code, 'invite_invalid');
  assert.equal(body.user.realName, '管理员');
  assert.equal(body.user.phone, '13800000000');
  assert.equal(body.user.status, 'approved');
  assert.equal(body.user.isAdmin, true);
  assert.match(body.message, /通过审批/);
  assert.equal(admin.cookies.has('sid'), true);
  adminId = body.user.id;

  const me = await admin.json('/api/me');
  assert.equal(me.data.user.status, 'approved');
  assert.equal(me.data.user.isAdmin, true);
  assert.equal(me.data.user.pendingCount, 0);

  const loginPage = await admin.get('/login');
  assert.equal(loginPage.status, 302);
  assert.equal(location(loginPage), '/');
  const regPage = await admin.get('/register');
  assert.equal(regPage.status, 302);
  assert.equal(location(regPage), '/');
});

await test('新用户注册后进入待审批：可看到门禁页，业务接口全部 403，重复手机号 409', async () => {
  const res = await alice.register('  张三  ', '+86 138-0000-0001', 'Passw0rd!');
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.user.realName, '张三');
  assert.equal(body.user.phone, '13800000001');
  assert.equal(body.user.status, 'pending');
  assert.equal(body.user.isAdmin, false);
  assert.match(body.message, /等待管理员审批/);
  assert.equal(alice.cookies.has('sid'), true);
  aliceId = body.user.id;

  const dup = await makeClient(base1).register('李三', '138 0000 0001', 'Another@123');
  assert.equal(dup.status, 409);
  assert.match((await dup.json()).error, /已注册，请直接登录/);

  const home = await alice.get('/');
  assert.equal(home.status, 200);
  assert.ok((await home.text()).includes('viewGate'));
  const adminPage = await alice.get('/admin');
  assert.equal(adminPage.status, 302);
  assert.equal(location(adminPage), '/');
  const loginPage = await alice.get('/login');
  assert.equal(loginPage.status, 302);
  assert.equal(location(loginPage), '/');
  const regPage = await alice.get('/register');
  assert.equal(regPage.status, 302);
  assert.equal(location(regPage), '/');

  const list = await alice.json('/api/files');
  assert.equal(list.res.status, 403);
  assert.equal(list.data.code, 'pending');
  const up = await alice.upload('a.txt', Buffer.from('hi'));
  assert.equal(up.status, 403);
  const folders = await alice.json('/api/folders');
  assert.equal(folders.res.status, 403);
  const ad = await alice.json('/api/admin/users');
  assert.equal(ad.res.status, 403);
});

await test('登录：错误密码 401、未注册手机号同样 401、格式错误 400；正确密码可登录并更新最近登录时间', async () => {
  const wrong = await makeClient(base1).login('13800000001', 'WrongPass1');
  assert.equal(wrong.status, 401);
  assert.equal((await wrong.json()).error, '手机号或密码错误');

  const unknown = await makeClient(base1).login('13999999999', 'Passw0rd!');
  assert.equal(unknown.status, 401);
  assert.equal((await unknown.json()).error, '手机号或密码错误');

  assert.equal((await makeClient(base1).login('12345', 'Passw0rd!')).status, 400);
  assert.equal((await makeClient(base1).login('13800000001', '')).status, 400);

  const c = makeClient(base1);
  const ok = await c.login('+86 138-0000-0001', 'Passw0rd!');
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.equal(data.user.id, aliceId);
  assert.equal(data.user.phone, '13800000001');
  assert.equal(data.user.status, 'pending'); // 待审批也能登录查看状态页
  assert.ok(data.user.lastLoginAt);
  assert.equal(c.cookies.has('sid'), true);

  const me = await c.json('/api/me');
  assert.equal(me.res.status, 200);
  assert.equal(me.data.user.id, aliceId);
  assert.ok(me.data.user.lastLoginAt);
});

await test('密码以 scrypt 哈希存储于数据库，接口不返回密码或哈希', async () => {
  const inspect = new DatabaseSync(path.join(DATA1, 'app.db'), { readOnly: true });
  try {
    const row = inspect.prepare('SELECT phone, password_hash FROM users WHERE phone = ?').get('13800000001');
    assert.ok(row);
    assert.match(row.password_hash, /^scrypt\$16384\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
    assert.equal(row.password_hash.includes('Passw0rd!'), false);
    assert.equal(inspect.prepare('SELECT COUNT(*) AS c FROM users WHERE phone = ?').get('13999999999').c, 0);
  } finally {
    inspect.close();
  }

  const me = await alice.json('/api/me');
  const meText = JSON.stringify(me.data.user);
  assert.equal(meText.includes('password'), false);
  assert.equal(meText.includes('Passw0rd!'), false);
  assert.equal(meText.includes('scrypt$'), false);

  const list = await admin.json('/api/admin/users?status=all');
  const listText = JSON.stringify(list.data);
  assert.equal(listText.includes('password'), false);
  assert.equal(listText.includes('scrypt$'), false);
  assert.equal(list.data.users.every((u) => !('openid' in u)), true);
});

await test('管理员审批面板：列表展示姓名与手机号、支持搜索，不能修改管理员账号状态', async () => {
  const { res, data } = await admin.json('/api/admin/users?status=pending');
  assert.equal(res.status, 200);
  assert.equal(data.users.length, 1);
  const u = data.users[0];
  assert.equal(u.realName, '张三');
  assert.equal(u.phone, '13800000001');
  assert.equal(u.status, 'pending');
  assert.equal(u.fileCount, 0);
  assert.equal('openid' in u, false);

  const byName = await admin.json('/api/admin/users?status=all&q=' + encodeURIComponent('张三'));
  assert.equal(byName.data.users.length, 1);
  const byPhone = await admin.json('/api/admin/users?status=all&q=13800000001');
  assert.equal(byPhone.data.users.length, 1);
  // LIKE 通配符被转义，不会匹配全部用户
  const wildcard = await admin.json('/api/admin/users?status=all&q=' + encodeURIComponent('%'));
  assert.equal(wildcard.data.users.length, 0);

  const overview = await admin.json('/api/admin/overview');
  assert.equal(overview.data.overview.pending, 1);
  assert.equal(overview.data.overview.approved, 1);
  assert.equal(overview.data.overview.totalUsers, 2);
  assert.equal(overview.data.overview.totalFiles, 0);
  assert.equal(overview.data.overview.totalBytes, 0);

  const self = await admin.adminSetStatus(adminId, 'disabled');
  assert.equal(self.status, 400);
  assert.match((await self.json()).error, /不能修改自己的账号状态/);
});

await test('管理员审批通过 alice 后立即可用', async () => {
  const r = await admin.adminSetStatus(aliceId, 'approved');
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.user.status, 'approved');
  assert.equal(body.user.phone, '13800000001');

  const { data } = await alice.json('/api/me');
  assert.equal(data.user.status, 'approved');
  const pendingAfter = await admin.json('/api/me');
  assert.equal(pendingAfter.data.user.pendingCount, 0);

  const files = await alice.json('/api/files');
  assert.equal(files.res.status, 200);
  assert.equal(files.data.count, 0);
});

await test('alice 上传中文文件名与二进制文件', async () => {
  const contentA = Buffer.from('第一行内容 hello world\n第二行\n', 'utf8');
  const resA = await alice.upload('测试文档 报告.txt', contentA, 'text/plain');
  assert.equal(resA.status, 201);
  const dataA = await resA.json();
  aliceFileA = dataA.file;
  assert.equal(aliceFileA.name, '测试文档 报告.txt');
  assert.equal(aliceFileA.size, contentA.length);
  assert.equal(aliceFileA.mime, 'text/plain');
  aliceFileA._content = contentA;

  const contentB = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 251));
  const resB = await alice.upload('photo (1).png', contentB, 'image/png');
  assert.equal(resB.status, 201);
  const dataB = await resB.json();
  aliceFileB = dataB.file;
  assert.equal(aliceFileB.name, 'photo (1).png');
  aliceFileB._content = contentB;

  const list = await alice.json('/api/files');
  assert.equal(list.data.count, 2);
  assert.equal(list.data.totalBytes, contentA.length + contentB.length);
  const paged = await alice.json('/api/files?limit=1&offset=1');
  assert.equal(paged.res.status, 200);
  assert.equal(paged.data.files.length, 1);
  assert.equal((await alice.json('/api/files?limit=501')).res.status, 400);

  const dlA = await alice.get(`/api/files/${aliceFileA.id}/download`);
  assert.equal(dlA.status, 200);
  assert.equal(dlA.headers.get('content-type'), 'application/octet-stream');
  assert.match(dlA.headers.get('content-disposition'), /attachment;/);
  assert.match(dlA.headers.get('content-disposition'), /filename\*=UTF-8''/);
  assert.deepEqual(Buffer.from(await dlA.arrayBuffer()), contentA);

  const dlB = await alice.get(`/api/files/${aliceFileB.id}/download`);
  assert.equal(dlB.status, 200);
  assert.deepEqual(Buffer.from(await dlB.arrayBuffer()), contentB);
  assert.match(dlB.headers.get('content-disposition'), /filename="photo \(1\)\.png"/);
});

await test('bob 注册并经审批后：看不到、下载/删除不了 alice 的文件；管理员同样只能看自己的文件', async () => {
  const reg = await bob.register('李四', '13800000002', 'Bob@123456');
  assert.equal(reg.status, 201);
  const regBody = await reg.json();
  bobId = regBody.user.id;
  assert.equal(regBody.user.status, 'pending');
  const pending = await admin.json('/api/me');
  assert.equal(pending.data.user.pendingCount, 1);

  const approved = await admin.adminSetStatus(bobId, 'approved');
  assert.equal(approved.status, 200);
  const me = await bob.json('/api/me');
  assert.equal(me.data.user.status, 'approved');

  const list = await bob.json('/api/files');
  assert.equal(list.data.count, 0);
  const dl = await bob.get(`/api/files/${aliceFileA.id}/download`);
  assert.equal(dl.status, 404);
  const del = await bob.request(`/api/files/${aliceFileA.id}`, {
    method: 'DELETE',
    headers: { 'X-Requested-With': 'jobweb' },
  });
  assert.equal(del.status, 404);

  // alice 文件仍然存在且可下载
  const still = await alice.get(`/api/files/${aliceFileA.id}/download`);
  assert.equal(still.status, 200);
  assert.deepEqual(Buffer.from(await still.arrayBuffer()), aliceFileA._content);

  const up = await bob.upload('bob-notes.md', Buffer.from('# bob\n'), 'text/markdown');
  assert.equal(up.status, 201);
  bobFile = (await up.json()).file;
  const list2 = await bob.json('/api/files');
  assert.equal(list2.data.count, 1);
  assert.equal(list2.data.files[0].name, 'bob-notes.md');

  const adminList = await admin.json('/api/files');
  assert.equal(adminList.data.count, 0);
  const adminDl = await admin.get(`/api/files/${aliceFileA.id}/download`);
  assert.equal(adminDl.status, 404);
});

await test('普通用户不能调用管理员接口', async () => {
  const r1 = await alice.json('/api/admin/users?status=all');
  assert.equal(r1.res.status, 403);
  const r2 = await alice.adminSetStatus(bobId, 'disabled');
  assert.equal(r2.status, 403);
  const r3 = await alice.json('/api/admin/overview');
  assert.equal(r3.res.status, 403);
});

await test('上传校验：空文件 400、缺文件名 400、超过大小限制 413', async () => {
  const empty = await alice.upload('empty.txt', Buffer.alloc(0));
  assert.equal(empty.status, 400);

  const noName = await alice.request('/api/files', {
    method: 'POST',
    headers: { 'X-Requested-With': 'jobweb' },
    body: Buffer.from('abc'),
  });
  assert.equal(noName.status, 400);

  const big = Buffer.alloc(1024 * 1024 + 4096, 7);
  let tooBig;
  try {
    tooBig = await alice.upload('big.bin', big);
  } catch (_) {
    tooBig = { status: 413 };
  }
  assert.equal(tooBig.status, 413);

  const list = await alice.json('/api/files');
  assert.equal(list.data.count, 2);
});

await test('磁盘上没有残留的上传临时文件或孤儿文件', async () => {
  const uploadDir = path.join(DATA1, 'uploads');
  const filesOnDisk = [];
  for (const dir of fs.readdirSync(uploadDir)) {
    for (const f of fs.readdirSync(path.join(uploadDir, dir))) {
      filesOnDisk.push(dir + '/' + f);
    }
  }
  assert.equal(filesOnDisk.length, 3, '应恰好存在 3 个物理文件：' + filesOnDisk.join(', '));
  assert.equal(filesOnDisk.some((f) => f.endsWith('.part')), false);
});

await test('文件名清洗：路径穿越与特殊字符不会逃逸上传目录', async () => {
  const res = await bob.upload('../../evil<script>.sh', Buffer.from('echo 1'));
  assert.equal(res.status, 201);
  const f = (await res.json()).file;
  assert.equal(f.name.includes('/'), false);
  assert.equal(f.name.includes('\\'), false);

  const dl = await bob.get(`/api/files/${f.id}/download`);
  assert.equal(dl.status, 200);
  const cd = dl.headers.get('content-disposition') || '';
  assert.equal(/filename\*?="?[^;]*\.\.[\\/]/.test(cd), false);
  await dl.arrayBuffer();

  const bobDir = path.join(DATA1, 'uploads', String(bobId));
  assert.equal(fs.readdirSync(bobDir).length, 2);
  const del = await bob.request(`/api/files/${f.id}`, {
    method: 'DELETE',
    headers: { 'X-Requested-With': 'jobweb' },
  });
  assert.equal(del.status, 200);
  assert.equal(fs.readdirSync(bobDir).length, 1);
});

await test('非法文件 ID 返回 400，不存在的返回 404', async () => {
  assert.equal((await alice.get('/api/files/abc/download')).status, 400);
  assert.equal((await alice.get('/api/files/999999/download')).status, 404);
  assert.equal(
    (
      await alice.request('/api/files/999999', {
        method: 'DELETE',
        headers: { 'X-Requested-With': 'jobweb' },
      })
    ).status,
    404
  );
});

await test('删除自己的文件后列表、下载、磁盘文件同步消失', async () => {
  const res = await bob.request(`/api/files/${bobFile.id}`, {
    method: 'DELETE',
    headers: { 'X-Requested-With': 'jobweb' },
  });
  assert.equal(res.status, 200);
  const list = await bob.json('/api/files');
  assert.equal(list.data.count, 0);
  assert.equal((await bob.get(`/api/files/${bobFile.id}/download`)).status, 404);
  const bobDir = path.join(DATA1, 'uploads', String(bobId));
  assert.equal(fs.readdirSync(bobDir).length, 0);
});

await test('拒绝 / 停用立即生效，恢复后文件仍在；状态筛选与搜索正确', async () => {
  const regCarol = await carol.register('卡罗尔', '13800000003', 'Carol@123456');
  assert.equal(regCarol.status, 201);
  carolId = (await regCarol.json()).user.id;

  const reject = await admin.adminSetStatus(carolId, 'rejected');
  assert.equal(reject.status, 200);
  const carolMe = await carol.json('/api/me');
  assert.equal(carolMe.data.user.status, 'rejected');
  const carolFiles = await carol.json('/api/files');
  assert.equal(carolFiles.res.status, 403);
  assert.equal(carolFiles.data.code, 'rejected');

  const disable = await admin.adminSetStatus(aliceId, 'disabled');
  assert.equal(disable.status, 200);
  const f2 = await alice.json('/api/files');
  assert.equal(f2.res.status, 403);
  assert.equal(f2.data.code, 'disabled');
  const dl = await alice.get(`/api/files/${aliceFileA.id}/download`);
  assert.equal(dl.status, 403);

  const restore = await admin.adminSetStatus(aliceId, 'approved');
  assert.equal(restore.status, 200);
  const f3 = await alice.json('/api/files');
  assert.equal(f3.res.status, 200);
  assert.equal(f3.data.count, 2);

  const rejected = await admin.json('/api/admin/users?status=rejected');
  assert.equal(rejected.data.users.length, 1);
  assert.equal(rejected.data.users[0].phone, '13800000003');
  assert.equal(rejected.data.users[0].realName, '卡罗尔');
  const searchName = await admin.json('/api/admin/users?status=all&q=' + encodeURIComponent('卡罗尔'));
  assert.equal(searchName.data.users.length, 1);
  const searchPhone = await admin.json('/api/admin/users?status=all&q=13800000003');
  assert.equal(searchPhone.data.users.length, 1);
});

let aliceFolderId = 0;
let aliceFolder2Id = 0;
let bobFolderId = 0;
let aliceFolderFiles = [];
const aliceUploadDir = () => path.join(DATA1, 'uploads', String(aliceId));
const countDisk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).length : 0);
const postJson = (client, p, body) =>
  client.request(p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'jobweb' },
    body: JSON.stringify(body),
  });
const patchJson = (client, p, body) =>
  client.request(p, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'jobweb' },
    body: JSON.stringify(body),
  });
const deleteReq = (client, p) => client.request(p, { method: 'DELETE', headers: { 'X-Requested-With': 'jobweb' } });

await test('页面访问控制：待审批/被拒绝显示门禁页，普通用户访问 /admin 被重定向，退出后旧会话失效', async () => {
  for (const c of [alice, carol]) {
    const home = await c.get('/');
    assert.equal(home.status, 200);
    assert.ok((await home.text()).includes('viewGate'));
  }
  const aliceAdmin = await alice.get('/admin');
  assert.equal(aliceAdmin.status, 302);
  assert.equal(location(aliceAdmin), '/');
  const adminPage = await admin.get('/admin');
  assert.equal(adminPage.status, 200);

  // 退出登录后服务端会话被删除，重放旧 Cookie 也无效
  const oldSid = alice.cookies.get('sid');
  const out = await alice.logout();
  assert.equal(out.status, 200);
  assert.equal(alice.cookies.has('sid'), false);
  assert.equal((await alice.json('/api/me')).res.status, 401);
  const replay = await fetch(base1 + '/api/me', { headers: { Cookie: `sid=${oldSid}` } });
  assert.equal(replay.status, 401);

  // 重新登录后恢复可用，继续后续文件夹测试
  const again = await alice.login('13800000001', 'Passw0rd!');
  assert.equal(again.status, 200);
  assert.equal((await again.json()).user.status, 'approved');
});

await test('文件夹：创建成功、重名 / 非法名称校验、列表仅自己可见', async () => {
  const r1 = await postJson(alice, '/api/folders', { name: '  项目资料  ' });
  assert.equal(r1.status, 201);
  const d1 = await r1.json();
  assert.equal(d1.folder.name, '项目资料');
  assert.equal(d1.folder.fileCount, 0);
  aliceFolderId = d1.folder.id;

  assert.equal((await postJson(alice, '/api/folders', { name: '项目资料' })).status, 409);
  assert.equal((await postJson(alice, '/api/folders', { name: ' 项目资料 ' })).status, 409);
  assert.equal((await postJson(alice, '/api/folders', { name: 'Docs' })).status, 201);
  assert.equal((await postJson(alice, '/api/folders', { name: 'docs' })).status, 409);

  for (const bad of ['', '   ', '.', '..', 'a/b', 'a\\b', 'a:b', 'a?b', 'x'.repeat(41)]) {
    const res = await postJson(alice, '/api/folders', { name: bad });
    assert.equal(res.status, 400, '应拒绝名称: ' + JSON.stringify(bad));
  }
  const noCsrf = await alice.request('/api/folders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'csrf' }),
  });
  assert.equal(noCsrf.status, 403);

  const bobList0 = await bob.json('/api/folders');
  assert.equal(bobList0.data.count, 0);
  const rb = await postJson(bob, '/api/folders', { name: 'bob的文件' });
  assert.equal(rb.status, 201);
  bobFolderId = (await rb.json()).folder.id;

  const aliceList = await alice.json('/api/folders');
  assert.equal(aliceList.data.count, 2);
  assert.deepEqual(
    aliceList.data.folders.map((f) => f.name),
    ['项目资料', 'Docs']
  );
});

await test('上传压缩包、文档、图片、视频到指定文件夹，根目录文件不受影响', async () => {
  const uploads = [
    { name: '资料包.zip', mime: 'application/zip', content: Buffer.from('PK\x03\x04fake-zip') },
    {
      name: '项目报告.docx',
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      content: Buffer.from('fake-docx-content'),
    },
    { name: '现场照片.png', mime: 'image/png', content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]) },
    { name: '演示视频.mp4', mime: 'video/mp4', content: Buffer.from('fake-mp4-data') },
  ];
  for (const u of uploads) {
    const res = await alice.upload(u.name, u.content, u.mime, { 'X-Folder-Id': String(aliceFolderId) });
    assert.equal(res.status, 201, '上传失败: ' + u.name);
    const d = await res.json();
    assert.equal(d.file.folderId, aliceFolderId);
    assert.equal(d.file.folderName, '项目资料');
    assert.equal(d.file.mime, u.mime);
    aliceFolderFiles.push({ ...d.file, content: u.content });
  }
  const dl = await alice.get(`/api/files/${aliceFolderFiles[3].id}/download`);
  assert.equal(dl.status, 200);
  assert.deepEqual(Buffer.from(await dl.arrayBuffer()), aliceFolderFiles[3].content);

  const rootUp = await alice.upload('根目录说明.txt', Buffer.from('root file'), 'text/plain');
  assert.equal(rootUp.status, 201);
  const rootFile = (await rootUp.json()).file;
  assert.equal(rootFile.folderId, null);
  assert.equal(rootFile.folderName, '');

  const folders = await alice.json('/api/folders');
  const fo = folders.data.folders.find((f) => f.id === aliceFolderId);
  assert.equal(fo.fileCount, 4);
  assert.equal(
    fo.fileBytes,
    uploads.reduce((s, u) => s + u.content.length, 0)
  );

  const list = await alice.json('/api/files');
  assert.equal(list.data.count, 7);
  assert.equal(list.data.files.filter((f) => f.folderId === aliceFolderId).length, 4);
  assert.equal(list.data.files.filter((f) => f.folderId == null).length, 3);

  assert.equal(
    (await alice.upload('x.txt', Buffer.from('x'), 'text/plain', { 'X-Folder-Id': '999999' })).status,
    404
  );
  assert.equal((await alice.upload('x.txt', Buffer.from('x'), 'text/plain', { 'X-Folder-Id': 'abc' })).status, 400);
  assert.equal(
    (await alice.upload('x.txt', Buffer.from('x'), 'text/plain', { 'X-Folder-Id': String(bobFolderId) })).status,
    404
  );
  assert.equal(countDisk(aliceUploadDir()), 7);
});

await test('文件移动：移入文件夹、移回根目录、越权与参数校验', async () => {
  const patch = await patchJson(alice, `/api/files/${aliceFileA.id}`, { folderId: aliceFolderId });
  assert.equal(patch.status, 200);
  const moved = (await patch.json()).file;
  assert.equal(moved.folderId, aliceFolderId);
  assert.equal(moved.folderName, '项目资料');

  const back = await patchJson(alice, `/api/files/${aliceFileA.id}`, { folderId: null });
  assert.equal(back.status, 200);
  assert.equal((await back.json()).file.folderId, null);

  assert.equal((await patchJson(alice, `/api/files/${aliceFileA.id}`, {})).status, 400);
  assert.equal((await patchJson(alice, `/api/files/${aliceFileA.id}`, { folderId: 'abc' })).status, 400);
  assert.equal((await patchJson(alice, `/api/files/${aliceFileA.id}`, { folderId: 999999 })).status, 404);
  assert.equal((await patchJson(alice, `/api/files/${aliceFileA.id}`, { folderId: bobFolderId })).status, 404);

  const steal = await patchJson(bob, `/api/files/${aliceFileA.id}`, { folderId: bobFolderId });
  assert.equal(steal.status, 404);
  const still = await alice.json('/api/files');
  assert.equal(still.data.files.find((f) => f.id === aliceFileA.id).folderId, null);

  const bobUp = await bob.upload('bob-doc.pdf', Buffer.from('%PDF-1.4 bob'), 'application/pdf', {
    'X-Folder-Id': String(bobFolderId),
  });
  assert.equal(bobUp.status, 201);
  const bobFolderFile = (await bobUp.json()).file;
  assert.equal(bobFolderFile.folderId, bobFolderId);
  const crossMove = await patchJson(bob, `/api/files/${bobFolderFile.id}`, { folderId: aliceFolderId });
  assert.equal(crossMove.status, 404);

  const bobFolders = await bob.json('/api/folders');
  assert.equal(bobFolders.data.folders[0].fileCount, 1);
});

await test('删除文件夹：连同其中文件一并删除、磁盘同步清理、不影响其他文件夹与根目录', async () => {
  const r2 = await postJson(alice, '/api/folders', { name: '临时' });
  assert.equal(r2.status, 201);
  aliceFolder2Id = (await r2.json()).folder.id;
  const tmpUp = await alice.upload('临时文件.txt', Buffer.from('tmp'), 'text/plain', {
    'X-Folder-Id': String(aliceFolder2Id),
  });
  assert.equal(tmpUp.status, 201);
  assert.equal(countDisk(aliceUploadDir()), 8);

  assert.equal((await deleteReq(bob, `/api/folders/${aliceFolderId}`)).status, 404);
  assert.equal((await deleteReq(alice, '/api/folders/abc')).status, 400);
  assert.equal((await deleteReq(alice, '/api/folders/999999')).status, 404);

  const del = await deleteReq(alice, `/api/folders/${aliceFolderId}`);
  assert.equal(del.status, 200);
  assert.equal((await del.json()).deletedFiles, 4);

  const list = await alice.json('/api/files');
  assert.equal(list.data.count, 4);
  assert.equal(list.data.files.some((f) => f.folderId === aliceFolderId), false);

  const folders = await alice.json('/api/folders');
  assert.equal(folders.data.folders.some((f) => f.id === aliceFolderId), false);
  assert.equal(folders.data.folders.find((f) => f.id === aliceFolder2Id).fileCount, 1);

  assert.equal((await alice.get(`/api/files/${aliceFolderFiles[0].id}/download`)).status, 404);
  assert.equal(countDisk(aliceUploadDir()), 4);
  assert.equal(fs.readdirSync(aliceUploadDir()).some((n) => n.endsWith('.part')), false);

  const rootDl = await alice.get(`/api/files/${aliceFileB.id}/download`);
  assert.equal(rootDl.status, 200);
  await rootDl.arrayBuffer();
});

await test('登录失败限流：连续 8 次失败后即使密码正确也返回 429，其他手机号不受影响', async () => {
  const c = makeClient(base1);
  for (let i = 0; i < 8; i++) {
    const r = await c.login('13900000099', 'WrongPass' + i);
    assert.equal(r.status, 401, '第 ' + (i + 1) + ' 次应返回 401');
  }
  const locked = await c.login('13900000099', 'WrongPass9');
  assert.equal(locked.status, 429);
  assert.match((await locked.json()).error, /登录失败次数过多/);
  const other = await makeClient(base1).login('13800000001', 'Passw0rd!');
  assert.equal(other.status, 200);
});

await test('单手机号全局登录限流：更换 IP 爆破同一手机号达到 20 次后同样返回 429', async () => {
  for (let i = 0; i < 20; i++) {
    const r = await makeClient(base1).request('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'jobweb',
        'X-Forwarded-For': `203.0.113.${i + 1}`,
      },
      body: JSON.stringify({ phone: '13911112222', password: 'WrongPass' + i }),
    });
    assert.equal(r.status, 401);
  }
  const locked = await makeClient(base1).request('/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'jobweb',
      'X-Forwarded-For': '203.0.113.200',
    },
    body: JSON.stringify({ phone: '13911112222', password: 'CorrectPass1' }),
  });
  assert.equal(locked.status, 429);
});

/* ============================== 场景二：旧库自动迁移 ============================== */

console.log('\n场景二：旧版微信账号数据库（无 password_hash）启动时自动迁移');

const PORT3 = await getFreePort();
const DATA3 = path.join(TMP_ROOT, 'data3');
await fsp.mkdir(path.join(DATA3, 'uploads'), { recursive: true });
{
  const legacy = new DatabaseSync(path.join(DATA3, 'app.db'));
  const now = new Date().toISOString();
  legacy.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      openid TEXT NOT NULL UNIQUE,
      unionid TEXT NOT NULL DEFAULT '',
      nickname TEXT NOT NULL DEFAULT '',
      avatar TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      last_login_at TEXT,
      reviewed_at TEXT,
      reviewed_by INTEGER,
      real_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      registered_at TEXT
    );
    CREATE UNIQUE INDEX idx_users_phone ON users(phone) WHERE phone <> '';
    CREATE TABLE folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX idx_folders_user_name ON folders(user_id, name COLLATE NOCASE);
    CREATE TABLE files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      folder_id INTEGER REFERENCES folders(id) ON DELETE CASCADE,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime TEXT NOT NULL DEFAULT 'application/octet-stream',
      size INTEGER NOT NULL DEFAULT 0,
      sha256 TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT ''
    );
  `);
  legacy
    .prepare(
      `INSERT INTO users (id, openid, unionid, nickname, avatar, status, is_admin, created_at, last_login_at, reviewed_at, reviewed_by, real_name, phone, registered_at)
       VALUES (5, 'wx_openid_legacy', 'union_legacy', '老微信用户', '', 'approved', 1, ?, ?, NULL, NULL, '老用户', '13800000007', ?)`
    )
    .run(now, now, now);
  legacy
    .prepare("INSERT INTO users (id, openid, unionid, nickname, avatar, status, is_admin, created_at, real_name, phone) VALUES (6, 'dev:admin', '', 'admin', '', 'approved', 1, ?, '', '')")
    .run(now);
  legacy.prepare("INSERT INTO folders (id, user_id, name, created_at) VALUES (1, 5, '旧文件夹', ?)").run(now);
  legacy
    .prepare(
      "INSERT INTO files (id, user_id, folder_id, original_name, stored_name, mime, size, sha256, created_at) VALUES (1, 5, 1, 'legacy.txt', 'legacy-stored-file', 'text/plain', 3, '', ?)"
    )
    .run(now);
  legacy.close();
  await fsp.mkdir(path.join(DATA3, 'uploads', '5'), { recursive: true });
  await fsp.writeFile(path.join(DATA3, 'uploads', '5', 'legacy-stored-file'), 'old');
}

const srv3 = await startServer({ DATA_DIR: DATA3 }, PORT3);
const base3 = srv3.base;

await test('旧库启动自动迁移：重建 users 表保留资料 / 文件，未绑定手机号的老账号被清理', async () => {
  const server = makeClient(base3);
  const login = await server.get('/login');
  assert.equal(login.status, 200);

  const inspect = new DatabaseSync(path.join(DATA3, 'app.db'), { readOnly: true });
  try {
    const cols = inspect.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
    assert.ok(cols.includes('password_hash'));
    assert.equal(cols.includes('openid'), false);
    const users = inspect.prepare('SELECT id, phone, real_name, status, is_admin, password_hash FROM users ORDER BY id').all();
    assert.equal(users.length, 1);
    assert.equal(users[0].id, 5);
    assert.equal(users[0].phone, '13800000007');
    assert.equal(users[0].real_name, '老用户');
    assert.equal(users[0].status, 'approved');
    assert.equal(users[0].is_admin, 1);
    assert.equal(users[0].password_hash, '');
    assert.equal(inspect.prepare('SELECT COUNT(*) AS c FROM files').get().c, 1);
    assert.equal(inspect.prepare('SELECT COUNT(*) AS c FROM folders').get().c, 1);
  } finally {
    inspect.close();
  }
});

await test('旧账号用手机号注册即可补充密码，保留审批状态、管理员权限与原有文件', async () => {
  const legacyUser = makeClient(base3);
  const reg = await legacyUser.register('老用户', '13800000007', 'Legacy@123456');
  assert.equal(reg.status, 201);
  const body = await reg.json();
  assert.equal(body.user.id, 5);
  assert.equal(body.user.status, 'approved');
  assert.equal(body.user.isAdmin, true);
  assert.equal(body.user.phone, '13800000007');

  // 之后可以正常用手机号 + 密码登录
  const relogin = makeClient(base3);
  const login = await relogin.login('13800000007', 'Legacy@123456');
  assert.equal(login.status, 200);
  assert.equal((await login.json()).user.id, 5);

  const files = await legacyUser.json('/api/files');
  assert.equal(files.res.status, 200);
  assert.equal(files.data.count, 1);
  assert.equal(files.data.files[0].name, 'legacy.txt');
  const dl = await legacyUser.get('/api/files/1/download');
  assert.equal(dl.status, 200);
  assert.equal(Buffer.from(await dl.arrayBuffer()).toString('utf8'), 'old');
  const folders = await legacyUser.json('/api/folders');
  assert.equal(folders.data.count, 1);
  assert.equal(folders.data.folders[0].name, '旧文件夹');

  // 旧账号升级后仍可作为管理员审批新注册用户
  const newbie = makeClient(base3);
  const newReg = await newbie.register('新用户', '13800000008', 'Newbie@123');
  assert.equal(newReg.status, 201);
  const newId = (await newReg.json()).user.id;
  assert.equal((await newbie.json('/api/files')).res.status, 403);
  const approve = await legacyUser.adminSetStatus(newId, 'approved');
  assert.equal(approve.status, 200);
  assert.equal((await newbie.json('/api/files')).res.status, 200);
});

/* ============================== 收尾 ============================== */

await stopAll();
await fsp.rm(TMP_ROOT, { recursive: true, force: true }).catch(() => {});

console.log(`\n共 ${passed + failed} 项：通过 ${passed}，失败 ${failed}`);
process.exit(failed ? 1 : 0);
