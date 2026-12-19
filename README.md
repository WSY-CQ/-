# 文件云盘（jobweb）

一个带管理员审批流程的个人文件上传 / 下载站点：**手机号 + 密码注册登录 → 新用户等待管理员审批 → 审批通过后上传、下载、归类管理个人文件 → 每个用户只能看到自己的文件**。账号、密码哈希、审批状态、会话、文件夹与文件元数据全部存储在 SQL 数据库（SQLite）中。

- **账号密码登录**：登录账号为 11 位手机号，注册时需填写姓名、手机号、密码（并确认密码）。密码以 `scrypt` + 随机盐哈希后存入数据库，任何接口都不会返回密码或哈希。
- **注册与审批**：新注册账号默认「待审批」，可登录查看「账号审核中」页面，但文件、文件夹、上传等业务接口全部返回 403；管理员在「用户审批」页通过后立即可用。`ADMIN_PHONES` 中配置的手机号注册时需凭**一次性管理员邀请码**自动通过审批并成为管理员，防止他人抢注。
- **登录保护**：同一 IP + 手机号连续 8 次密码错误后禁止再尝试登录；同时按手机号统计全局失败次数（10 分钟 20 次），更换 IP 爆破同一手机号同样会被锁定（返回 429）；无论手机号是否已注册，密码错误统一提示「手机号或密码错误」。
- **文件隔离**：文件列表、下载、删除、移动的 SQL 全部带 `user_id = 当前登录用户` 条件；访问他人文件一律返回 404；管理员也只能看到自己的文件，审批面板仅显示每个用户的文件数量与占用体积。
- **个人文件夹**：每个用户可以新建 / 删除自己的文件夹（单层，同名忽略大小写不可重复），上传时可指定目标文件夹，也可随时把已有文件「移动」到某个文件夹或移回根目录；删除文件夹会连同其中文件一起删除（数据库记录 + 磁盘文件）。
- **多类型文件**：支持上传压缩包（zip / rar / 7z / tar / gz 等）、文档（doc / docx / xls / xlsx / ppt / pptx / pdf / txt / md 等）、图片（jpg / png / gif / webp / bmp / svg 等）、视频（mp4 / mov / mkv / avi / webm 等）以及任意其他类型的文件；前端按类型显示不同图标，默认单文件上限 200 MB（`MAX_FILE_SIZE_MB` 可调）。
- **界面**：原生 HTML / CSS / JS，桌面与移动端自适应，无任何外部 CDN 依赖。

## 界面预览

| 账号登录（手机号 + 密码） | 注册账号（姓名 / 手机号 / 密码 / 确认密码） |
| --- | --- |
| ![账号登录](docs/screenshots/login-account.png) | ![注册账号](docs/screenshots/register.png) |

| 注册成功 · 等待审批弹窗 | 待审批页（审批通过后点「刷新状态」） |
| --- | --- |
| ![等待审批](docs/screenshots/register-dialog.png) | ![待审批](docs/screenshots/gate-pending.png) |

| 用户审批（管理员） | 我的文件（审批通过后） |
| --- | --- |
| ![用户审批](docs/screenshots/admin-pending.png) | ![我的文件](docs/screenshots/files.png) |

| 移动端登录 | 移动端注册 | 移动端文件 |
| --- | --- | --- |
| <img src="docs/screenshots/mobile-login.png" alt="移动端登录" width="240" /> | <img src="docs/screenshots/mobile-register.png" alt="移动端注册" width="240" /> | <img src="docs/screenshots/mobile-files.png" alt="移动端文件" width="240" /> |

## 技术栈

| 层 | 选型 |
| --- | --- |
| 运行时 | Node.js ≥ 22.5（使用内置 `node:sqlite`，不需要编译原生模块） |
| Web 框架 | Express 4（项目唯一的 npm 依赖） |
| 数据库 | SQLite（WAL 模式），文件 `data/app.db` |
| 文件存储 | 本地磁盘 `data/uploads/<用户ID>/<时间戳-UUID>` |
| 前端 | 原生 HTML + CSS + JavaScript，无构建步骤 |
| 会话 | 随机 32 字节 Token + HttpOnly Cookie，数据库只保存 SHA-256 摘要 |
| 密码 | `scrypt`（N=16384, r=8, p=1，64 字节输出）+ 16 字节随机盐，常量时间比较 |

