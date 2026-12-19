'use strict';

/**
 * 端到端测试：不依赖任何测试框架，直接启动真实服务进程并用 fetch 模拟浏览器。
 * 运行：npm test
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
      WECHAT_APPID: '',
      WECHAT_SECRET: '',
      WECHAT_MP_APPID: '',
      WECHAT_MP_SECRET: '',
      WECHAT_QR_APPID: '',
      WECHAT_QR_SECRET: '',
      ADMIN_OPENIDS: '',
      DEV_LOGIN: '',
      WECHAT_MODE: '',
      WECHAT_OPEN_BASE: '',
      WECHAT_API_BASE: '',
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
    devLogin: (username) =>
      request('/auth/dev-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'jobweb' },
        body: JSON.stringify({ username }),
      }),
    register: (realName, phone) =>
      request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'jobweb' },
        body: JSON.stringify({ realName, phone }),
      }),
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
    adminSetStatus: (id, status) =>
      request(`/api/admin/users/${id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'jobweb' },
        body: JSON.stringify({ status }),
      }),
  };
}

function location(res) {
  return res.headers.get('location') || '';
}

function jsonResponse(res, obj, status = 200) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}

/* ============================== 场景一：开发调试模式 ============================== */

const PORT1 = 3901;
const DATA1 = path.join(TMP_ROOT, 'data1');
const srv1 = await startServer(
  {
    DATA_DIR: DATA1,
    MAX_FILE_SIZE_MB: '1',
    SESSION_DAYS: '7',
  },
  PORT1
);
const base1 = srv1.base;

console.log('\n场景一：开发调试模式（审批 + 文件隔离 + 上传下载）');

const anon = makeClient(base1);
const alice = makeClient(base1);
const admin = makeClient(base1);
const bob = makeClient(base1);
const carol = makeClient(base1);
const dave = makeClient(base1);

let aliceId = 0;
let adminId = 0;
let bobId = 0;
let carolId = 0;
let daveId = 0;
let aliceFileA = null;
let aliceFileB = null;
let bobFile = null;

await test('未登录：/ 与 /register 重定向到 /login，登录页展示微信扫码与快捷登录', async () => {
  const r1 = await anon.get('/');
  assert.equal(r1.status, 302);
  assert.equal(location(r1), '/login');
  const r1b = await anon.get('/register');
  assert.equal(r1b.status, 302);
  assert.equal(location(r1b), '/login');
  const r2 = await anon.get('/api/me');
  assert.equal(r2.status, 401);
  const r3 = await anon.get('/login');
  assert.equal(r3.status, 200);
  const html = await r3.text();
  assert.ok(html.includes('扫码登录'));
  assert.ok(html.includes('快捷登录'));
  assert.ok(html.includes('微信扫码登录'));
  assert.ok(html.includes('微信快捷登录'));
  assert.ok(html.includes('/auth/wechat?mode=qr'));
  assert.ok(html.includes('/auth/wechat?mode=mp'));
  // 开发调试登录默认隐藏，只有 DEV_LOGIN 开启且带 ?dev=1 才显示
  assert.ok(html.includes('id="devBox" class="hidden"'));
  const r4 = await anon.get('/api/files');
  assert.equal(r4.status, 401);
});

await test('/api/auth/config 公开返回登录配置', async () => {
  const { res, data } = await anon.json('/api/auth/config');
  assert.equal(res.status, 200);
  assert.equal(data.devLogin, true);
  assert.equal(data.wechatEnabled, false);
  assert.equal(data.wechatQrEnabled, false);
  assert.equal(data.wechatMpEnabled, false);
  assert.equal(data.maxFileSizeMB, 1);
});

await test('未配置微信登录参数时，发起微信登录会回到登录页并提示', async () => {
  const r1 = await anon.get('/auth/wechat');
  assert.equal(r1.status, 302);
  assert.ok(location(r1).startsWith('/login?error='));
  assert.match(decodeURIComponent(location(r1).split('error=')[1]), /尚未配置微信登录参数/);
  const r2 = await anon.get('/auth/wechat?mode=mp');
  assert.equal(r2.status, 302);
  assert.match(decodeURIComponent(location(r2).split('error=')[1]), /尚未配置微信登录参数/);
});

await test('写接口缺少 X-Requested-With 时返回 403（CSRF 防护）', async () => {
  const res = await anon.request('/auth/dev-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'hacker' }),
  });
  assert.equal(res.status, 403);
});

await test('新用户 alice 登录后未绑定账号：跳转注册页，文件接口全部 403', async () => {
  const res = await alice.devLogin('alice');
  assert.equal(res.status, 200);
  const loginBody = await res.json();
  assert.equal(loginBody.user.registered, false);
  assert.equal(loginBody.user.status, 'pending');
  assert.equal(alice.cookies.has('sid'), true);
  const me = await alice.json('/api/me');
  assert.equal(me.data.user.status, 'pending');
  assert.equal(me.data.user.registered, false);
  assert.equal(me.data.user.realName, '');
  assert.equal(me.data.user.isAdmin, false);
  aliceId = me.data.user.id;

  const home = await alice.get('/');
  assert.equal(home.status, 302);
  assert.equal(location(home), '/register');
  const regPage = await alice.get('/register');
  assert.equal(regPage.status, 200);
  const html = await regPage.text();
  assert.ok(html.includes('绑定账号'));
  assert.ok(html.includes('realNameInput'));
  assert.ok(html.includes('phoneInput'));
  const loginPage = await alice.get('/login');
  assert.equal(loginPage.status, 302);
  assert.equal(location(loginPage), '/register');

  const list = await alice.json('/api/files');
  assert.equal(list.res.status, 403);
  assert.equal(list.data.code, 'pending');
  const up = await alice.upload('a.txt', Buffer.from('hi'));
  assert.equal(up.status, 403);
  const dl = await alice.get('/api/files/1/download');
  assert.equal(dl.status, 403);
  const ad = await alice.json('/api/admin/users');
  assert.equal(ad.res.status, 403);
});

