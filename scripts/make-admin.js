'use strict';

/**
 * 管理员命令行工具：
 *   npm run make-admin -- list            查看所有用户（含 openid / 状态 / 文件数）
 *   npm run make-admin -- <用户ID>        设为管理员并审批通过
 *   npm run make-admin -- <openid>        按 openid 设为管理员并审批通过
 */

const config = require('../src/config');
const db = require('../src/db');

const arg = String(process.argv[2] || '').trim();

if (!arg || arg === '-h' || arg === '--help') {
  console.log(`用法：
  npm run make-admin -- list            查看所有用户
  npm run make-admin -- <用户ID>        将指定用户设为管理员并审批通过
  npm run make-admin -- <openid>        按 OpenID 设为管理员（例如 dev:zhangsan 或 oXXXX）
数据库：${config.dbFile}`);
  process.exit(0);
}

if (arg === 'list') {
  const users = db.adminListUsers('all', '');
  console.log(`数据库：${config.dbFile}`);
  console.log(`共 ${users.length} 个用户：`);
  for (const u of users) {
    console.log(
      `  #${String(u.id).padEnd(4)} ${String(u.status).padEnd(8)} ${u.is_admin ? '管理员  ' : '普通用户'}  ` +
        `${u.nickname}  openid=${u.openid}  文件=${u.file_count}（${u.file_bytes} 字节）`
    );
  }
  process.exit(0);
}

const user = /^\d+$/.test(arg) ? db.getUserById(Number(arg)) : db.getUserByOpenid(arg);
if (!user) {
  console.error(`未找到用户：${arg}（可先执行 npm run make-admin -- list 查看）`);
  process.exit(1);
}

db.setUserAdmin(user.id);
console.log(`已将 #${user.id} ${user.nickname}（${user.openid}）设为管理员并审批通过。`);
console.log('请重新登录或刷新页面使管理员菜单生效。');
