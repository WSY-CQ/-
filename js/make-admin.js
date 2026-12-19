'use strict';

/**
 * 管理员命令行工具：
 *   npm run make-admin -- list            查看所有用户（含 openid / 状态 / 文件数）
 *   npm run make-admin -- <用户ID>        设为管理员并审批通过
 *   npm run make-admin -- <openid>        按 openid 设为管理员并审批通过
 */

const config = require('./config');
const db = require('./db');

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
  // 命令行需要看到尚未绑定姓名/手机号的微信用户，方便按 openid 提前指定管理员
  const users = db.db
    .prepare(
      `SELECT u.id, u.status, u.is_admin, u.nickname, u.openid, u.real_name, u.phone,
              (SELECT COUNT(*) FROM files f WHERE f.user_id = u.id) AS file_count,
              (SELECT COALESCE(SUM(size), 0) FROM files f WHERE f.user_id = u.id) AS file_bytes
       FROM users u ORDER BY u.id`
    )
    .all();
  console.log(`数据库：${config.dbFile}`);
  console.log(`共 ${users.length} 个微信用户（含未绑定）：`);
  for (const u of users) {
    const bound = u.real_name && u.phone ? `${u.real_name} ${u.phone}` : '未绑定';
    console.log(
      `  #${String(u.id).padEnd(4)} ${String(u.status).padEnd(8)} ${u.is_admin ? '管理员  ' : '普通用户'}  ` +
        `${u.nickname}  openid=${u.openid}  绑定=${bound}  文件=${u.file_count}（${u.file_bytes} 字节）`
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