await test('注册绑定校验：非法姓名 / 手机号 400、提交后待审批、重复提交 409、手机号唯一', async () => {
  const noCsrf = await alice.request('/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ realName: '张三', phone: '13800000001' }),
  });
  assert.equal(noCsrf.status, 403);

  for (const name of ['', '   ', '张三123', '<script>', 'x'.repeat(31)]) {
    const r = await alice.register(name, '13800000001');
    assert.equal(r.status, 400, '应拒绝姓名: ' + JSON.stringify(name));
  }
  for (const phone of ['', '12345', '12800000001', '1380000000', '138000000011', 'abcdefghijk', '1380000000a']) {
    const r = await alice.register('张三', phone);
    assert.equal(r.status, 400, '应拒绝手机号: ' + JSON.stringify(phone));
  }
  const anonReg = await anon.register('张三', '13800000001');
  assert.equal(anonReg.status, 401);

  // 合法姓名 + 手机号（允许带空格、+86 与短横线，服务端自动规范化）
  const ok = await alice.register('  张三  ', '+86 138-0000-0001');
  assert.equal(ok.status, 200);
  const okBody = await ok.json();
  assert.equal(okBody.user.realName, '张三');
  assert.equal(okBody.user.phone, '13800000001');
  assert.equal(okBody.user.registered, true);
  assert.equal(okBody.user.status, 'pending');
  assert.match(okBody.message, /等待管理员审批/);

  const me = await alice.json('/api/me');
  assert.equal(me.data.user.registered, true);
  assert.equal(me.data.user.status, 'pending');

  // 已绑定后不能重复提交；/register 跳回首页（待审批展示门禁页）
  const again = await alice.register('张三', '13800000002');
  assert.equal(again.status, 409);
  const reg = await alice.get('/register');
  assert.equal(reg.status, 302);
  assert.equal(location(reg), '/');
  const home = await alice.get('/');
  assert.equal(home.status, 200);
  assert.ok((await home.text()).includes('viewGate'));

  // 另一个微信账号使用相同手机号绑定 → 409；未完成绑定时不是有效注册用户
  const daveLogin = await dave.devLogin('dave');
  assert.equal(daveLogin.status, 200);
  const daveMe = await dave.json('/api/me');
  assert.equal(daveMe.data.user.registered, false);
  daveId = daveMe.data.user.id;
  const dup = await dave.register('戴夫', '13800000001');
  assert.equal(dup.status, 409);
  assert.match((await dup.json()).error, /该手机号已绑定其他微信账号/);
});

await test('非法用户名不能登录', async () => {
  const res = await makeClient(base1).devLogin('<script>');
  assert.equal(res.status, 400);
  const res2 = await makeClient(base1).devLogin('');
  assert.equal(res2.status, 400);
});

await test('admin 默认成为管理员，但同样需先绑定姓名和手机号', async () => {
  const res = await admin.devLogin('admin');
  assert.equal(res.status, 200);
  const loginBody = await res.json();
  assert.equal(loginBody.user.status, 'approved');
  assert.equal(loginBody.user.isAdmin, true);
  assert.equal(loginBody.user.registered, false);

  const beforeBind = await admin.get('/');
  assert.equal(beforeBind.status, 302);
  assert.equal(location(beforeBind), '/register');
  const me0 = await admin.json('/api/me');
  adminId = me0.data.user.id;

  // 未绑定的 dave 不出现在审批列表，也不能被直接审批通过
  const allBefore = await admin.json('/api/admin/users?status=all');
  assert.equal(allBefore.data.users.length, 1);
  assert.equal(allBefore.data.users[0].nickname, 'alice');
  const approveUnreg = await admin.adminSetStatus(daveId, 'approved');
  assert.equal(approveUnreg.status, 409);
  assert.match((await approveUnreg.json()).error, /尚未提交姓名和手机号/);

  const reg = await admin.register('管理员', '13800000000');
  assert.equal(reg.status, 200);
  const regBody = await reg.json();
  assert.equal(regBody.user.registered, true);
  assert.equal(regBody.user.status, 'approved');

  const { data } = await admin.json('/api/me');
  assert.equal(data.user.status, 'approved');
  assert.equal(data.user.isAdmin, true);
  assert.equal(data.user.registered, true);
  assert.equal(data.user.realName, '管理员');
  assert.equal(data.user.pendingCount, 1);

  const users = await admin.json('/api/admin/users?status=pending');
  assert.equal(users.res.status, 200);
  assert.equal(users.data.users.length, 1);
  assert.equal(users.data.users[0].nickname, 'alice');
  assert.equal(users.data.users[0].realName, '张三');
  assert.equal(users.data.users[0].phone, '13800000001');
  assert.equal(users.data.users[0].registered, true);
  assert.equal(users.data.users[0].fileCount, 0);

  const all = await admin.json('/api/admin/users?status=all');
  assert.equal(all.data.users.length, 2);
  assert.equal(all.data.users.some((u) => u.id === daveId), false);
  const overview = await admin.json('/api/admin/overview');
  assert.equal(overview.data.overview.pending, 1);
  assert.equal(overview.data.overview.approved, 1);
  assert.equal(overview.data.overview.totalUsers, 2);

  // 按姓名 / 手机号也能搜索
  const byName = await admin.json('/api/admin/users?status=all&q=' + encodeURIComponent('张三'));
  assert.equal(byName.data.users.length, 1);
  const byPhone = await admin.json('/api/admin/users?status=all&q=13800000001');
  assert.equal(byPhone.data.users.length, 1);
});

