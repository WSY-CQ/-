'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  HttpError,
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
  generateInviteCode,
} = require('../js/util');

test('sanitizeFileName 清理路径穿越、控制字符、超长名称与首部点号', () => {
  assert.equal(sanitizeFileName('../../etc/passwd'), '_.._etc_passwd');
  assert.equal(sanitizeFileName('..\\..\\evil.exe'), '_.._evil.exe');
  assert.equal(sanitizeFileName('.hidden.txt'), 'hidden.txt');
  assert.equal(sanitizeFileName('a\x00b\x1fc\n d.txt'), 'abc d.txt');
  assert.equal(sanitizeFileName('   '), '未命名文件');
  assert.equal(sanitizeFileName('中文 文件 (1).pdf'), '中文 文件 (1).pdf');
  const longName = sanitizeFileName('报'.repeat(100) + '.docx');
  assert.ok(Buffer.byteLength(longName, 'utf8') <= 180);
  assert.ok(longName.endsWith('.docx'));
});

test('normalizePhone 支持 +86、空格与短横线，拒绝非法号码', () => {
  assert.deepEqual(normalizePhone('+86 138-0000-0001'), { phone: '13800000001' });
  assert.deepEqual(normalizePhone('8613800000001'), { phone: '13800000001' });
  assert.ok(normalizePhone('12800000001').error);
  assert.ok(normalizePhone('138000000011').error);
  assert.ok(normalizePhone('').error);
});

test('normalizeRealName / normalizeFolderName 校验边界', () => {
  assert.deepEqual(normalizeRealName('  张  三·  '), { name: '张 三·' });
  assert.ok(normalizeRealName('张三123').error);
  assert.ok(normalizeRealName('<script>').error);
  assert.ok(normalizeRealName('x'.repeat(31)).error);

  assert.deepEqual(normalizeFolderName(' 项目  资料 '), { name: '项目 资料' });
  for (const bad of ['', '.', '..', 'a/b', 'a\\b', 'a:b', 'x'.repeat(41)]) {
    assert.ok(normalizeFolderName(bad).error, '应拒绝: ' + bad);
  }
});

test('normalizePassword 拒绝过短、超长、空白与控制字符', () => {
  assert.deepEqual(normalizePassword('Passw0rd!'), { password: 'Passw0rd!' });
  for (const bad of ['12345', 'a'.repeat(65), 'has space', 'a\tb']) {
    assert.ok(normalizePassword(bad).error);
  }
});

test('scrypt 密码哈希可校验且拒绝篡改的哈希串', () => {
  const stored = hashPassword('Secret123');
  assert.match(stored, /^scrypt\$16384\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.equal(verifyPassword('Secret123', stored), true);
  assert.equal(verifyPassword('Secret124', stored), false);
  assert.equal(verifyPassword('Secret123', ''), false);
  assert.equal(verifyPassword('Secret123', 'scrypt$bad$r$p$salt$hash'), false);
});

test('contentDisposition 处理中文与特殊字符，防响应头注入', () => {
  const cd = contentDisposition('测试 "报告"\r\n.pdf');
  assert.ok(cd.startsWith('attachment; filename="'));
  assert.ok(!cd.includes('\r'));
  assert.ok(!cd.includes('\n'));
  assert.match(cd, /filename\*=UTF-8''/);
});

test('parsePositiveId / sanitizeMime / escapeLike / generateInviteCode', () => {
  assert.equal(parsePositiveId('42'), 42);
  assert.throws(() => parsePositiveId('-1'), HttpError);
  assert.throws(() => parsePositiveId('abc'), HttpError);
  assert.equal(sanitizeMime('TEXT/Plain; charset=utf-8'), 'text/plaincharsetutf-8');
  assert.equal(sanitizeMime(''), 'application/octet-stream');
  assert.equal(escapeLike('100%_\\'), '100\\%\\_\\\\');
  const code = generateInviteCode();
  assert.match(code, /^[A-Za-z0-9_-]{12}$/);
  assert.notEqual(generateInviteCode(), code);
});
