'use strict';

/**
 * 管理员命令行工具：
 *   npm run make-admin -- list          查看所有用户（含手机号 / 姓名 / 状态 / 文件数）
 *   npm run make-admin -- <用户ID>      设为管理员并审批通过
 *   npm run make-admin -- <手机号>      按手机号设为管理员并审批通过
 */

const config = require('./config');
const db = require('./db');

const arg = String(process.argv[2] || '').trim();

if (!arg || arg === '-h' || arg === '--help') {
  console.log(`用法：
  npm run make-admin -- list          查看所有用户
  npm run make-admin -- <用户ID>      将指定用户设为管理员并审批通过
  npm run make-admin -- <手机号>      按手机号设为管理员并审批通过
数据库：${config.dbFile}`);
  process.exit(0);
}

if (arg === 'list') {
  const users = db
    .db.prepare(
      `SELECT u.id, u.phone, u.real_name, u.status, u.is_admin,
              (SELECT COUNT(*) FROM files f WHERE f.user_id = u.id) AS file_count,
              (SELECT COALESCE(SUM(size), 0) FROM files f WHERE f.user_id = u.id) AS file_bytes,
              CASE WHEN u.password_hash = '' THEN 0 ELSE 1 END AS has_password
       FROM users u ORDER BY u.id`
    )
    .all();
  console.log(`数据库：${config.dbFile}`);
  console.log(`共 ${users.length} 个用户：`);
  for (const u of users) {
    console.log(
      `  #${String(u.id).padEnd(4)} ${String(u.status).padEnd(8)} ${u.is_admin ? '管理员  ' : '普通用户'}  ` +
        `${u.real_name}  手机号=${u.phone}  密码=${u.has_password ? '已设置' : '未设置'}  ` +
        `文件=${u.file_count}（${u.file_bytes} 字节）`
    );
  }
  process.exit(0);
}

const user = /^1[3-9]\d{9}$/.test(arg) ? db.getUserByPhone(arg) : /^\d+$/.test(arg) ? db.getUserById(Number(arg)) : null;
if (!user) {
  console.error(`未找到用户：${arg}（可先执行 npm run make-admin -- list 查看）`);
  process.exit(1);
}

db.setUserAdmin(user.id);
console.log(`已将 #${user.id} ${user.real_name}（${user.phone}）设为管理员并审批通过。`);
console.log('请重新登录或刷新页面使管理员菜单生效。');