await test('管理员不能修改自己或管理员账号状态', async () => {
  const r1 = await admin.adminSetStatus(adminId, 'disabled');
  assert.equal(r1.status, 400);
  const overview = await admin.json('/api/admin/overview');
  assert.equal(overview.data.overview.approved, 1);
});

await test('管理员审批通过 alice 后立即可用', async () => {
  const r = await admin.adminSetStatus(aliceId, 'approved');
  assert.equal(r.status, 200);
  const { data } = await alice.json('/api/me');
  assert.equal(data.user.status, 'approved');
  const pendingAfter = await admin.json('/api/me');
  assert.equal(pendingAfter.data.user.pendingCount, 0);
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

  const contentB = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 251));
  const resB = await alice.upload('photo (1).png', contentB, 'image/png');
  assert.equal(resB.status, 201);
  const dataB = await resB.json();
  aliceFileB = dataB.file;
  assert.equal(dataB.file.name, 'photo (1).png');

  // 保留一份内容用于下载校验
  aliceFileA._content = contentA;
  aliceFileB._content = contentB;

  const list = await alice.json('/api/files');
  assert.equal(list.data.count, 2);
  assert.equal(list.data.totalBytes, contentA.length + contentB.length);
});

await test('alice 下载自己的文件：内容一致、文件名正确', async () => {
  const res = await alice.get(`/api/files/${aliceFileA.id}/download`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  assert.match(res.headers.get('content-disposition'), /attachment;/);
  assert.match(res.headers.get('content-disposition'), /filename\*=UTF-8''/);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.deepEqual(buf, aliceFileA._content);

  const res2 = await alice.get(`/api/files/${aliceFileB.id}/download`);
  const buf2 = Buffer.from(await res2.arrayBuffer());
  assert.deepEqual(buf2, aliceFileB._content);
  assert.match(res2.headers.get('content-disposition'), /filename="photo \(1\)\.png"/);
});

await test('bob 看不到也下载/删除不了 alice 的文件', async () => {
  await bob.devLogin('bob');
  const me = await bob.json('/api/me');
  bobId = me.data.user.id;
  assert.equal(me.data.user.status, 'pending');
  assert.equal(me.data.user.registered, false);

  // bob 需先绑定姓名与手机号，再由管理员审批通过
  const reg = await bob.register('李四', '13800000002');
  assert.equal(reg.status, 200);
  const regBody = await reg.json();
  assert.equal(regBody.user.registered, true);
  assert.equal(regBody.user.realName, '李四');
  assert.equal(regBody.user.phone, '13800000002');
  const pending = await admin.json('/api/me');
  assert.equal(pending.data.user.pendingCount, 1);

  const approved = await admin.adminSetStatus(bobId, 'approved');
  assert.equal(approved.status, 200);
  const me2 = await bob.json('/api/me');
  assert.equal(me2.data.user.status, 'approved');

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
  await still.arrayBuffer();

  // bob 上传自己的文件后，列表只有自己的
  const up = await bob.upload('bob-notes.md', Buffer.from('# bob\n'), 'text/markdown');
  assert.equal(up.status, 201);
  bobFile = (await up.json()).file;
  const list2 = await bob.json('/api/files');
  assert.equal(list2.data.count, 1);
  assert.equal(list2.data.files[0].name, 'bob-notes.md');

  // 管理员在文件接口里同样只能看到自己的文件
  const adminList = await admin.json('/api/files');
  assert.equal(adminList.data.count, 0);
  const adminDl = await admin.get(`/api/files/${aliceFileA.id}/download`);
  assert.equal(adminDl.status, 404);
});

await test('普通用户不能调用管理员接口', async () => {
  const r1 = await alice.json(`/api/admin/users?status=all`);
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
    // 服务端提前返回 413 并关闭连接时，客户端可能拿到连接重置，同样视为被拒绝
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

  // 物理文件一定在 uploads/<bobId>/ 目录内
  const bobDir = path.join(DATA1, 'uploads', String(bobId));
  const names = fs.readdirSync(bobDir);
  assert.equal(names.length, 2);
  // 清理这个额外文件
  const del = await bob.request(`/api/files/${f.id}`, {
    method: 'DELETE',
    headers: { 'X-Requested-With': 'jobweb' },
  });
  assert.equal(del.status, 200);
});

await test('非法文件 ID 返回 400，不存在的返回 404', async () => {
  const r1 = await alice.get('/api/files/abc/download');
  assert.equal(r1.status, 400);
  const r2 = await alice.get('/api/files/999999/download');
  assert.equal(r2.status, 404);
  const r3 = await alice.request('/api/files/999999', {
    method: 'DELETE',
    headers: { 'X-Requested-With': 'jobweb' },
  });
  assert.equal(r3.status, 404);
});

await test('删除自己的文件后列表、下载、磁盘文件同步消失', async () => {
  const res = await bob.request(`/api/files/${bobFile.id}`, {
    method: 'DELETE',
    headers: { 'X-Requested-With': 'jobweb' },
  });
  assert.equal(res.status, 200);
  const list = await bob.json('/api/files');
  assert.equal(list.data.count, 0);
  const dl = await bob.get(`/api/files/${bobFile.id}/download`);
  assert.equal(dl.status, 404);
  const bobDir = path.join(DATA1, 'uploads', String(bobId));
  assert.equal(fs.readdirSync(bobDir).length, 0);
});

await test('被拒绝的用户无法使用；被停用的用户立即失效，恢复后可用', async () => {
  await carol.devLogin('carol');
  const me = await carol.json('/api/me');
  carolId = me.data.user.id;
  assert.equal(me.data.user.registered, false);
  const regCarol = await carol.register('卡罗尔', '13800000003');
  assert.equal(regCarol.status, 200);
  assert.equal((await regCarol.json()).user.registered, true);
  const r = await admin.adminSetStatus(carolId, 'rejected');
  assert.equal(r.status, 200);
  const me2 = await carol.json('/api/me');
  assert.equal(me2.data.user.status, 'rejected');
  assert.equal(me2.data.user.realName, '卡罗尔');
  const f = await carol.json('/api/files');
  assert.equal(f.res.status, 403);
  assert.equal(f.data.code, 'rejected');

  // 停用 alice
  const d = await admin.adminSetStatus(aliceId, 'disabled');
  assert.equal(d.status, 200);
  const f2 = await alice.json('/api/files');
  assert.equal(f2.res.status, 403);
  assert.equal(f2.data.code, 'disabled');
  const dl = await alice.get(`/api/files/${aliceFileA.id}/download`);
  assert.equal(dl.status, 403);

  // 恢复 alice
  const r2 = await admin.adminSetStatus(aliceId, 'approved');
  assert.equal(r2.status, 200);
  const f3 = await alice.json('/api/files');
  assert.equal(f3.res.status, 200);
  assert.equal(f3.data.count, 2);

  // 审批面板状态筛选与搜索
  const rejected = await admin.json('/api/admin/users?status=rejected');
  assert.equal(rejected.data.users.length, 1);
  assert.equal(rejected.data.users[0].nickname, 'carol');
  const search = await admin.json('/api/admin/users?status=all&q=ali');
  assert.equal(search.data.users.length, 1);
  assert.equal(search.data.users[0].nickname, 'alice');
  const searchOpenid = await admin.json('/api/admin/users?status=all&q=dev%3Abob');
  assert.equal(searchOpenid.data.users.length, 1);
});

await test('页面访问控制：待审批只看到门禁页，普通用户访问 /admin 被重定向', async () => {
  const aliceHome = await alice.get('/');
  assert.equal(aliceHome.status, 200);
  assert.ok((await aliceHome.text()).includes('viewGate'));

  const aliceAdmin = await alice.get('/admin');
  assert.equal(aliceAdmin.status, 302);
  assert.equal(location(aliceAdmin), '/');

  const adminPage = await admin.get('/admin');
  assert.equal(adminPage.status, 200);

  const carolPage = await carol.get('/');
  assert.equal(carolPage.status, 200);
  assert.ok((await carolPage.text()).includes('viewGate'));

  const anonLogin = await anon.get('/login');
  assert.equal(anonLogin.status, 200);

  // 已绑定用户访问 /login 会回到首页
  const aliceLogin = await alice.get('/login');
  assert.equal(aliceLogin.status, 302);
  assert.equal(location(aliceLogin), '/');

  // 未绑定用户（dave）访问任何页面都进入 /register（/register 本身可打开）
  const daveHome = await dave.get('/');
  assert.equal(daveHome.status, 302);
  assert.equal(location(daveHome), '/register');
  const daveAdmin = await dave.get('/admin');
  assert.equal(daveAdmin.status, 302);
  assert.equal(location(daveAdmin), '/register');
  const daveLogin = await dave.get('/login');
  assert.equal(daveLogin.status, 302);
  assert.equal(location(daveLogin), '/register');
  const daveReg = await dave.get('/register');
  assert.equal(daveReg.status, 200);
  assert.ok((await daveReg.text()).includes('registerForm'));
});

/* ------------------------------ 文件夹与多类型上传 ------------------------------ */

console.log('\n场景一补充：文件夹创建 / 删除、文件归类移动、压缩包 / 文档 / 图片 / 视频上传');

let aliceFolderId = 0;
let aliceFolder2Id = 0;
let bobFolderId = 0;
let aliceFolderFiles = [];
const aliceUploadDir = () => path.join(DATA1, 'uploads', String(aliceId));
const bobUploadDir = () => path.join(DATA1, 'uploads', String(bobId));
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

await test('文件夹：创建成功、重名 / 非法名称校验、列表仅自己可见', async () => {
  const r1 = await postJson(alice, '/api/folders', { name: '  项目资料  ' });
  assert.equal(r1.status, 201);
  const d1 = await r1.json();
  assert.equal(d1.folder.name, '项目资料');
  assert.equal(d1.folder.fileCount, 0);
  aliceFolderId = d1.folder.id;

  // 同名（含首尾空格、大小写不同）不能重复创建
  assert.equal((await postJson(alice, '/api/folders', { name: '项目资料' })).status, 409);
  assert.equal((await postJson(alice, '/api/folders', { name: ' 项目资料 ' })).status, 409);
  assert.equal((await postJson(alice, '/api/folders', { name: 'Docs' })).status, 201);
  assert.equal((await postJson(alice, '/api/folders', { name: 'docs' })).status, 409);

  // 非法名称
  for (const bad of ['', '   ', '.', '..', 'a/b', 'a\\b', 'a:b', 'a?b', 'x'.repeat(41)]) {
    const res = await postJson(alice, '/api/folders', { name: bad });
    assert.equal(res.status, 400, '应拒绝名称: ' + JSON.stringify(bad));
  }
  // 缺少请求头的写请求被 CSRF 拦截
  const noCsrf = await alice.request('/api/folders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'csrf' }),
  });
  assert.equal(noCsrf.status, 403);

  // bob 看不到 alice 的文件夹，但能创建自己的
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
  // 下载视频校验内容完整
  const dl = await alice.get(`/api/files/${aliceFolderFiles[3].id}/download`);
  assert.equal(dl.status, 200);
  assert.deepEqual(Buffer.from(await dl.arrayBuffer()), aliceFolderFiles[3].content);

  // 不带 X-Folder-Id 上传到根目录
  const rootUp = await alice.upload('根目录说明.txt', Buffer.from('root file'), 'text/plain');
  assert.equal(rootUp.status, 201);
  const rootFile = (await rootUp.json()).file;
  assert.equal(rootFile.folderId, null);
  assert.equal(rootFile.folderName, '');

  // 文件夹统计更新
  const folders = await alice.json('/api/folders');
  const fo = folders.data.folders.find((f) => f.id === aliceFolderId);
  assert.equal(fo.fileCount, 4);
  assert.equal(
    fo.fileBytes,
    uploads.reduce((s, u) => s + u.content.length, 0)
  );

  // 全部文件列表带 folderId：4 个在文件夹内 + 3 个在根目录
  const list = await alice.json('/api/files');
  assert.equal(list.data.count, 7);
  assert.equal(list.data.files.filter((f) => f.folderId === aliceFolderId).length, 4);
  assert.equal(list.data.files.filter((f) => f.folderId == null).length, 3);

  // 目标文件夹不存在 / 非法 / 属于他人时拒绝上传
  const notExist = await alice.upload('x.txt', Buffer.from('x'), 'text/plain', { 'X-Folder-Id': '999999' });
  assert.equal(notExist.status, 404);
  const badId = await alice.upload('x.txt', Buffer.from('x'), 'text/plain', { 'X-Folder-Id': 'abc' });
  assert.equal(badId.status, 400);
  const other = await alice.upload('x.txt', Buffer.from('x'), 'text/plain', { 'X-Folder-Id': String(bobFolderId) });
  assert.equal(other.status, 404);
  assert.equal(countDisk(aliceUploadDir()), 7);
});

