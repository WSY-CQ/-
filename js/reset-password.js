'use strict';

/**
 * 重置用户密码（命令行）：
 *   npm run reset-password -- <手机号> <新密码>
 *   npm run reset-password -- <手机号>        交互式输入新密码（不回显，不留在 Shell 历史）
 *   npm run reset-password                    交互式输入手机号与新密码
 * 同时清除该用户的全部登录会话（已登录设备需重新登录）。
 */

const readline = require('node:readline');
const config = require('./config');
const db = require('./db');
const { normalizePhone, normalizePassword, hashPassword } = require('./util');

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    if (hidden) {
      const write = rl._writeToOutput;
      rl._writeToOutput = function (chunk) {
        if (chunk.includes(question) || chunk === '\r\n' || chunk === '\n') {
          write.call(rl, chunk);
        } else {
          write.call(rl, '*');
        }
      };
    }
    rl.question(question, (answer) => {
      if (hidden) process.stdout.write('\n');
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function main() {
  let phoneArg = process.argv[2];
  let pwdArg = process.argv[3];

  if (!phoneArg) {
    if (!process.stdin.isTTY) {
      console.log('用法：npm run reset-password -- <手机号> [新密码]');
      process.exit(1);
    }
    phoneArg = await ask('手机号：');
  }
  if (!pwdArg) {
    if (!process.stdin.isTTY) {
      console.log('用法：npm run reset-password -- <手机号> <新密码>');
      process.exit(1);
    }
    pwdArg = await ask('新密码（6–64 位，不含空格）：', true);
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

  db.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(pwdResult.password), user.id);
  db.deleteUserSessions(user.id);

  console.log(`已重置 ${user.real_name}（${user.phone}）的登录密码，并清除其全部登录会话。`);
  console.log(`数据库：${config.dbFile}`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
