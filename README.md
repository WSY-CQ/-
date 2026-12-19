# 文件云盘（jobweb）

一个带微信登录与审批流程的个人文件上传 / 下载站点：**微信登录（扫码登录 + 快捷登录）→ 首次登录绑定姓名和手机号 → 提交后等待管理员审批 → 审批通过后使用 → 每个用户只能看到和管理自己上传的文件**。用户、绑定信息、审批状态、会话与文件元数据全部存储在 SQL 数据库（SQLite）中。

- 微信登录：登录页正式只提供微信登录，支持「**扫码登录**」（微信开放平台网站应用，电脑端扫一扫）与「**快捷登录**」（公众号网页授权，微信内一键授权）；未配置微信参数时仍展示微信登录界面，开发调试登录默认隐藏（仅 `DEV_LOGIN` 开启且地址带 `?dev=1` 时显示）。
- 注册绑定：微信授权成功后，若该微信 openid 尚未绑定账号（没有姓名和手机号），自动跳转到 `/register` 注册界面，填写**姓名**和**手机号**；提交成功后**弹出等待审批提示**，确认后进入待审批页；管理员审批通过后即可正常使用。
- 审批流程：已绑定用户首次提交为「待审批」，管理员在「用户审批」页查看申请人的微信昵称、**姓名、手机号**及文件占用，通过 / 拒绝 / 停用 / 恢复；审批状态每次请求实时读取数据库，停用立即生效。未提交绑定信息的微信用户不会出现在审批列表中，也不能被审批通过。
- 文件隔离：列表、下载、删除、移动的 SQL 全部带 `user_id = 当前登录用户` 条件；管理员也只能看到自己的文件，审批面板仅显示每个用户的文件数量与占用体积。
- 个人文件夹：每个用户可以新建 / 删除自己的文件夹（单层，同名忽略大小写不可重复），上传时可指定目标文件夹，也可随时把已有文件「移动」到某个文件夹或移回根目录；删除文件夹会连同其中文件一起删除（数据库记录 + 磁盘文件）。
- 多类型文件：支持上传压缩包（zip / rar / 7z / tar / gz 等）、文档（doc / docx / xls / xlsx / ppt / pptx / pdf / txt / md 等）、图片（jpg / png / gif / webp / bmp / svg 等）、视频（mp4 / mov / mkv / avi / webm 等）以及任意其他类型的文件；前端按类型显示不同图标，默认单文件上限 200 MB（`MAX_FILE_SIZE_MB` 可调）。
- 界面：原生 HTML / CSS / JS，桌面与移动端自适应，无任何外部 CDN 依赖。

## 界面预览

| 微信登录 · 扫码登录 | 微信登录 · 快捷登录 |
| --- | --- |
| ![扫码登录](docs/screenshots/login-wechat.png) | ![快捷登录](docs/screenshots/login-wechat-quick.png) |

| 注册绑定（姓名 + 手机号） | 提交后弹出等待审批提示 |
| --- | --- |
| ![注册绑定](docs/screenshots/register.png) | ![等待审批](docs/screenshots/register-dialog.png) |

| 待审批页（审批通过后刷新即可用） | 用户审批（管理员） |
| --- | --- |
| ![待审批](docs/screenshots/gate-pending.png) | ![用户审批](docs/screenshots/admin-pending.png) |

| 我的文件 | 移动端 |
| --- | --- |
| ![我的文件](docs/screenshots/files.png) | ![移动端登录](docs/screenshots/mobile-login.png) |

<img src="docs/screenshots/mobile-register.png" alt="移动端注册" width="280" /> <img src="docs/screenshots/mobile-files.png" alt="移动端文件" width="280" />

## 技术栈

| 层 | 选型 |
| --- | --- |
| 运行时 | Node.js ≥ 22.5（使用内置 `node:sqlite`，不需要编译原生模块） |
| Web 框架 | Express 4（项目唯一的 npm 依赖） |
| 数据库 | SQLite（WAL 模式），文件 `data/app.db` |
| 文件存储 | 本地磁盘 `data/uploads/<用户ID>/<时间戳-UUID>` |
| 前端 | 原生 HTML + CSS + JavaScript，无构建步骤 |
| 会话 | 随机 64 位十六进制 Token + HttpOnly Cookie，数据库只保存 SHA-256 摘要 |