## 快速开始（本地体验）

需要 Node.js 22.5 及以上版本（`node -v` 检查）。

```powershell
cd D:\jobweb
npm install
Copy-Item .env.example .env
npm start
```

打开 <http://localhost:3000>，会跳转到登录页 `/login`：

1. **设置管理员**（二选一）：
   - **推荐**：编辑 `.env`，填写 `ADMIN_PHONES=你的手机号`，然后重启 `npm start`；执行 `npm run make-invite -- 你的手机号` 生成一次性管理员邀请码（明文仅显示一次），打开 <http://localhost:3000/register> 用该手机号并填写邀请码注册，会直接通过审批并成为管理员，登录后顶栏出现「用户审批」。
   - 或者不配置 `.env`：先在 `/register` 注册任意账号 → 在 `D:\jobweb` 执行 `npm run make-admin -- <你的手机号>` 将其设为管理员并审批通过 → 退出后重新登录。
2. 注册第一个普通账号：在注册页填写姓名、手机号、密码、确认密码 → 提交后弹出「注册成功，等待审批」→ 点击按钮进入「账号审核中」页面（此时文件接口均为 403）。
3. 用管理员账号登录 → 顶栏「用户审批」→ 可看到待审批用户的**姓名、手机号**、注册时间与文件占用 → 点击「通过」。
4. 回到普通账号页面点击「刷新状态」，即可进入文件页：新建文件夹、拖拽上传压缩包 / 文档 / 图片 / 视频、搜索、移动、下载、删除。
5. 再用另一个手机号注册一个账号（同样需要管理员审批），登录后可以看到它完全看不到前一个用户的文件。

> 本地快速重置某个账号的密码：`npm run reset-password -- <手机号>`（交互式隐藏输入新密码，不会留在 Shell 历史；也可传 `<手机号> <新密码>` 两个参数，会同时清除该账号的所有登录会话）。

## 配置项

复制 `.env.example` 为 `.env` 后修改，重启生效。系统环境变量优先于 `.env`。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `BASE_URL` | `http://localhost:${PORT}` | 对外访问地址，用于判断是否启用 Secure Cookie |
| `SITE_NAME` | `文件云盘` | 站点名称（登录页、顶栏、页面标题） |
| `DATA_DIR` | `./data` | 数据目录（相对项目根目录），存放 `app.db` 与 `uploads/` |
| `MAX_FILE_SIZE_MB` | `200` | 单个文件大小上限（MB） |
| `SESSION_DAYS` | `30` | 登录会话有效期（天） |
| `TRUST_PROXY` | 按 `BASE_URL` 是否 https | 部署在 Nginx 等反向代理后设为 `1` |
| `COOKIE_SECURE` | 按 `BASE_URL` 是否 https | 强制 Cookie 仅 HTTPS 传输 |
| `ADMIN_PHONES` | 空 | 管理员手机号列表（英文逗号分隔），这些手机号凭一次性邀请码注册时自动通过审批并成为管理员 |
| `ADMIN_INVITE_CODE` | 空 | 可选：启动时注入一个通用的一次性管理员邀请码（库中不存在时写入） |
| `ADMIN_INVITE_TTL_HOURS` | `24` | 管理员邀请码有效期（小时） |

## 登录与注册流程

```
未登录访问 / 或 /admin ──▶ 302 /login（手机号 + 密码）
                              │
         ┌────────────────────┴─────────────────────┐
         ▼                                          ▼
   POST /api/auth/login                      POST /api/auth/register
   （已注册手机号 + 密码）                    （姓名 + 手机号 + 密码 + 确认密码）
         │                                          │
   密码正确 → 建立会话                        校验格式、手机号唯一 → 创建用户 + 建立会话
         │                                          │
         ▼                              ┌───────────┴───────────┐
   按账号状态进入页面：                  ▼                       ▼
   approved  → 文件页 /           手机号在 ADMIN_PHONES    其他新用户
   pending   → 「账号审核中」      且一次性邀请码有效        → pending
   rejected  → 「审核未通过」      → approved + 管理员       → 弹窗「注册成功，等待审批」
                                   → 弹窗「注册成功」
   disabled  → 「账号已停用」                                  → 确认后进入待审批页
```