await test('文件移动：移入文件夹、移回根目录、越权与参数校验', async () => {
  const patch = await patchJson(alice, `/api/files/${aliceFileA.id}`, { folderId: aliceFolderId });
  assert.equal(patch.status, 200);
  const moved = (await patch.json()).file;
  assert.equal(moved.folderId, aliceFolderId);
  assert.equal(moved.folderName, '项目资料');

  // 移回根目录
  const back = await patchJson(alice, `/api/files/${aliceFileA.id}`, { folderId: null });
  assert.equal(back.status, 200);
  assert.equal((await back.json()).file.folderId, null);

  // 缺少 folderId / 非法 folderId / 不存在文件夹 / 他人文件夹
  assert.equal((await patchJson(alice, `/api/files/${aliceFileA.id}`, {})).status, 400);
  assert.equal((await patchJson(alice, `/api/files/${aliceFileA.id}`, { folderId: 'abc' })).status, 400);
  assert.equal((await patchJson(alice, `/api/files/${aliceFileA.id}`, { folderId: 999999 })).status, 404);
  assert.equal((await patchJson(alice, `/api/files/${aliceFileA.id}`, { folderId: bobFolderId })).status, 404);

  // bob 不能移动 alice 的文件
  const steal = await patchJson(bob, `/api/files/${aliceFileA.id}`, { folderId: bobFolderId });
  assert.equal(steal.status, 404);
  const still = await alice.json('/api/files');
  assert.equal(still.data.files.find((f) => f.id === aliceFileA.id).folderId, null);

  // bob 上传文件到自己的文件夹，并尝试把文件移入 alice 的文件夹（应 404）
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
  // 另建文件夹并放 1 个文件
  const r2 = await postJson(alice, '/api/folders', { name: '临时' });
  assert.equal(r2.status, 201);
  aliceFolder2Id = (await r2.json()).folder.id;
  const tmpUp = await alice.upload('临时文件.txt', Buffer.from('tmp'), 'text/plain', {
    'X-Folder-Id': String(aliceFolder2Id),
  });
  assert.equal(tmpUp.status, 201);
  assert.equal(countDisk(aliceUploadDir()), 8);

  // 越权删除、非法 ID、不存在
  assert.equal((await deleteReq(bob, `/api/folders/${aliceFolderId}`)).status, 404);
  assert.equal((await deleteReq(alice, '/api/folders/abc')).status, 400);
  assert.equal((await deleteReq(alice, '/api/folders/999999')).status, 404);

  // alice 删除「项目资料」（内含 4 个文件）
  const del = await deleteReq(alice, `/api/folders/${aliceFolderId}`);
  assert.equal(del.status, 200);
  assert.equal((await del.json()).deletedFiles, 4);

  const list = await alice.json('/api/files');
  assert.equal(list.data.count, 4); // aliceFileA、aliceFileB、根目录说明.txt、临时文件.txt
  assert.equal(list.data.files.some((f) => f.folderId === aliceFolderId), false);

  const folders = await alice.json('/api/folders');
  assert.equal(folders.data.folders.some((f) => f.id === aliceFolderId), false);
  assert.equal(folders.data.folders.find((f) => f.id === aliceFolder2Id).fileCount, 1);

  // 文件夹内文件已无法下载
  const dl = await alice.get(`/api/files/${aliceFolderFiles[0].id}/download`);
  assert.equal(dl.status, 404);

  // 磁盘上仅剩 4 个物理文件，且无 .part 残留
  assert.equal(countDisk(aliceUploadDir()), 4);
  assert.equal(fs.readdirSync(aliceUploadDir()).some((n) => n.endsWith('.part')), false);

  // 未受影响的根目录文件仍可下载
  const rootDl = await alice.get(`/api/files/${aliceFileB.id}/download`);
  assert.equal(rootDl.status, 200);
  await rootDl.arrayBuffer();
});

