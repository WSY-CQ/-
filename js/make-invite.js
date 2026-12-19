'use strict';

/**
 * 生成管理员一次性注册邀请码（数据库只保存 SHA-256 摘要，明文仅输出一次）：
 *   npm run make-invite -- <管理员手机号> [--hours 24]
 *   npm run make-invite -- --any [--hours 24]   不绑定手机号（仅限 ADMIN_PHONES 中的手机号使用）
 */

const config = require('./config');
const db = require('./db');
const { sha256Hex, generateInviteCode, normalizePhone } = require('./util');

const args = process.argv.slice(2);
let hours = config.adminInviteTtlHours;
const hoursIdx = args.indexOf('--hours');
if (hoursIdx >= 0) {
  hours = Number(args[hoursIdx + 1]);
  args.splice(hoursIdx, 2);
}

if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 30) {
  console.error('有效期 --hours 必须是 1～720 之间的数字');
  process.exit(1);
}

if (config.adminPhones.length === 0) {
  console.error('尚未在 .env 中配置 ADMIN_PHONES，请先用英文逗号分隔配置管理员手机号。');
  process.exit(1);
}

let phone = '';
const target = String(args[0] || '').trim();
if (target && target !== '--any') {
  const result = normalizePhone(target);
  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }
  if (!config.adminPhones.includes(result.phone)) {
    console.error(`手机号 ${result.phone} 不在 ADMIN_PHONES 中，注册时不会成为管理员。`);
    process.exit(1);
  }
  if (db.getUserByPhone(result.phone)) {
    console.error(`手机号 ${result.phone} 已注册，如需提升权限请使用 npm run make-admin -- ${result.phone}`);
    process.exit(1);
  }
  phone = result.phone;
}

const code = generateInviteCode();
const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
db.createAdminInvite(sha256Hex(code), phone, expiresAt);

console.log('管理员一次性邀请码已生成（仅显示这一次，请妥善保存）：');
console.log(`  邀请码：${code}`);
console.log(`  适用手机号：${phone || 'ADMIN_PHONES 中任意未注册手机号'}`);
console.log(`  过期时间：${expiresAt}`);