## 快速开始（本地体验）

需要 Node.js 22.5 及以上版本（`node -v` 检查）。

```powershell
cd D:\jobweb
npm install
Copy-Item .env.example .env
npm start
```

打开 <http://localhost:3000>：

- 未配置微信参数时，登录页仍为微信登录界面（点击按钮会提示先在 `.env` 配置）。
- 本地开发 / 测试可在地址后加 `?dev=1`：打开 <http://localhost:3000/login?dev=1> 会显示「开发调试登录」表单：
  1. 输入 `admin` 进入（未设置 `ADMIN_OPENIDS` 时默认管理员）→ 首次会先到注册页，填写姓名与手机号提交 → 弹出「绑定成功」→ 进入系统，可以看到「用户审批」菜单。
  2. 退出登录，用 `?dev=1` 以 `zhangsan` 登录 → 注册页填写姓名、手机号 → 弹出「申请已提交，等待审批」→ 进入「账号审核中」页面，此时文件接口全部返回 403。
  3. 再以 `admin` 登录 → 用户审批 → 通过 `zhangsan`（可看到其姓名和手机号）→ 回到 `zhangsan` 页面点击「刷新状态」即可上传、下载自己的文件。
  4. 用另一个账号（如 `lisi`，注册后同样需要审批）登录，可以看到它完全看不到 `zhangsan` 的文件。

开发调试模式说明：`DEV_LOGIN` 留空时，**未配置任何微信登录参数则自动开启、配置后自动关闭**；`DEV_LOGIN=0` 可强制关闭，`DEV_LOGIN=1` 可强制开启（生产环境不要强制开启）。调试账号的 openid 形如 `dev:zhangsan`。登录页默认不显示调试登录，只有 `DEV_LOGIN` 开启且地址带 `?dev=1` 才会显示。

## 微信登录配置（正式使用）

登录页支持两种微信登录方式，可单独配置，也可同时配置（同时配置时登录页显示「扫码登录 / 快捷登录」两个页签，在微信内置浏览器中默认选中快捷登录）：

### 1. 扫码登录：微信开放平台「网站应用」