await test('退出登录后会话立即失效', async () => {
  const cookieBefore = alice.cookies.get('sid');
  const out = await alice.request('/auth/logout', {
    method: 'POST',
    headers: { 'X-Requested-With': 'jobweb' },
  });
  assert.equal(out.status, 200);
  const me = await alice.json('/api/me');
  assert.equal(me.res.status, 401);
  // 即使重放旧 cookie 也无效（服务端已删除会话）
  const res = await fetch(base1 + '/api/me', { headers: { Cookie: `sid=${cookieBefore}` } });
  assert.equal(res.status, 401);
});

/* ============================== 场景二：微信 OAuth 模拟 ============================== */

console.log('\n场景二：微信登录流程（扫码登录 + 快捷登录，模拟微信开放平台 / 公众号）');

// 模拟微信服务器：同时接受网站应用（扫码）与公众号（快捷登录）两套凭据
const mockWechat = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/sns/oauth2/access_token') {
    const appid = u.searchParams.get('appid');
    const secret = u.searchParams.get('secret');
    const validQr = appid === 'wx_test_appid' && secret === 'wx_test_secret';
    const validMp = appid === 'wx_mp_appid' && secret === 'wx_mp_secret';
    if (!validQr && !validMp) {
      return jsonResponse(res, { errcode: 40013, errmsg: 'invalid appid or secret' });
    }
    const scope = validMp ? 'snsapi_userinfo' : 'snsapi_login';
    const code = u.searchParams.get('code');
    if (code === 'code_user') {
      return jsonResponse(res, { access_token: 'tok_user', expires_in: 7200, openid: 'wx_openid_user', scope });
    }
    if (code === 'code_admin') {
      return jsonResponse(res, { access_token: 'tok_admin', expires_in: 7200, openid: 'wx_openid_admin', scope });
    }
    if (code === 'code_mp_new') {
      return jsonResponse(res, { access_token: 'tok_mp_new', expires_in: 7200, openid: 'wx_openid_mp_new', scope });
    }
    return jsonResponse(res, { errcode: 40029, errmsg: 'invalid code' });
  }
  if (u.pathname === '/sns/userinfo') {
    const tok = u.searchParams.get('access_token');
    if (tok === 'tok_user') {
      return jsonResponse(res, {
        openid: 'wx_openid_user',
        nickname: '微信测试用户',
        headimgurl: 'http://thirdwx.qlogo.cn/mmopen/mock/132',
        unionid: 'union_user',
      });
    }
    if (tok === 'tok_admin') {
      return jsonResponse(res, {
        openid: 'wx_openid_admin',
        nickname: '微信管理员',
        headimgurl: '',
        unionid: 'union_admin',
      });
    }
    if (tok === 'tok_mp_new') {
      return jsonResponse(res, {
        openid: 'wx_openid_mp_new',
        nickname: '快捷新用户',
        headimgurl: '',
        unionid: 'union_mp_new',
      });
    }
    return jsonResponse(res, { errcode: 40001, errmsg: 'invalid token' });
  }
  res.statusCode = 404;
  res.end('not found');
});
await new Promise((resolve) => mockWechat.listen(0, '127.0.0.1', resolve));
const mockPort = mockWechat.address().port;
const mockBase = `http://127.0.0.1:${mockPort}`;

