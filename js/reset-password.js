'use strict';

/**
 * 重置用户密码（命令行）：
 *   npm run reset-password -- <手机号> <新密码>
 * 同时清除该用户的全部登录会话（已登录设备需重新登录）。
 */

const config = require('./config');
const db = require('./db');
const { normalizePhone, normalizePassword, hashPassword } = require('./util');

const phoneArg = process.argv[2];
const pwdArg = process.argv[3];

if (!phoneArg || !pwdArg) {
  console.log(`用法：
  npm run reset-password -- <手机号> <新密码>
数据库：${config.dbFile}`);
  process.exit(1);
}

const phoneResult = normalizePhone(phoneArg);
if (phoneResult.error) {
  console.error('手机号无效：' + phoneResult.error);
  process.exit(1);
}
const pwdResult = normalizePassword(pwdArg);
if (pwdResult.error) {
  console.error('密码不符合要求：' + pwdResult.error);
  process.exit(1);
}

const user = db.getUserByPhone(phoneResult.phone);
if (!user) {
  console.error(`未找到手机号为 ${phoneResult.phone} 的用户`);
  process.exit(1);
}

db.db
  .prepare('UPDATE users SET password_hash = ? WHERE id = ?')
  .run(hashPassword(pwdResult.password), user.id);
db.deleteUserSessions(user.id);

console.log(`已重置 ${user.real_name}（${user.phone}）的登录密码，并清除其全部登录会话。`);