- **注册字段**：
  - 姓名：1–30 个字符，仅允许中英文、空格、`·`、`.`、`-`；
  - 手机号：中国大陆 11 位手机号（`1[3-9]` 开头），支持输入 `+86`、空格、短横线并自动规范化；手机号全站唯一，重复注册返回 409「该手机号已注册，请直接登录」；
  - 密码：6–64 位，不能包含空格或控制字符；前端与服务端都校验两次密码一致。
- **登录**：待审批 / 被拒绝 / 被停用的账号仍然可以登录，但进入对应状态提示页，业务接口返回 403；审批通过后在提示页点击「刷新状态」即可进入文件页，无需重新登录。
- **退出登录**：删除服务端会话并清除 Cookie，旧 Cookie 重放立即失效。

## 审批与权限模型

**用户状态**

```
注册 ──▶ pending（待审批）──通过──▶ approved（已通过）──停用──▶ disabled（已停用）
                                      ▲                                  │
                                      └──────────── 恢复使用 ◀───────────┘
pending ──拒绝──▶ rejected（已拒绝）──通过──▶ approved
```

- 管理员在「用户审批」页按状态筛选（待审批 / 已通过 / 已拒绝 / 已停用 / 全部），支持按**姓名或手机号**搜索，可执行：通过、拒绝、停用、恢复使用。
- 管理员账号（`is_admin = 1`）不能在页面上被停用、拒绝或修改；管理员也不能修改自己的状态。
- 除列表、下载、删除外，未通过审批的用户调用上传、文件夹、移动等接口同样返回 403（`code` 为 `pending` / `rejected` / `disabled`）。
- 每次请求都会从数据库实时读取用户状态，因此审批结果、停用 / 拒绝立即生效，无需等待会话过期。
- 拒绝或停用不会删除用户的文件；恢复后文件仍在。
- `ADMIN_PHONES` 中的手机号注册时必须提供有效的一次性邀请码（`npm run make-invite -- <手机号>` 生成，数据库只存 SHA-256 摘要，消费与建号在同一事务中完成），成功后即为 `approved` 且 `is_admin = 1`；也可用命令行 `npm run make-admin -- <手机号或用户ID>` 将已有用户提升为管理员。

**文件与文件夹隔离**

- 所有文件操作都带当前登录用户条件：`WHERE id = ? AND user_id = ?`；访问他人的文件 ID 一律返回 404，不泄露文件是否存在。
- 文件列表只返回 `files WHERE user_id = ?` 的数据。
- 文件夹同样按用户隔离：列表、新建、删除都带 `user_id = ?`；往别人的文件夹上传、把文件移动进别人的文件夹、删除别人的文件夹一律返回 404。
- 删除文件夹时在同一个事务里删除文件夹记录与其下全部文件记录，再清理磁盘上的物理文件；不影响根目录和其他文件夹。
- 管理员在审批面板只能看到每个用户的文件数量和占用字节数，看不到文件名，也不能下载或删除其他用户的文件。
- 物理存储按用户分目录：`data/uploads/<user_id>/<时间戳-UUID>`，上传文件名只作为元数据保存，不参与磁盘路径拼接；文件夹只存在于数据库（不对应磁盘目录），文件在磁盘上仍按用户平铺存放。

## 数据存储

SQLite 数据库文件 `data/app.db`（WAL 模式），建表脚本为 `SQL/schema.sql`（服务启动时自动执行，均为 `IF NOT EXISTS`，可重复执行）：

```sql
-- 用户表：手机号即登录账号；password_hash 为 scrypt 哈希（不保存明文密码）
users (id, phone UNIQUE, password_hash, real_name, status 'pending|approved|rejected|disabled',
       is_admin, created_at, last_login_at, reviewed_at, reviewed_by)

-- 文件夹表（每个用户自己的单层文件夹；同一用户下名称唯一，忽略大小写）
folders (id, user_id → users.id, name, created_at)

-- 文件表（folder_id 为 NULL 表示在根目录；original_name 为展示/下载名，stored_name 为磁盘文件名）
files (id, user_id → users.id, folder_id → folders.id NULL, original_name, stored_name, mime, size, sha256, created_at)

-- 会话表（id 为会话 Token 的 SHA-256 摘要，不保存明文 Token）
sessions (id PRIMARY KEY, user_id → users.id, created_at, expires_at, ip, user_agent)
```