const PORT2 = 3902;
const DATA2 = path.join(TMP_ROOT, 'data2');
const srv2 = await startServer(
  {
    DATA_DIR: DATA2,
    MAX_FILE_SIZE_MB: '5',
    WECHAT_APPID: 'wx_test_appid',
    WECHAT_SECRET: 'wx_test_secret',
    WECHAT_MODE: 'qr',
    WECHAT_MP_APPID: 'wx_mp_appid',
    WECHAT_MP_SECRET: 'wx_mp_secret',
    WECHAT_OPEN_BASE: mockBase,
    WECHAT_API_BASE: mockBase,
    ADMIN_OPENIDS: 'wx_openid_admin',
    DEV_LOGIN: '0',
  },
  PORT2
);
const base2 = srv2.base;

function wxClient() {
  return makeClient(base2);
}

async function startWechatLogin(client, mode) {
  const res = await client.get('/auth/wechat' + (mode ? '?mode=' + encodeURIComponent(mode) : ''));
  assert.equal(res.status, 302);
  const loc = location(res);
  const url = new URL(loc);
  return { res, loc, url, state: url.searchParams.get('state') };
}

async function wechatCallback(client, code, state) {
  const qs = new URLSearchParams();
  if (code !== undefined) qs.set('code', code);
  if (state !== undefined) qs.set('state', state);
  return client.get('/auth/wechat/callback?' + qs.toString());
}