1. 登录 [微信开放平台](https://open.weixin.qq.com) 创建「网站应用」并通过审核，获得 `AppID` 与 `AppSecret`。
2. 在应用详情中把「授权回调域」设置为你的域名（例如 `files.example.com`，不带 `https://` 和路径）。
3. 将 `AppID` / `AppSecret` 分别填入 `WECHAT_APPID` / `WECHAT_SECRET`。

### 2. 快捷登录：已认证服务号网页授权

1. 在公众号后台「设置与开发 → 公众号设置 → 功能设置」中把「网页授权域名」设置为你的域名。
2. 将公众号的 `AppID` / `AppSecret` 分别填入 `WECHAT_MP_APPID` / `WECHAT_MP_SECRET`。
3. 用户在微信内打开站点链接时，登录页默认切到「快捷登录」，点击「微信快捷登录」即可一键授权，无需扫码。
   > 电脑浏览器无法完成公众号网页授权（会提示「请在微信客户端打开链接」），电脑端请使用「扫码登录」。

服务器需要一个公网可访问的域名（建议 HTTPS）。两种方式共用回调地址 `${BASE_URL}/auth/wechat/callback`，也可以用 `WECHAT_REDIRECT_URI` 单独指定。

### 3. 填写 `.env`

```ini
BASE_URL=https://files.example.com

# 扫码登录（网站应用）
WECHAT_APPID=wx1234567890abcdef
WECHAT_SECRET=网站应用AppSecret

# 快捷登录（公众号网页授权）
WECHAT_MP_APPID=wxabcdef1234567890
WECHAT_MP_SECRET=公众号AppSecret

WECHAT_MODE=qr
DEV_LOGIN=0
ADMIN_OPENIDS=
```

只配置其中一种时，登录页只显示对应的登录面板；两种都配置时显示两个页签。重启服务后生效。

> 兼容旧配置：如果只配置了 `WECHAT_APPID` / `WECHAT_SECRET` 并设置 `WECHAT_MODE=mp`，会把这组凭据当作公众号凭据使用（只有快捷登录）；要同时启用扫码登录，可另外填写 `WECHAT_QR_APPID` / `WECHAT_QR_SECRET`。

### 4. 设置管理员

管理员来源有两种，任选其一：

- **推荐：命令行提升**。先让管理员微信登录并完成姓名 / 手机号绑定，然后在服务器执行：

  ```powershell
  npm run make-admin -- list          # 查看所有微信用户（含未绑定）与 openid / 绑定信息
  npm run make-admin -- <openid或ID>  # 设为管理员并审批通过
  ```

- **环境变量**：把管理员 openid 填入 `ADMIN_OPENIDS`（多个用英文逗号分隔）。这些账号登录时自动审批通过并获得管理员权限，但仍需先在注册页填写姓名与手机号完成绑定。

> 注意：配置了微信参数但没有配置任何管理员时，启动日志会打印警告，此时没有账号可以审批其他用户，请按上面的方法设置管理员。

## 登录与注册绑定流程

```
打开站点
  │
  ├─ 未登录 ──▶ /login：扫码登录（qrconnect） 或 快捷登录（公众号 oauth2/authorize）
  │                    │
  │                    ▼
  │              微信回调校验 state / mode → 用 code 换取 openid 与资料
  │                    │
  │         ┌──────────┴──────────┐
  │         ▼                     ▼
  │   已绑定姓名+手机号        未绑定（新微信 openid）
  │         │                     ▼
  │         │              创建会话 → 302 /register
  │         │                     │  填写姓名 + 手机号 → POST /api/register
  │         │                     │  校验格式 & 手机号唯一 → 弹出「申请已提交，等待审批」
  │         │                     ▼
  │         │              待审批页（/ 显示「账号审核中」，文件接口 403）
  │         │                     │  管理员在「用户审批」通过
  │         ▼                     ▼
  └──▶ 按状态进入：approved → 文件页；pending / rejected / disabled → 对应提示页
```

- 登录成功即建立会话；未绑定用户访问 `/`、`/admin`、`/login` 都会被重定向到 `/register`；绑定完成后 `/register` 会重定向回 `/`。
- 姓名：1–30 个字符，仅允许中英文、空格、`·`、`.`、`-`；手机号：中国大陆 11 位手机号（`1[3-9]` 开头），支持输入 `+86`、空格和短横线并自动规范化。
- 手机号全站唯一：同一个手机号被其他微信账号绑定后再提交会返回 409「该手机号已绑定其他微信账号」；同一微信账号绑定完成后不能重复提交（409）。
- 提交成功后前端弹出模态对话框提示等待审批（若该账号在 `ADMIN_OPENIDS` 中已自动审批通过，则提示绑定成功），点击按钮进入待审批页；审批通过后在待审批页点击「刷新状态」即可正常使用。

## 配置项

复制 `.env.example` 为 `.env` 后修改，重启生效。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `BASE_URL` | `http://localhost:${PORT}` | 对外访问地址，用于拼接微信回调地址与判断是否启用 Secure Cookie |
| `SITE_NAME` | `文件云盘` | 站点名称（登录页、顶栏、页面标题） |
| `DATA_DIR` | `./data` | 数据目录（相对项目根目录），存放 `app.db` 与 `uploads/` |
| `MAX_FILE_SIZE_MB` | `200` | 单个文件大小上限（MB） |
| `SESSION_DAYS` | `30` | 登录会话有效期（天） |
| `TRUST_PROXY` | 按 `BASE_URL` 是否 https | 部署在 Nginx 等反向代理后设为 `1` |
| `COOKIE_SECURE` | 按 `BASE_URL` 是否 https | 强制 Cookie 仅 HTTPS 传输 |
| `WECHAT_APPID` | 空 | 微信开放平台网站应用 AppID（扫码登录）；`WECHAT_MODE=mp` 时作为公众号 AppID |
| `WECHAT_SECRET` | 空 | 对应 AppSecret |
| `WECHAT_MP_APPID` | 空 | 公众号 AppID（快捷登录，可选；与扫码登录同时配置） |
| `WECHAT_MP_SECRET` | 空 | 公众号 AppSecret |
| `WECHAT_QR_APPID` / `WECHAT_QR_SECRET` | 空 | 单独指定网站应用凭据（`WECHAT_MODE=mp` 且想同时启用扫码登录时使用） |
| `WECHAT_MODE` | `qr` | `qr`：`WECHAT_APPID/SECRET` 作为网站应用扫码登录；`mp`：作为公众号快捷登录 |
| `WECHAT_REDIRECT_URI` | `${BASE_URL}/auth/wechat/callback` | 自定义 OAuth 回调地址 |
| `ADMIN_OPENIDS` | 空 | 管理员 openid 列表，英文逗号分隔（开发模式默认 `dev:admin`） |
| `DEV_LOGIN` | 留空 | 开发调试登录开关：留空自动、`1` 强制开启、`0` 关闭；登录页需带 `?dev=1` 才显示调试表单 |
| `WECHAT_OPEN_BASE` / `WECHAT_API_BASE` | 微信官方域名 | 仅测试用，一般无需设置 |

## 审批与权限模型

**用户状态**

```
（微信登录成功，尚未填写姓名/手机号）──▶ /register 绑定 ──▶ pending（待审批）
pending ──通过──▶ approved（已通过）◀──恢复──▶ disabled（已停用）
pending ──拒绝──▶ rejected（已拒绝）
```

- 新微信用户首次授权后记录 `openid / nickname / avatar` 与会话，但 `real_name` 和 `phone` 为空，访问页面会被引导到 `/register`；提交绑定信息后才算注册完成并进入 `pending`。
- 管理员在「用户审批」页按状态筛选（待审批 / 已通过 / 已拒绝 / 已停用 / 全部），支持按**姓名、手机号、昵称或 OpenID** 搜索，可执行：通过、拒绝、停用、恢复使用。
- 审批面板只列出已完成姓名 / 手机号绑定的用户（未绑定用户不计入统计、不出现、也不能被 `POST /api/admin/users/:id/status` 审批通过，返回 409）。
- 管理员账号（`is_admin = 1`）不能在页面上被停用、拒绝或修改；管理员也不能修改自己的状态。
- 除列表、下载、删除外，未通过审批的用户调用上传接口同样返回 403（`code` 为 `pending` / `rejected` / `disabled`）。
- 每次请求都会从数据库实时读取用户状态，因此停用 / 拒绝会立即生效，无需等待会话过期。
- 拒绝或停用不会删除用户的文件；恢复后文件仍在。

**文件隔离**

- 所有文件操作都带当前登录用户条件：`WHERE id = ? AND user_id = ?`；访问他人的文件 ID 一律返回 404，不泄露文件是否存在。
- 文件列表只返回 `files WHERE user_id = ?` 的数据。
- 文件夹同样按用户隔离：列表、新建、删除都带 `user_id = ?`；往别人的文件夹上传、把文件移动进别人的文件夹、删除别人的文件夹一律返回 404。
- 删除文件夹时在同一个事务里删除文件夹记录与其下全部文件记录，再清理磁盘上的物理文件；不影响根目录和其他文件夹。
- 管理员在审批面板只能看到每个用户的文件数量和占用字节数，看不到文件名，也不能下载或删除其他用户的文件。
- 物理存储同样按用户分目录：`data/uploads/<user_id>/<时间戳-UUID>`，上传文件名只作为元数据保存，不参与磁盘路径拼接；文件夹只存在于数据库（不对应磁盘目录），文件在磁盘上仍按用户平铺存放。

## 数据存储

SQLite 数据库文件 `data/app.db`（WAL 模式），建表脚本为 `SQL/schema.sql`（服务启动时自动执行，均为 `IF NOT EXISTS`，可重复执行）：

```sql
-- 用户表（real_name / phone 非空视为已绑定；phone 非空时全站唯一）
users (id, openid UNIQUE, unionid, nickname, avatar,
       real_name DEFAULT '', phone DEFAULT '', status 'pending|approved|rejected|disabled', is_admin,
       created_at, last_login_at, registered_at, reviewed_at, reviewed_by)
CREATE UNIQUE INDEX idx_users_phone ON users(phone) WHERE phone <> '';

-- 文件夹表（每个用户自己的单层文件夹；同一用户下名称唯一，忽略大小写）
folders (id, user_id → users.id, name, created_at)

-- 文件表（folder_id 为 NULL 表示在根目录；original_name 为展示/下载名，stored_name 为磁盘文件名）
files (id, user_id → users.id, folder_id → folders.id NULL, original_name, stored_name, mime, size, sha256, created_at)

-- 会话表（id 为会话 Token 的 SHA-256 摘要，不保存明文 Token）
sessions (id PRIMARY KEY, user_id → users.id, created_at, expires_at, ip, user_agent)
```

- 旧版本数据库（`users` 表没有 `real_name / phone / registered_at` 列）启动时会自动执行 `ALTER TABLE users ADD COLUMN ...` 完成迁移；已有微信用户迁移后姓名与手机号为空，下次登录会先进入 `/register` 补全绑定信息，原有文件不受影响。
- 旧版本数据库（`files` 表没有 `folder_id` 列）启动时会自动执行 `ALTER TABLE files ADD COLUMN folder_id ...`，原有文件归入根目录。
- 物理文件位于 `data/uploads/<user_id>/`；上传过程先写入 `.part` 临时文件，成功后原子重命名，中断或超限自动清理。
- 每个文件在上传时计算 SHA-256 存入数据库。
- **备份**：停止服务后整体拷贝 `data/` 目录（数据库 + 上传文件）即可；`.gitignore` 已忽略 `data/` 和 `.env`，不会被提交进仓库。

## 接口一览

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/auth/config` | 公开 | 登录页配置（站点名、`wechatEnabled`、`wechatQrEnabled`、`wechatMpEnabled`、`devLogin`、文件大小上限） |
| GET | `/auth/wechat?mode=qr` | 公开 | 发起微信**扫码登录**（网站应用 `qrconnect`），写入一次性 `oauth_state` 与 `oauth_mode` Cookie |
| GET | `/auth/wechat?mode=mp` | 公开 | 发起微信**快捷登录**（公众号网页授权 `oauth2/authorize`，`snsapi_userinfo`） |
| GET | `/auth/wechat/callback` | 公开 | 微信回调：校验 `state` 与 `oauth_mode` → code 换 token → 拉取资料 → 登录/创建用户 → 已绑定回 `/`，未绑定跳转 `/register` |
| POST | `/auth/dev-login` | 调试模式 | 调试账号登录 `{ username }`（登录页默认不显示，`?dev=1` 可显示） |
| POST | `/auth/logout` | 登录 | 退出登录（删除服务端会话） |
| GET | `/api/me` | 登录 | 当前用户信息（含 `realName / phone / registered`）与配置；管理员额外返回 `pendingCount` |
| POST | `/api/register` | 已登录且未绑定 | 绑定姓名与手机号 `{ realName, phone }`；格式错误 400，手机号已被绑定或重复提交 409 |
| GET | `/api/files` | 已审批 | 当前用户自己的文件列表、数量、总占用；每项带 `folderId`（null = 根目录）与 `folderName` |
| POST | `/api/files` | 已审批 | 上传文件：请求体为原始字节，`X-File-Name`（`encodeURIComponent` 编码）、`X-File-Type` 请求头；可选 `X-Folder-Id` 指定目标文件夹（缺省为根目录） |
| PATCH | `/api/files/:id` | 已审批（仅本人） | 移动文件 `{ folderId: 文件夹ID | null }`，`null` 表示移回根目录 |
| GET | `/api/files/:id/download` | 已审批（仅本人） | 下载自己的文件，`Content-Disposition` 带 UTF-8 文件名 |
| DELETE | `/api/files/:id` | 已审批（仅本人） | 删除自己的文件（数据库记录 + 磁盘文件） |
| GET | `/api/folders` | 已审批 | 当前用户自己的文件夹列表（含每个文件夹的 `fileCount` 与 `fileBytes`） |
| POST | `/api/folders` | 已审批 | 新建文件夹 `{ name }`；重名返回 409，名称非法返回 400，每人最多 100 个 |
| DELETE | `/api/folders/:id` | 已审批（仅本人） | 删除自己的文件夹，同时删除其中全部文件（记录 + 磁盘），返回 `deletedFiles` |
| GET | `/api/admin/overview` | 管理员 | 已绑定用户的各状态统计、文件总数与总占用 |
| GET | `/api/admin/users?status=&q=` | 管理员 | 已绑定用户列表（含 `realName / phone / registeredAt` 与每人文件数、占用），`status` 为 `pending/approved/rejected/disabled/all`，`q` 可搜姓名、手机号、昵称、OpenID |
| POST | `/api/admin/users/:id/status` | 管理员 | 审批 / 停用 / 恢复 `{ status: 'approved' | 'rejected' | 'disabled' | 'pending' }`；未绑定用户不能通过（409） |
| GET | `/healthz` | 公开 | 健康检查 |

所有写接口（POST / PATCH / DELETE）必须携带请求头 `X-Requested-With: jobweb`，用于防止跨站请求伪造。

页面路由：`GET /login`（未登录）、`GET /register`（已登录且未绑定）、`GET /`（已绑定，未审批显示门禁页，已审批为文件页）、`GET /admin`（管理员审批页）。

## 安全设计

- **会话**：登录成功后生成 32 字节随机 Token 写入 `HttpOnly; SameSite=Lax` Cookie，数据库只保存其 SHA-256；退出登录即删除服务端会话，重放旧 Cookie 无效。
- **微信 OAuth**：随机 `state` 与登录方式 `oauth_mode` 同时写入短时效 HttpOnly Cookie 并随授权请求发送，回调严格比对二者、用后即清（无论成功失败），防止 CSRF 与重放；扫码与快捷登录分别使用各自的 AppID / AppSecret 向微信换取 token；用户资料全部按纯文本存储与输出（前端统一转义）。
- **注册绑定**：服务端复用前端同口径的姓名 / 手机号规范化与校验；手机号唯一索引 + 409 提示；更新语句带当前登录用户 ID，不能替他人绑定；未绑定用户无法调用任何业务接口（文件接口返回 403，业务写接口同样受限）。
- **上传**：`multipart` 之外采用原始字节流直传，边接收边限制大小，超限立即返回 413 并删除临时文件；空文件拒绝；文件名清洗控制字符、路径分隔符、超长与首部点号。
- **下载**：统一 `Content-Type: application/octet-stream` + `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`，避免上传的 HTML / SVG 在本站域内被执行。
- **响应头**：CSP（`default-src 'self'`、`img-src 'self' data: https: http:` 等）、`X-Frame-Options: DENY`、`Referrer-Policy: same-origin`。
- **错误信息**：访问他人资源统一返回 404；服务端 500 只返回通用提示，详情仅记录在服务端日志。

## 目录结构

```
D:\jobweb
├─ HTML/                  页面
│  ├─ login.html          微信登录页：扫码登录 / 快捷登录（路由 /login）
│  ├─ register.html       首次登录绑定账号：姓名 + 手机号 + 等待审批弹窗（路由 /register）
│  ├─ index.html          文件管理与管理员审批页（路由 / 与 /admin）
│  └─ favicon.svg         站点图标（路由 /favicon.svg）
├─ css/
│  └─ style.css           全站样式（路由 /css/style.css）
├─ js/                    全部 JS：后端 + 浏览器端脚本
│  ├─ server.js           入口：中间件、页面路由、静态资源、错误处理、启动日志
│  ├─ config.js           .env 读取与配置聚合（扫码 / 快捷登录两套微信凭据）
│  ├─ db.js               SQLite 初始化、执行 SQL/schema.sql 建表与旧库迁移、数据访问
│  ├─ auth.js             Cookie 会话、权限中间件、微信 OAuth（双模式）、调试登录、注册绑定接口
│  ├─ files.js            上传（流式限长 + sha256、指定文件夹）、列表、移动、下载、删除
│  ├─ folders.js          文件夹列表、新建（重名校验）、删除（连带删除其中文件）
│  ├─ admin.js            管理员统计、用户列表（姓名 / 手机号 / 占用）、审批 / 停用 / 恢复
│  ├─ util.js             HttpError、异步包装、文件名 / 文件夹名 / 姓名 / 手机号校验等
│  ├─ make-admin.js       命令行查看全部微信用户 / 设置管理员
│  ├─ login.js            浏览器端：登录页脚本（扫码 / 快捷页签、错误提示、?dev=1 调试登录）
│  ├─ register.js         浏览器端：注册绑定表单、校验、等待审批弹窗
│  └─ app.js              浏览器端：文件夹侧栏、上传 / 移动 / 删除、审批面板脚本
├─ SQL/
│  └─ schema.sql          建表脚本（users / folders / files / sessions + 唯一索引），启动时自动执行
├─ test/e2e.mjs           端到端测试（开发调试模式 + 模拟微信扫码 / 快捷登录 OAuth）
├─ docs/screenshots/      README 截图
├─ data/                  运行时自动生成：app.db 与 uploads/（已 .gitignore，不进仓库）
├─ .env.example
├─ package.json
└─ README.md
```

> 静态资源只下发 `/css/style.css`、`/js/app.js`、`/js/login.js`、`/js/register.js`、`/favicon.svg`；`js/` 里同放后端代码，因此**不整目录开放**，而是按白名单路由下发，`js/server.js`、`js/db.js` 等后端文件无法通过 HTTP 访问。

## 测试

```bash
npm test
```

`test/e2e.mjs` 不依赖测试框架，会启动真实服务进程与临时数据目录，共 **34 项检查**，覆盖：

- **场景一：开发调试模式**（26 项）——未登录跳转、登录页展示扫码 / 快捷登录且调试登录默认隐藏、未配置微信参数时的提示、CSRF 头校验；**新用户未绑定跳转注册页、注册输入校验、提交后待审批、重复提交 409、手机号唯一**；管理员首次也要先绑定、未绑定用户不出现在审批列表且不能被通过、管理员不能修改自己或管理员账号状态；审批通过、中文 / 二进制文件上传下载、跨用户隔离（下载 / 删除他人文件返回 404，管理员同样看不到他人文件）、普通用户越权调用管理接口、空文件 / 缺文件名 / 超限 413、磁盘无残留 `.part`、路径穿越文件名清洗、删除同步清理磁盘、拒绝 / 停用 / 恢复、页面访问控制（未绑定一律跳 `/register`、已绑定访问 `/login` 回首页）、退出登录后旧 Cookie 失效；以及文件夹与多类型上传（创建 / 重名 409 / 非法名称 400 / 跨用户隔离、压缩包 / 文档 / 图片 / 视频上传到指定文件夹、移动到文件夹与移回根目录、越权 404、删除文件夹连带清理文件记录与磁盘文件且不影响其他文件夹与根目录）。
- **场景二：模拟微信 OAuth**（8 项）——启动本地模拟微信服务器，同时验证网站应用（扫码登录）与公众号（快捷登录）两套授权参数；`state` / `oauth_mode` Cookie 缺失、不匹配、重放拦截；无效 code 报错回登录页；新微信用户首次扫码或快捷登录均跳转 `/register`，绑定姓名手机号后进入待审批；同一 openid 换用快捷登录识别为同一账号，绑定后直接回首页；`ADMIN_OPENIDS` 自动管理员（首次仍需绑定），再审批通过用户、上传下载与文件隔离。

另用无头 Edge 做了 **43 项真实页面操作检查**（登录页页签切换、注册页字段校验、提交后等待审批弹窗、详情展示与脱敏手机号、弹窗确认进入待审批页、管理员绑定与审批面板、用户刷新后进入文件页、移动端 390px 布局、浏览器控制台无报错），全部通过；`docs/screenshots/` 中的截图即由该流程生成。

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
3. **上线前检查**：扫码登录的 `WECHAT_APPID / WECHAT_SECRET`（或快捷登录的 `WECHAT_MP_APPID / WECHAT_MP_SECRET`）已填、开放平台授权回调域 / 公众号网页授权域名已设置为 `BASE_URL` 的域名、`ADMIN_OPENIDS` 或 `npm run make-admin` 已设置管理员、`DEV_LOGIN` 未强制为 `1`（配置微信后留空即自动关闭）、已配置定期备份 `data/` 目录。
4. 管理员首次扫码登录后会先进入注册页绑定姓名与手机号，随后自动获得管理员权限；其他用户提交绑定后出现在「用户审批」页等待通过。

## 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| 扫码后提示「redirect_uri 参数错误」或登录后报「无法连接微信服务器」 | 微信开放平台「授权回调域」（或公众号「网页授权域名」）与 `BASE_URL` 域名不一致；或服务器无法访问 `api.weixin.qq.com`；或 `BASE_URL` 不是外网可访问地址 |
| 微信登录后跳转到「绑定账号」页面 | 正常流程：该微信尚未绑定账号，填写姓名和手机号提交后等待管理员审批即可 |
| 提交注册提示「该手机号已绑定其他微信账号」 | 一个手机号只能绑定一个微信账号，请更换手机号或联系管理员在数据库中处理 |
| 提交注册提示「账号已完成绑定」 | 当前微信账号已经提交过姓名和手机号，直接进入待审批页等待审批即可 |
| 管理员审批列表里找不到某个刚登录的用户 | 对方还没在注册页提交姓名和手机号；提交完成后才会出现在「用户审批」列表 |
| 电脑上点「快捷登录」提示请在微信客户端打开 | 快捷登录使用公众号网页授权，只能在微信内置浏览器中使用；电脑端请切到「扫码登录」 |
| 登录页显示「服务端尚未配置微信登录参数」 | `.env` 中未填写微信 AppID / AppSecret；按「微信登录配置」填写后重启。本地开发可访问 `/login?dev=1` 使用调试登录 |
| 登录后所有人都停在「账号审核中」 | 没有管理员。执行 `npm run make-admin -- list` 找到 openid，再 `npm run make-admin -- <openid>`；或把 openid 写入 `ADMIN_OPENIDS` |
| 审批通过后页面还是审核中 | 在待审批页点击「刷新状态」，或退出后重新登录 |
| 启动报 `Cannot find module 'node:sqlite'` | Node 版本低于 22.5，升级到 Node 22 LTS 及以上 |
| 上传大文件失败 | 调大 `MAX_FILE_SIZE_MB`，反向代理同时调大 `client_max_body_size`，前端会先按配置拦截超限文件 |
| 删除文件夹后里面的文件不见了 | 删除文件夹会同时删除其中全部文件（确认框会提示文件数量），删除后无法恢复 |
| 文件夹名无法创建 | 同一用户下不能重名（忽略大小写），且不能包含 `\ / : * ? " < > \|` 等字符，最长 40 个字符 |
| 姓名 / 手机号无法提交 | 姓名 1–30 个字符，只能包含中英文、空格和 `·`；手机号为 11 位中国大陆手机号（`1[3-9]` 开头） |
| `npm run make-admin` / 数据库被占用（`SQLITE_BUSY`） | 极少发生（已设 WAL 与 5 秒忙等待），重试一次即可 |
| 端口被占用 | 修改 `.env` 的 `PORT`，或结束占用 3000 端口的进程 |
| 修改了 `.env` 不生效 | `.env` 只在启动时读取，重启服务即可；注意系统环境变量优先于 `.env` |