- **旧版数据库自动迁移**：早期版本 `users` 表以微信 openid 为账号（没有 `password_hash` 列）。启动时检测到这种表会自动重建为「手机号 + 密码哈希」结构：保留有手机号的老用户资料、审批状态、管理员标记及其文件夹 / 文件，未填写手机号的老账号会被清理；迁移过来的老账号 `password_hash` 为空，首次用该手机号在 `/register` 注册即可补充密码（保留原状态与管理员权限）。
- 旧版本 `files` 表没有 `folder_id` 列时，启动时自动执行 `ALTER TABLE files ADD COLUMN folder_id ...`，原有文件归入根目录。
- 物理文件位于 `data/uploads/<user_id>/`；上传过程先写入 `.part` 临时文件，成功后原子重命名，中断或超限自动清理。
- 每个文件在上传时计算 SHA-256 存入数据库。
- **备份**：停止服务后整体拷贝 `data/` 目录（数据库 + 上传文件）即可；`.gitignore` 已忽略 `data/` 和 `.env`，不会被提交进仓库。

## 接口一览

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/auth/config` | 公开 | 登录页配置（`siteName`、`maxFileSize`、`maxFileSizeMB`、`sessionDays`、密码长度范围） |
| POST | `/api/auth/register` | 公开 | 注册 `{ realName, phone, password, confirmPassword }`；成功 201 并自动建立会话；格式错误 400，手机号已注册 409 |
| POST | `/api/auth/login` | 公开 | 登录 `{ phone, password }`；成功 200 并建立会话；密码错误 401「手机号或密码错误」；失败过多 429 |
| POST | `/auth/logout` | 登录 | 退出登录（删除服务端会话并清 Cookie） |
| GET | `/api/me` | 登录 | 当前用户信息（`realName / phone / status / isAdmin` 等）与配置；管理员额外返回 `pendingCount` |
| GET | `/api/files` | 已审批 | 当前用户自己的文件列表、数量、总占用；每项带 `folderId`（null = 根目录）与 `folderName`；可选 `?limit=&offset=` 分页（limit 1–500） |
| POST | `/api/files` | 已审批 | 上传文件：请求体为原始字节，`X-File-Name`（`encodeURIComponent` 编码）、`X-File-Type` 请求头；可选 `X-Folder-Id` 指定目标文件夹（缺省为根目录） |
| PATCH | `/api/files/:id` | 已审批（仅本人） | 移动文件 `{ folderId: 文件夹ID \| null }`，`null` 表示移回根目录 |
| GET | `/api/files/:id/download` | 已审批（仅本人） | 下载自己的文件，`Content-Disposition` 带 UTF-8 文件名 |
| DELETE | `/api/files/:id` | 已审批（仅本人） | 删除自己的文件（数据库记录 + 磁盘文件） |
| GET | `/api/folders` | 已审批 | 当前用户自己的文件夹列表（含每个文件夹的 `fileCount` 与 `fileBytes`） |
| POST | `/api/folders` | 已审批 | 新建文件夹 `{ name }`；重名返回 409，名称非法返回 400，每人最多 100 个 |
| DELETE | `/api/folders/:id` | 已审批（仅本人） | 删除自己的文件夹，同时删除其中全部文件（记录 + 磁盘），返回 `deletedFiles` |
| GET | `/api/admin/overview` | 管理员 | 各状态用户统计、文件总数与总占用 |
| GET | `/api/admin/users?status=&q=` | 管理员 | 用户列表（含 `realName / phone / createdAt / lastLoginAt` 与每人文件数、占用），`status` 为 `pending/approved/rejected/disabled/all`，`q` 可搜姓名或手机号 |
| POST | `/api/admin/users/:id/status` | 管理员 | 审批 / 停用 / 恢复 `{ status: 'approved' \| 'rejected' \| 'disabled' \| 'pending' }` |
| GET | `/healthz` | 公开 | 健康检查（含数据库连通性探测，异常返回 503） |

所有写接口（POST / PATCH / DELETE）必须携带请求头 `X-Requested-With: jobweb`，用于防止跨站请求伪造。

页面路由：`GET /login`（未登录）、`GET /register`（未登录）、`GET /`（已登录；未审批显示对应状态页，已审批为文件页）、`GET /admin`（仅管理员，否则回到 `/`）。已登录用户访问 `/login`、`/register` 会重定向到 `/`。

## 安全设计

- **密码存储**：`scrypt` + 每次 16 字节随机盐，输出格式 `scrypt$16384$8$1$<salt>$<hash>`；校验使用 `crypto.timingSafeEqual`；账号不存在时也执行一次等价耗时的哈希校验，避免通过响应时间探测手机号是否注册；公开接口与管理员接口均不返回密码字段。
- **登录限流**：按 `IP + 手机号`（10 分钟 8 次）与单手机号全局（10 分钟 20 次）双重统计失败次数，触发后锁定至窗口结束并返回 429；内存计数带容量上限保护。
- **管理员防抢注**：`ADMIN_PHONES` 中的手机号注册必须消费一次性邀请码，未授权者无法冒用管理员手机号注册。
- **会话**：登录 / 注册成功后生成 32 字节随机 Token 写入 `HttpOnly; SameSite=Lax` Cookie，数据库只保存其 SHA-256；退出登录即删除服务端会话，重放旧 Cookie 无效。
- **CSRF**：除 `GET / HEAD / OPTIONS` 外的 `/api/*`、`/auth/*` 写请求必须带 `X-Requested-With: jobweb`，跨站表单无法伪造该请求头。
- **注册与权限**：服务端独立校验姓名 / 手机号 / 密码格式并重新规范化手机号；手机号唯一索引兜底；状态每次请求实时读取；管理员不能修改自己或管理员账号状态。
- **上传**：采用原始字节流直传，边接收边限制大小，超限立即返回 413 并删除临时文件；空文件拒绝；文件名清洗控制字符、路径分隔符、超长与首部点号；`X-Folder-Id` 必须属于当前用户。
- **下载**：统一 `Content-Type: application/octet-stream` + `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`，避免上传的 HTML / SVG 在本站域内被执行。
- **响应头**：CSP（`default-src 'self'`、`img-src 'self' data:`、`style-src 'self'` 无内联样式）、`X-Frame-Options: DENY`、`Referrer-Policy: same-origin`。
- **错误信息**：访问他人资源统一返回 404；登录失败统一提示「手机号或密码错误」；服务端 500 只返回通用提示，详情仅记录在服务端日志。

## 目录结构

```
D:\jobweb
├─ HTML/                  页面
│  ├─ login.html          账号登录页：手机号 + 密码 + 注册入口（路由 /login）
│  ├─ register.html       注册页：姓名 + 手机号 + 密码 + 确认密码 + 等待审批弹窗（路由 /register）
│  ├─ index.html          文件管理与管理员审批页（路由 / 与 /admin）
│  └─ favicon.svg         站点图标（路由 /favicon.svg）
├─ css/
│  └─ style.css           全站样式（路由 /css/style.css）
├─ js/                    全部 JS：后端 + 浏览器端脚本
│  ├─ server.js           入口：中间件、页面路由、静态资源、错误处理、启动日志
│  ├─ config.js           .env 读取与配置聚合（含 ADMIN_PHONES）
│  ├─ db.js               SQLite 初始化、旧库用户表迁移、执行 SQL/schema.sql、数据访问
│  ├─ auth.js             Cookie 会话、权限中间件、注册 / 登录 / 退出接口、登录失败限流
│  ├─ files.js            上传（流式限长 + sha256、指定文件夹）、列表、移动、下载、删除
│  ├─ folders.js          文件夹列表、新建（重名校验）、删除（连带删除其中文件）
│  ├─ admin.js            管理员统计、用户列表（姓名 / 手机号 / 占用）、审批 / 停用 / 恢复
│  ├─ util.js             HttpError、异步包装、文件名 / 文件夹名 / 姓名 / 手机号 / 密码校验、scrypt 哈希与校验
│  ├─ make-admin.js       命令行查看全部用户 / 设置管理员
│  ├─ make-invite.js      命令行生成管理员一次性注册邀请码
│  ├─ reset-password.js   命令行重置用户密码（支持交互式隐藏输入）并清除其登录会话
│  ├─ common.js           浏览器端公共工具（转义、校验、格式化、请求封装）
│  ├─ login.js            浏览器端：登录页脚本（校验、密码显隐、登录请求）
│  ├─ register.js         浏览器端：注册表单校验、提交、等待审批弹窗
│  └─ app.js              浏览器端：文件夹侧栏、上传 / 移动 / 删除、审批面板脚本
├─ SQL/
│  └─ schema.sql          建表脚本（users / folders / files / sessions + 唯一索引），启动时自动执行
├─ test/unit.mjs          单元测试（node:test，覆盖校验 / 哈希 / 文件名清洗等纯函数）
├─ test/e2e.mjs           端到端测试（含旧库自动迁移场景，随机端口避免冲突）
├─ eslint.config.js       ESLint 配置（区分 Node.js 与浏览器环境）
├─ docs/screenshots/      README 截图
├─ data/                  运行时自动生成：app.db 与 uploads/（已 .gitignore，不进仓库）
├─ .env.example
├─ package.json
└─ README.md
```

> 静态资源只下发 `/css/style.css`、`/js/common.js`、`/js/app.js`、`/js/login.js`、`/js/register.js`、`/favicon.svg`；`js/` 里同放后端代码，因此**不整目录开放**，而是按白名单路由下发，`js/server.js`、`js/db.js` 等后端文件无法通过 HTTP 访问。

## 测试

```bash
npm run lint   # ESLint 静态检查
npm test       # 单元测试 + 端到端测试
```

`test/e2e.mjs` 不依赖测试框架，会启动真实服务进程、随机空闲端口与临时数据目录，共 **29 项检查**：

- **场景一：手机号 + 密码全流程（27 项）**——未登录页面跳转、登录页 / 注册页表单元素、`/api/auth/config` 字段、写接口 CSRF 校验；注册姓名 / 手机号 / 密码 / 确认密码各项非法输入 400 且不产生账号；`ADMIN_PHONES` 自动通过并成为管理员；新用户注册进入待审批、重复手机号 409、业务接口全部 403；登录错误密码 / 未注册手机号统一 401、格式错误 400、带 `+86` 与空格短横线可登录、更新最近登录时间；**密码在数据库中为 scrypt 哈希且接口不泄露**；审批面板展示姓名手机号、搜索与 LIKE 通配符转义、管理员不能修改自己状态；审批通过后立即可用；中文 / 二进制文件上传下载校验；第二个用户审批后完全隔离（下载 / 删除他人文件 404，管理员同样只能看自己文件）；普通用户调用管理接口 403；空文件 / 缺文件名 400、超限 413、磁盘无 `.part` 残留；路径穿越文件名清洗；非法 / 不存在文件 ID；删除同步清理磁盘；拒绝 / 停用立即生效、恢复后文件仍在、状态筛选与搜索；门禁页与 `/admin` 访问控制、退出登录后重放旧 Cookie 失效；文件夹创建 / 重名 409 / 非法名 400 / 跨用户隔离；压缩包 / 文档 / 图片 / 视频上传到指定文件夹与根目录；移动到文件夹与移回根目录、越权 404；删除文件夹连带清理文件记录与磁盘且不影响其他文件夹与根目录；**登录失败限流（连续 8 次失败后返回 429，其他手机号不受影响）**。
- **场景二：旧版微信账号数据库自动迁移（2 项）**——用旧表结构构造数据库并启动服务，验证 `users` 表自动重建、保留老用户资料 / 审批状态 / 管理员标记 / 文件夹与文件、清理未绑定手机号的旧账号；老账号用手机号注册补充密码后可以登录、下载原有文件，并继续作为管理员审批新用户。

另用无头 Edge 做了 **21 项真实页面操作检查**（登录页、注册页、两次密码不一致前端校验、注册成功等待审批弹窗与脱敏手机号、待审批页、管理员登录、审批面板展示与通过、新用户登录进入文件页、密码错误提示、密码明文切换、移动端 390px 无横向溢出、浏览器控制台无报错），全部通过；`docs/screenshots/` 中的截图即由该流程生成。

## 生产部署建议

1. **进程守护**：Linux 用 systemd 或 `pm2 start js/server.js --name jobweb`；Windows 可用 `pm2`、`nssm` 注册为服务，或任务计划程序开机启动 `npm start`。
2. **Nginx 反向代理示例**（注意 `client_max_body_size` 要大于 `MAX_FILE_SIZE_MB`）：

   ```nginx
   server {
     listen 443 ssl;
     server_name files.example.com;
     # ssl_certificate / ssl_certificate_key ...

     client_max_body_size 260m;   # ≥ MAX_FILE_SIZE_MB（默认 200 MB，留出余量）

     location / {
       proxy_pass http://127.0.0.1:3000;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_request_buffering off;   # 大文件流式转发
     }
   }
   ```

   此时 `.env` 设置 `BASE_URL=https://files.example.com`、`TRUST_PROXY=1`（Secure Cookie 会自动启用）。
3. **上线前检查**：`.env` 已设置 `ADMIN_PHONES`（至少一个管理员手机号）并已用 `npm run make-invite -- <手机号>` 生成邀请码完成管理员注册，或已用 `make-admin` 设置管理员；`BASE_URL` 为真实 HTTPS 地址；已规划定期备份 `data/` 目录；服务器时间准确（会话有效期与登录限流依赖系统时间）。
4. 管理员手机号在 `/register` 注册时自动通过审批并拥有管理员权限；其他用户注册后出现在「用户审批」页等待通过。

## 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| 所有人都停在「账号审核中」 | 还没有管理员。在 `.env` 配置 `ADMIN_PHONES=你的手机号` 并重启后注册（自动成为管理员），或先注册一个账号再执行 `npm run make-admin -- <手机号>` |
| 注册时提示「该手机号已注册，请直接登录」 | 手机号全站唯一，该手机号已存在账号；请直接登录，忘记密码可用 `npm run reset-password -- <手机号>` 重置 |
| 管理员手机号注册提示需要邀请码 / 邀请码无效 | 在服务器执行 `npm run make-invite -- <管理员手机号>` 获取新的一次性邀请码（24 小时内有效，用后即失效） |
| 登录提示「手机号或密码错误」 | 手机号未注册或密码不正确；两者使用同一提示以防探测已注册手机号。待审批 / 被拒绝 / 被停用账号仍可登录，但只会看到对应状态页 |
| 登录提示「登录失败次数过多，请 10 分钟后再试」 | 同一 IP + 手机号连续输错密码 8 次，或同一手机号在 10 分钟内累计输错 20 次触发限流，等待 10 分钟后重试，或重启服务会清空内存中的失败计数 |
| 注册后马上用管理员手机号登录却进不去 | 只有用 `ADMIN_PHONES` 中的手机号在 `/register` 完成注册后才会自动通过审批并成为管理员；之前注册的账号请用 `npm run make-admin -- <手机号>` 提升 |
| 审批通过后页面还是审核中 | 在待审批页点击「刷新状态」，或退出后重新登录 |
| 删除文件夹后里面的文件不见了 | 删除文件夹会同时删除其中全部文件（确认框会提示文件数量），删除后无法恢复 |
| 文件夹名无法创建 | 同一用户下不能重名（忽略大小写），且不能包含 `\ / : * ? " < > \|` 等字符，最长 40 个字符 |
| 注册提示姓名 / 手机号 / 密码不合规 | 姓名 1–30 个字符（中英文、空格、`·`、`.`、`-`）；手机号为 11 位中国大陆手机号（`1[3-9]` 开头）；密码 6–64 位且不能含空格；两次密码必须一致 |
| 审批面板里显示的「文件总数」是所有人的吗 | 面板只展示每个用户的文件数量与占用体积；管理员自己的文件列表、下载与删除只针对管理员本人上传的文件 |
| 上传大文件失败 | 调大 `MAX_FILE_SIZE_MB`，反向代理同时调大 `client_max_body_size`，前端会先按配置拦截超限文件 |
| 启动报 `Cannot find module 'node:sqlite'` | Node 版本低于 22.5，升级到 Node 22 LTS 及以上 |
| 端口被占用 | 修改 `.env` 的 `PORT`，或结束占用 3000 端口的进程 |
| 修改了 `.env` 不生效 | `.env` 只在启动时读取，重启服务即可；注意系统环境变量优先于 `.env` |