await test('配置微信后：公开配置显示扫码与快捷登录、开发调试登录关闭', async () => {
  const c = wxClient();
  const { data } = await c.json('/api/auth/config');
  assert.equal(data.wechatEnabled, true);
  assert.equal(data.wechatQrEnabled, true);
  assert.equal(data.wechatMpEnabled, true);
  assert.equal(data.devLogin, false);
  const dev = await c.devLogin('admin');
  assert.equal(dev.status, 403);

  const home = await c.get('/');
  assert.equal(home.status, 302);
  assert.equal(location(home), '/login');

  const loginHtml = await (await c.get('/login')).text();
  assert.ok(loginHtml.includes('扫码登录'));
  assert.ok(loginHtml.includes('快捷登录'));
  assert.ok(loginHtml.includes('微信扫码登录'));
  assert.ok(loginHtml.includes('微信快捷登录'));
});

await test('发起微信扫码登录：跳转 qrconnect 并带上正确参数与 state', async () => {
  const c = wxClient();
  const { url, state } = await startWechatLogin(c, 'qr');
  assert.equal(url.origin + url.pathname, mockBase + '/connect/qrconnect');
  assert.equal(url.searchParams.get('appid'), 'wx_test_appid');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('scope'), 'snsapi_login');
  assert.equal(url.searchParams.get('redirect_uri'), `${base2}/auth/wechat/callback`);
  assert.match(state, /^[a-f0-9]{32}$/);
  assert.equal(c.cookies.get('oauth_state'), state);
  assert.equal(c.cookies.get('oauth_mode'), 'qr');
  assert.equal(url.hash, '#wechat_redirect');

  // 不指定 mode 时默认进入扫码登录
  const d = wxClient();
  const def = await startWechatLogin(d);
  assert.equal(def.url.origin + def.url.pathname, mockBase + '/connect/qrconnect');
});

await test('发起微信快捷登录：跳转公众号网页授权，参数与 state 正确', async () => {
  const c = wxClient();
  const { url, state } = await startWechatLogin(c, 'mp');
  assert.equal(url.origin + url.pathname, mockBase + '/connect/oauth2/authorize');
  assert.equal(url.searchParams.get('appid'), 'wx_mp_appid');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('scope'), 'snsapi_userinfo');
  assert.equal(url.searchParams.get('redirect_uri'), `${base2}/auth/wechat/callback`);
  assert.match(state, /^[a-f0-9]{32}$/);
  assert.equal(c.cookies.get('oauth_state'), state);
  assert.equal(c.cookies.get('oauth_mode'), 'mp');
  assert.equal(url.hash, '#wechat_redirect');
});

await test('回调缺少 state cookie 或 state 不匹配时被拒绝', async () => {
  const c1 = wxClient();
  const noCookie = await wechatCallback(c1, 'code_user', 'a'.repeat(32));
  assert.equal(noCookie.status, 302);
  assert.ok(location(noCookie).startsWith('/login?error='));
  assert.equal(c1.cookies.has('sid'), false);

  const c2 = wxClient();
  const { state } = await startWechatLogin(c2, 'qr');
  const wrongState = await wechatCallback(c2, 'code_user', state.replace(/^./, state[0] === 'a' ? 'b' : 'a'));
  assert.equal(wrongState.status, 302);
  assert.ok(location(wrongState).startsWith('/login?error='));
  assert.equal(c2.cookies.has('sid'), false);
  assert.equal(c2.cookies.has('oauth_state'), false);
  assert.equal(c2.cookies.has('oauth_mode'), false);

  // state cookie 被清除，不能重复使用
  const replay = await wechatCallback(c2, 'code_user', state);
  assert.ok(location(replay).startsWith('/login?error='));
});

await test('微信返回无效 code 时登录失败并回到登录页提示', async () => {
  const c = wxClient();
  const { state } = await startWechatLogin(c, 'qr');
  const res = await wechatCallback(c, 'code_invalid', state);
  assert.equal(res.status, 302);
  const loc = location(res);
  assert.ok(loc.startsWith('/login?error='));
  const msg = decodeURIComponent(loc.split('error=')[1]);
  assert.match(msg, /微信授权失败/);
  assert.equal(c.cookies.has('sid'), false);
});

let wxUserId = 0;

await test('微信用户首次登录：未绑定账号跳转注册页，填写姓名手机号后进入待审批', async () => {
  const c = wxClient();
  const { state } = await startWechatLogin(c, 'qr');
  const res = await wechatCallback(c, 'code_user', state);
  assert.equal(res.status, 302);
  assert.equal(location(res), '/register');
  assert.equal(c.cookies.has('sid'), true);
  assert.equal(c.cookies.has('oauth_state'), false);
  assert.equal(c.cookies.has('oauth_mode'), false);

  const { data } = await c.json('/api/me');
  assert.equal(data.user.nickname, '微信测试用户');
  assert.equal(data.user.avatar, 'https://thirdwx.qlogo.cn/mmopen/mock/132');
  assert.equal(data.user.status, 'pending');
  assert.equal(data.user.isAdmin, false);
  assert.equal(data.user.registered, false);
  assert.equal(data.user.realName, '');
  assert.equal(data.user.phone, '');
  wxUserId = data.user.id;

  const files = await c.json('/api/files');
  assert.equal(files.res.status, 403);
  assert.equal(files.data.code, 'pending');

  const home = await c.get('/');
  assert.equal(home.status, 302);
  assert.equal(location(home), '/register');
  const regPage = await c.get('/register');
  assert.equal(regPage.status, 200);
  assert.ok((await regPage.text()).includes('绑定账号'));

  // 姓名 / 手机号校验
  assert.equal((await c.register('', '13900000001')).status, 400);
  assert.equal((await c.register('王小明', '12345')).status, 400);

  const reg = await c.register('王小明', '13900000001');
  assert.equal(reg.status, 200);
  const regBody = await reg.json();
  assert.equal(regBody.user.registered, true);
  assert.equal(regBody.user.realName, '王小明');
  assert.equal(regBody.user.phone, '13900000001');
  assert.equal(regBody.user.status, 'pending');
  assert.match(regBody.message, /等待管理员审批/);
  assert.equal(regBody.user.avatar, 'https://thirdwx.qlogo.cn/mmopen/mock/132');

  const me2 = await c.json('/api/me');
  assert.equal(me2.data.user.registered, true);
  assert.equal(me2.data.user.status, 'pending');
  const regAgain = await c.register('王小明', '13900000002');
  assert.equal(regAgain.status, 409);
});

await test('快捷登录新用户首次登录同样跳转注册页；已绑定后快捷登录与扫码识别为同一账号', async () => {
  // 全新用户使用快捷登录（公众号网页授权）→ 首次进入注册页
  const n = wxClient();
  const nl = await startWechatLogin(n, 'mp');
  const nres = await wechatCallback(n, 'code_mp_new', nl.state);
  assert.equal(nres.status, 302);
  assert.equal(location(nres), '/register');
  const nme = await n.json('/api/me');
  assert.equal(nme.data.user.nickname, '快捷新用户');
  assert.equal(nme.data.user.registered, false);
  assert.equal(nme.data.user.status, 'pending');

  // 已绑定但待审批的微信测试用户，改用快捷登录 → 识别为同一 openid，直接回首页门禁页
  const c = wxClient();
  const { state } = await startWechatLogin(c, 'mp');
  const res = await wechatCallback(c, 'code_user', state);
  assert.equal(res.status, 302);
  assert.equal(location(res), '/');
  const me = await c.json('/api/me');
  assert.equal(me.data.user.id, wxUserId);
  assert.equal(me.data.user.registered, true);
  assert.equal(me.data.user.status, 'pending');

  const files = await c.json('/api/files');
  assert.equal(files.res.status, 403);
  assert.equal(files.data.code, 'pending');
});

await test('ADMIN_OPENIDS 中的微信账号自动成为管理员：先绑定姓名手机号，再审批通过用户', async () => {
  const c = wxClient();
  const login = await startWechatLogin(c, 'qr');
  const res = await wechatCallback(c, 'code_admin', login.state);
  assert.equal(res.status, 302);
  assert.equal(location(res), '/register'); // 首次登录未绑定
  assert.equal(c.cookies.has('sid'), true);

  let me = (await c.json('/api/me')).data;
  assert.equal(me.user.nickname, '微信管理员');
  assert.equal(me.user.status, 'approved');
  assert.equal(me.user.isAdmin, true);
  assert.equal(me.user.registered, false);
  assert.equal(me.user.pendingCount, 1); // 微信测试用户已绑定，待审批

  const reg = await c.register('微信管理员', '13900000000');
  assert.equal(reg.status, 200);
  const regBody = await reg.json();
  assert.equal(regBody.user.registered, true);
  assert.equal(regBody.user.status, 'approved');
  me = (await c.json('/api/me')).data;
  assert.equal(me.user.registered, true);
  assert.equal(me.user.pendingCount, 1);

  const approve = await c.adminSetStatus(wxUserId, 'approved');
  assert.equal(approve.status, 200);

  // 已审批用户通过快捷登录直接进入首页
  const user = wxClient();
  const ulogin = await startWechatLogin(user, 'mp');
  const cb = await wechatCallback(user, 'code_user', ulogin.state);
  assert.equal(location(cb), '/');
  const ume = await user.json('/api/me');
  assert.equal(ume.data.user.status, 'approved');
  assert.equal(ume.data.user.id, wxUserId);
  assert.equal(ume.data.user.realName, '王小明');
  assert.equal(ume.data.user.phone, '13900000001');
  assert.equal(ume.data.user.avatar, 'https://thirdwx.qlogo.cn/mmopen/mock/132');

  const up = await user.upload('微信上传.txt', Buffer.from('来自微信用户'));
  assert.equal(up.status, 201);
  const file = (await up.json()).file;
  const dl = await user.get(`/api/files/${file.id}/download`);
  assert.equal(dl.status, 200);
  assert.equal(Buffer.from(await dl.arrayBuffer()).toString('utf8'), '来自微信用户');

  // 管理员只能看到自己的文件
  const adminFiles = await c.json('/api/files');
  assert.equal(adminFiles.data.count, 0);
  const adminDl = await c.get(`/api/files/${file.id}/download`);
  assert.equal(adminDl.status, 404);

  // 审批面板：仅列出已提交姓名与手机号的绑定用户（未绑定的「快捷新用户」不会出现）
  const pendingList = await c.json('/api/admin/users?status=pending');
  assert.equal(pendingList.data.users.length, 0);
  const all = await c.json('/api/admin/users?status=all');
  assert.equal(all.data.users.length, 2);
  const listed = all.data.users.find((u) => u.id === wxUserId);
  assert.equal(listed.realName, '王小明');
  assert.equal(listed.phone, '13900000001');

  const overview = await c.json('/api/admin/overview');
  assert.equal(overview.data.overview.totalUsers, 2);
  assert.equal(overview.data.overview.approved, 2);
  assert.equal(overview.data.overview.pending, 0);
  assert.equal(overview.data.overview.totalFiles, 1);
});

/* ============================== 收尾 ============================== */

await stopAll();
await new Promise((resolve) => mockWechat.close(resolve));
await fsp.rm(TMP_ROOT, { recursive: true, force: true }).catch(() => {});

console.log(`\n共 ${passed + failed} 项：通过 ${passed}，失败 ${failed}`);
process.exit(failed ? 1 : 0);
