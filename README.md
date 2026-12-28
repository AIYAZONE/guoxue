# 国学经典共读（Monorepo）

> guoxue.aiyazone.com — 国学经典共读的统一站点：书架首页 + 各书阅读器，单仓部署。

各经典的共读阅读器全部收录在本仓库中，
由**同一套阅读器模板**渲染各自的 `data.json` 数据。新增一本书 = 新增一个目录 + 两个数据文件，首页书架自动收录。

---

## 仓库结构

```
├── index.html              # 首页书架（读取 books.json，自动收录）
├── books.json              # 书目清单（由 scripts/gen_meta.py 生成）
├── assets/cover-textures/  # 书封纹理 SVG（波纹/等高线/同心圆/斜纹/网格/角饰）
├── vercel.json             # 旧域名 301 → 主站子路径
├── shared/
│   ├── book-cover.css      # 全站共享实体书封组件样式
│   ├── book-cover.js       # 全站共享书封模板助手
│   ├── reader.css          # 唯一一份阅读器样式（含暗色模式）
│   └── reader.js           # 唯一一份阅读器逻辑（数据驱动渲染）
├── zhixue/                 # 每本书一个目录，结构完全一致
│   ├── index.html          # 入口壳（title/主题色/favicon）
│   ├── data.json           # 全部内容数据：章节/原文(含ruby注音)/译文/注释/朱注/四视角解读/经证链/安心签/省察
│   ├── study.html          # 研读专区（结构脉络/概念词典/名句/经典互参/以经解经）
│   └── favicon.svg
├── sushu/ daxue/ zhongyong/ changduanjing/ bingjian/
└── scripts/
    ├── extract.py          # 一次性迁移工具：从旧版单文件站点抽取 data.json + study.html
    ├── gen_meta.py         # 扫描 */data.json → books.json + 各书入口壳
    └── validate.py         # 数据完整性校验（章数/译文/省察问题/meta）
```

## 本地开发

```bash
npm install
npm run dev
# 打开 http://localhost:3000/          首页书架
# 打开 http://localhost:3000/daxue/    大学阅读器
```

`npm run dev` 会启动本地服务端（含 `/api/*`），并在终端打印 Vite 风格的横幅：**Local**（本机地址）与 **Network**（局域网地址，手机连同一 WiFi 可直接打开调试）。若 `3000` 已被占用，会自动顺延到 `3001`、`3002`……**以控制台打印的地址为准**：

```text

  国学经典共读  ready in 42 ms

  ➜  Local:   http://localhost:3000/
  ➜  Network: http://10.1.94.231:3000/

  ➜  按 Ctrl+C 停止
```

默认监听所有网卡（与 Vite 的 `host: '0.0.0.0'` 一致），可用环境变量覆盖：

```bash
PORT=3100 npm run dev          # 换起始端口
HOST=127.0.0.1 npm run dev     # 仅本机访问，不暴露局域网
```

纯静态预览仍可用 `python3 -m http.server 8080`，但 `/api/*` 不可用，跨书主题索引与 AI 伴读无法工作。

## AI 伴读配置

服务端默认关闭 AI 伴读。本地启用方式：

```bash
cp .env.example .env
# 编辑 .env：AI_ENABLED=true，并填入 AI_API_KEY
npm run dev
```

当前默认按智谱 Flash 免费模型配置（零费率、免绑卡、国内直连）：

```bash
AI_ENABLED=true
AI_BASE_URL=https://open.bigmodel.cn/api/paas/v4
AI_MODEL=glm-4.7-flash           # 或 glm-4-flash-250414（延迟更低）
AI_PROVIDER_NAME=智谱清言
AI_API_KEY=你的智谱APIKey        # bigmodel.cn 控制台申请，手机号注册即可
```

智谱免费清单以官方定价页为准，`glm-4.5-flash` 已下线，旧写法 `glm-4-flash` 未必路由到免费档，建议用带日期后缀的完整模型 ID。免费档有并发限制，晚高峰可能返回 429，错峰重试即可。

伴读采用分阶段超时：连接上游 30 秒、等待首个数据块 60 秒、流式空闲 20 秒、整体 120 秒；生成较长回答时不会在固定 30 秒处被强制中断。可用 `AI_CONNECT_TIMEOUT_MS`、`AI_FIRST_TOKEN_TIMEOUT_MS`、`AI_STREAM_IDLE_TIMEOUT_MS`、`AI_TOTAL_TIMEOUT_MS` 调整（单位毫秒）；若提高整体上限，需同步提高 `vercel.json` 中 `api/socratic.js` 的 `maxDuration`。

切换服务商时同步修改 `AI_BASE_URL`、`AI_MODEL`、`AI_PROVIDER_NAME` 与 `AI_API_KEY`。

配置生效后，在任意书的阅读器中轻点段落，打开「思考与笔记」面板，切到「AI 伴读」tab 即可使用。`.env` 已加入 `.gitignore`，请勿提交真实密钥。Vercel 部署时需在 Project Settings → Environment Variables 同步这些变量。

## 账号与多端同步（可选）

站点**不登录也能完整使用**：阅读、写笔记、省察、阅读进度全部本地优先、零阻断；只有账号入口（顶栏账号按钮 / 阅读器工具箱「云端同步」/「我的笔记」弹窗状态条）在未登录时提示登录。登录后，笔记 / 省察 / 阅读进度 / 主题配色会在多端之间同步；`注音`、`分页`、`沉浸`、`伴读面板宽度` 等**设备相关偏好不同步**，以免多端互相打架。

- 账号后端使用 **Supabase（Postgres + Auth）**，免费版即可。
- 浏览器**只与本站同源通信**：前端请求 `/api/sb/*`，由 Vercel Serverless（根级函数 `api/sb.js` + `vercel.json` rewrite `"/api/sb/:path*/" → "/api/sb"`）或本地 `server.js` 反代到 Supabase，规避 `supabase.co` 在大陆被阻断；反代只放行 `/auth/v1/` 与 `/rest/v1/` 两个前缀，不会成为开放代理。
  - 说明：无框架项目里 Vercel 只把**根目录 `api/`** 下的文件注册为函数，子目录 catch-all（如 `api/sb/[...path].js`）不会生成路由、线上会 404，故采用「根级函数 + rewrite」。
  - 注意：站点开启了 `trailingSlash`，catch-all 的 rewrite `source` **必须带尾斜杠**（`/api/sb/:path*/`），否则请求被归一成 `/api/sb/xxx/` 后永远匹配不上，线上会直接返回 Vercel 平台的 404。（2026-12-14 修复线上登录 404）
- 前端 `supabase-js` 为**本地 vendor**（`shared/vendor/supabase-js@2.js`，UMD），无打包器直接 `<script src>`，不依赖 CDN。

### 环境变量

在 `.env`（本地）与 Vercel → Project Settings → Environment Variables（线上）配置：

```bash
SUPABASE_ORIGIN=https://<project>.supabase.co   # 真实 Supabase 地址，仅服务端使用
SUPABASE_ANON_KEY=<anon key>                    # 可公开；切勿填 service_role
SUPABASE_SERVICE_ROLE_KEY=<service_role key>    # 仅服务端；仅「注销账号」使用，切勿下发或提交
```

`/api/supabase-config` 只把 `url: '/api/sb'` 与 `anonKey` 下发给前端。**未配置时**前端状态为 `unconfigured`，提示「云端同步暂不可用，笔记仍保存在本机」，不加载 vendor、不发任何外部请求，本地功能零回归。

`SUPABASE_SERVICE_ROLE_KEY` 只在服务端读取，用于用户中心「危险操作 → 注销账号」时删除 `auth.users`（`sync_records` 随外键级联删除）。服务端会先用调用者的 access token 校验身份，再以 service_role 删除该用户；**未配置时该接口返回 503**，「注销账号」按钮会提示暂不可用，其余功能不受影响。

### 忘记密码 / 重置密码邮件

登录弹窗的「忘记密码？」会调用 `resetPasswordForEmail`，回跳地址为 `${站点}/account`。这依赖 Supabase 控制台的配置：

- **Authentication → URL Configuration → Redirect URLs** 需已包含站点地址（第 3 步已含 `https://guoxue.aiyazone.com/**` 与 `http://localhost:3000/**`）。
- **Authentication → Emails → Reset password 模板**需可编辑（同样要求先接自定义 SMTP，见第 4 步）。未配置模板时邮件可能不发出或被限流，前端会提示「操作过于频繁，请稍后再试」。
- 用户点击邮件链接回到 `/account` 后会自动登录并触发 `PASSWORD_RECOVERY`，页面提示「请在下方设置新密码」，在「账号安全」中填写新密码即可。

### 权益额度与兑换码（商业化 Stage 1 可选底座）

- 基础经典阅读（原文、注音、逐句译文、多视角解读、本地笔记、省察与标准 Markdown/JSON 导出）**永久免费**。
- 可在 Supabase SQL Editor 额外执行 [`supabase/migrations/0002_entitlements.sql`](./supabase/migrations/0002_entitlements.sql)，启用 `user_entitlements`、`redemption_codes` 与 `ai_usage_daily` 三张表：
  - `GET /api/entitlements`：返回当前用户的方案（`free` / `pro` / `lifetime`）、今日 AI 伴读剩余额度与加油点数（未建表或未配置时自动降级为免费版）。
  - `POST /api/redeem`：凭 `SUPABASE_SERVICE_ROLE_KEY` 在服务端校验并核销兑换码，激活「修身智囊 Pro」或 AI 加油包，解锁高额度 AI 职场推演与双链知识库完整导出。
  - `/admin`：站长兑换码生成与码池管理后台（需配置 `ADMIN_PASSCODE` 环境变量解锁），支持批量发码、实时核销状态追踪、导出 CSV 与一键复制发货文案。
  - `POST /api/trial`：免费用户每日额度用尽时**一次性领取 Pro 体验额度**（默认 3 次，写入永久加油包），每个账号仅限一次；需先执行 [`supabase/migrations/0003_trial_grant.sql`](./supabase/migrations/0003_trial_grant.sql) 增加 `trial_granted` 标记。
  - `AI_DAILY_FREE_LIMIT`（默认 `5`）与 `AI_DAILY_PRO_LIMIT`（默认 `100`）可在环境变量调整；设为 `0` 表示不限次数。`AI_TRIAL_GRANT_LIMIT`（默认 `3`）控制免费档一次性 Pro 体验额度，设为 `0` 关闭该功能。

### 数据库与鉴权（照抄版清单）

代码已全部就绪，下面 5 步只在 **Supabase 控制台**点完即可，不需要改任何代码。

| 项 | 值 |
|---|---|
| 项目 ref | `giwcgafwpapmykkehpvf` |
| 线上站点 | `https://guoxue.aiyazone.com` |
| 本地站点 | `http://localhost:3000` |
| 用到的表 | `sync_records`（同步）、`user_entitlements` / `redemption_codes` / `ai_usage_daily`（可选权益） |
| 前端调用入口 | 同源 `/api/sb/*`，由服务端反代（前端不出现 `supabase.co`） |

**第 1 步 · 建表**
Dashboard → **SQL Editor** → New query，粘贴执行 [`supabase/migrations/0001_sync_records.sql`](./supabase/migrations/0001_sync_records.sql)（以及可选的 [`0002_entitlements.sql`](./supabase/migrations/0002_entitlements.sql)）。
验证：**Table Editor** 里能看到 `sync_records`，且表名旁有盾牌图标（RLS 已开启）。

**第 2 步 · 开启邮箱登录**
Dashboard → **Authentication → Sign In / Providers → Email**：
- Enable Email provider：**开**
- Confirm email：**保持开启**（前端已支持邮箱确认，见第 5 步）
- Secure email change：开（可选）

**第 3 步 · 填站点地址**
Dashboard → **Authentication → URL Configuration**：
- **Site URL**：`https://guoxue.aiyazone.com`
- **Redirect URLs** 逐条添加：
  - `https://guoxue.aiyazone.com/**`
  - `http://localhost:3000/**`
  - `http://localhost:30*/**`（本地端口顺延到 3001/3002 时也能回跳）

**第 4 步 · 接自定义 SMTP（关键，否则真实用户收不到信；也决定第 5 步能否编辑）**
Supabase 自带邮件**只发给项目成员**且限流极严（实测返回 `over_email_send_rate_limit`），必须接自己的 SMTP。
Dashboard → **Authentication → Emails → SMTP Settings** → Enable custom SMTP：

| 字段 | 填什么（复用本站已在用的 Resend） |
|---|---|
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | Resend 的 API Key（`re_` 开头，与 jiangzhi 项目同一个即可） |
| Sender email | `contact@aiyazone.com`（`aiyazone.com` 已在 Resend 验证过） |
| Sender name | `国学经典共读` |

填完 **Save**，用页面上的 Send test email 试发一封。

> **顺序很重要：先配 SMTP，再改模板。** Supabase 官方政策（2026-06-03 起）：**新建的 free 套餐项目若仍用默认邮件服务，auth 邮件模板编辑器会被锁定**（Dashboard 变灰，Management API 返回 `entitlement_required`），配好自定义 SMTP 后才解锁。2026-06-03 之前创建的项目、以及付费项目不受影响。
> 若打开第 5 步时模板编辑器是灰的/锁住的，就是这条政策生效了——回到本步把 SMTP 配好即可解锁。

**第 5 步 · 换上确认邮件模板**
Dashboard → **Authentication → Emails → Templates → Confirm signup**：

- **Subject**：`【国学经典共读】请确认你的邮箱`（替换掉 Supabase 默认的英文 `Confirm Your Signup`）
- **Message body**：整体替换为 [`supabase/email-templates/confirm-signup.html`](./supabase/email-templates/confirm-signup.html) 的全部内容

模板已按站点配色（赭红 / 纸墨）做好，表格化布局 + 全部内联样式，兼容 QQ 邮箱、163、Gmail、Outlook；正文包含：

| 区块 | 作用 |
|---|---|
| 验证码 | 大陆网络下的**主路径**（`{{ .Token }}`） |
| 「确认邮箱」按钮 | 走 `{{ .ConfirmationURL }}` |
| 手动兜底提示 | 「按钮打不开就回来输验证码」 |
| 纯文本备用链接 + 有效期 + 非本人说明 | 专业度与安全性 |

> 变量核对（均已对照官方文档）：`{{ .Token }}` = 邮件验证码、`{{ .ConfirmationURL }}` = 确认链接，二者在 Confirm signup 模板中均有效。模板引擎为 Go `text/template`，**变量名写错不会报错**，会静默渲染成 `<no value>` 或空白——收到邮件若出现该字样即变量有误。
> 两处要核对：模板里必须有 `{{ .Token }}`（不加用户就收不到验证码）；文案写的「24 小时内有效」需与 **Authentication → 常规设置** 里的 OTP 有效期一致（默认 86400 秒）。
> **验证码位数由项目配置决定**（Authentication → Providers → Email → Email OTP Length，可设 6–10 位，默认 6）。前端不写死位数，输入框可填 6–10 位；给用户看的说明里只写「邮件中的验证码」，不写具体几位。
> 同一份模板可直接复用到 **Reset password / Magic Link / Change Email**：只把标题与按钮文案换掉，变量保持不变。

**兜底：暂时不想接邮件服务**
Dashboard → Authentication → Sign In / Providers → Email → 关闭 **Confirm email**，注册即登录（零邮件成本，但无邮箱验证）。**前端两种模式都支持，不需要改代码。**

**为什么验证码是大陆用户的主路径**
确认链接指向 `<项目ref>.supabase.co`，该域名在大陆网络可能打不开。同源反代只覆盖本站自己发出的请求，管不到邮件正文里的外链。而 **邮件验证码**走的是 `POST /api/sb/auth/v1/verify`（同一套反代），不受该阻断影响。

### 同步模型

记录级同步，云端一条记录 = `(user_id, kind, item_key)`：

| kind | item_key | 来源 |
|---|---|---|
| `note` | 笔记 `id` | `guoxue_cards_v1` |
| `ai_chat` | `book:chapterN:paraIndex` | `guoxue_ai_chats_v1` |
| `reflect` | `book:chapterN:paraIndex` | `guoxue_reflect_v1` |
| `sheng` | `book:chapterN` | `<book>_sheng_v1` |
| `progress` | `book:last` / `book:start` / `book:read:<n>` | `<book>_last_v1` / `_start_v1` / `_read_v1` |
| `setting` | `theme` / `pal` | `guoxue_theme` / `guoxue_pal` |

- 合并规则：**记录级 LWW**（按 `updated_at`，新者胜）；新增直接并集。
- 删除：用**墓碑**（`deleted:true`）由本地快照差分自动识别，可多端传播。
- 无 `updatedAt` 的键（省察 / 进度 / 设置）用边车时间戳 `guoxue_sync_ts_v1` 记录改动时刻。
- 触发时机：登录后、写入后 2s 防抖、`visibilitychange` / `focus`、每 5 分钟。失败静默降级 `offline`，恢复后自动补传，**绝不阻断本地写入**（`notifyDirty` 内部全 try/catch）。

### vendor 脚本

`shared/vendor/supabase-js@2.js` 已入库以保证离线可复现；需要更新时：

```bash
npm run vendor        # 默认从 unpkg 拉取 @supabase/supabase-js@2 的 UMD 产物
```

境内网络若拉取失败，改用 npmmirror 镜像（脚本失败时会打印同样命令）：

```bash
curl -L https://registry.npmmirror.com/@supabase/supabase-js/-/supabase-js-2.39.7.tgz -o /tmp/sb.tgz
tar -xzf /tmp/sb.tgz -C /tmp package/dist/umd/supabase.js
cp /tmp/package/dist/umd/supabase.js shared/vendor/supabase-js@2.js
```

## 修改内容的正确姿势

1. 编辑 `<book>/data.json`（或 `<book>/study.html`）；
2. `python3 scripts/validate.py` 校验；
3. `python3 scripts/gen_meta.py` 重新生成 `books.json` 与各书入口壳（书籍增删、章数变化时必须；会覆盖各书 `index.html`，手工改动请先写回 `SHELL`）；
4. 提交推送，Vercel 自动部署。

**新增一本书**：建 `<book>/data.json`（结构照抄现有书目）+ `<book>/study.html` + `<book>/favicon.svg`，
在 `scripts/gen_meta.py` 的 `CATS` 里登记分类，运行 `gen_meta.py` 即可在首页与各书工具箱出现。

## 部署与域名

- 单个 Vercel 项目绑定本仓库，`guoxue.aiyazone.com` 为主域名。
- 旧书站域名（`zhixue.aiyazone.com` 等 6 个）通过 `vercel.json` 301 重定向到
  `guoxue.aiyazone.com/<book>/`——旧域名也需绑定到本 Vercel 项目，重定向才会生效。
- 重定向后旧外链、书签、搜索引擎收录全部无损迁移。

## 阅读器功能

目录进度 / 今日共读定位 / 开始日期设置 / 分页与连续双模式 / 逐句译文 /
疑难字注音开关 / 通假字点按说明 / 朱注 / 四视角解读（点按展开所本）/ 经证链 /
安心签分享 / 章尾省察笔记（localStorage，可导出 txt）/ 站内搜索 / 夜览模式 /
顶部阅读进度条 / 键盘翻章 / 沉浸态底部顺序翻页 / 滚动监听高亮目录 / 打印样式。

首页书架、阅读器封面页、侧栏、工具箱「更多经典」与研读页标题区共用 `shared/book-cover.*`
渲染的实体书封：每本书沿用 `books.json` 的 `theme` 与 `favchar`，纹理按 `key` 白名单映射。

《大学》全书：原文区采用最初采纳的「显示译注」——顶部按钮整章展开/收起，每段就近显示「译文」与词义，无卡片、无标签、无段尾标记。章末深读区沿用 `#study` 研读页视觉语言（居中宽字距标题、`blk-title`、`sbody`、`sscard`、`cgrid`、`sheng`），承接本章脉络、导读、各家解读、朱注与省察，不再使用「讲解 / 注家解读 / 笔记」Tab。全书 11 章均已生成 `reading` 数据（`translations` / `notes` / `paragraphs` / `deepDive` / `commentaries` / `practice`），旧字段 `panels` 保留作兼容读取。《中庸》33 章也已接入同款伴读排版：译文按段就近展开，词义由朱注、串讲与注音补写，章末深读承接串讲、经证链、朱注与生活启发；旧串讲、经证链、朱注、各家解读与导读已按大学式深读区融合；逐句译文页签与省察页签因已有就近译注和省察区而剔除，旧 `panels` 只作源数据保留。其余四本书（止学、素书、冰鉴全量，长短经 64 章全量）也已接入同款伴读结构，并保留各书原生视角标签；《长短经》64 章伴读全量接入，原「本章详解」折叠区仅作兼容保留。PC 版心恢复原值（`layout 1320px` / `wrap 920px` / 沉浸态 `780px` / 侧栏 `300px`）。

## 视觉与交互规范

全站令牌集中在 **`shared/palette.css`**（首页与各书共用），其余样式只准引用变量、不准写死色值。

### 五套可切换配色

| 键 | 名称 | 主色（日间） | 气质 |
|---|---|---|---|
| `e` | 松烟朱印（默认） | `#9e2e26` | 纸墨偏印泥，印章最像真印 |
| `a` | 纸墨褐 | `#7a4d2b` | 宣纸 + 旧书，温润 |
| `b` | 朱砂 | `#9c322b` | 藏书印、朱批 |
| `c` | 黛青 | `#2a4f66` | 青衿文人，冷静 |
| `d` | 竹绿 | `#3c5f45` | 竹简茶烟，清雅 |

每套配色都有日间 / 暗色两个变体：`[data-pal="x"]` 定义日间，`[data-pal="x"][data-theme="dark"]` 覆盖暗色主色（`c`/`d` 另换冷灰中性底）。选择写入 `localStorage.guoxue_pal`，主题写入 `guoxue_theme`。

切换入口：首页顶栏「配色」下拉（按钮文案固定，前置色点表示当前配色）；阅读器「工具箱 → 阅读设置 → 主题配色」。

### 令牌表（以纸墨为例）

| 变量 | 日间 | 暗色 | 用途 |
|---|---|---|---|
| `--paper` / `--card` | `#faf8f5` / `#fff` | `#1c1915` / `#252119` | 纸色 / 卡片 |
| `--ink` / `--soft` / `--muted` | `#2b2418` / `#6b5e4a` / `#9a8d7b` | `#e9e3d5` / `#b0a693` / `#8a8070` | 正文 / 次级 / 辅助文字 |
| `--accent` / `--accent-deep` | `#8b5e3c` / `#74482b` | `#c99b6c` / `#dbae7f` | 印章、按钮、进度 |
| `--accent-bg` | `#f5efe8` | `#332a22` | 标签 / 高亮底色 |
| `--line` / `--line-strong` | `#e6dfd3` / `#d8cdb9` | `#3a342b` / `#4c4438` | 描边 |
| `--dot` | 主色极淡 | 米白极淡 | 纸面颗粒点 |

字体：正文宋体（Songti/Noto Serif），标题与书名楷体（Kaiti/STKaiti）。**新增书目不要自带配色**，一律沿用令牌；书封个性色来自 `books.json.theme`（仅接受十六进制颜色），纹理由 `shared/book-cover.js` 按 `key` 白名单选择，不在数据里写样式；大学 / 中庸 / 止学 / 素书在组件内使用定制书封色（砖红 / 绛红 / 玄墨 / 深赭檀），如需调整请改 `COVER_COLORS`。

外观属性同时挂在 `<html>` 与 `<body>` 上（`data-pal` + `data-theme`），并在 `<head>` 内用一小段内联脚本先行应用，避免暗色闪白。

导航层级（避免「首页」二义）：

- 左侧栏顶部：`← 国学经典共读`（回总站）+ 当前书 mini 书封与书名（回本书封面）+ `共 N 章 · 一天一章`；宽屏下头部 / 研读 / 搜索固定，仅目录区独立滚动
- 顶栏：面包屑 `国学经典共读 / 书名` + `封面 · 研读 · 今日 · 夜览 · 工具箱`
- 沉浸态底部：`← 上一页 / 当前位置 / 下一页 →`，按 `封面 → 研读 → 第一章 → … → 末章` 顺序跳转，不退出沉浸；移动端同条右侧提供「退出」入口
- 页脚：`📚 国学经典共读 · 更多经典 →` 指向本站根路径 `/`

阅读进度写在 `localStorage`（`<book>_last_v1`），首页据此显示「继续共读」。

## PWA（安装到主屏 / 离线阅读）

站点是纯静态的，用一个 Service Worker 做离线缓存，可在手机浏览器里「添加到主屏幕」后当 App 用。

| 文件 | 作用 |
|---|---|
| `manifest.webmanifest` | 名称、`standalone` 显示、主题色、三档图标（192 / 512 / maskable） |
| `sw.js` | 预缓存外壳、书封组件与全部书目；运行时按类型分流 |
| `shared/book-cover.css` / `shared/book-cover.js` | 全站共享书封组件，首页与阅读器均依赖 |
| `assets/cover-textures/` | 六种书封纹理 SVG，随外壳预缓存供离线使用 |
| `icons/` | `icon-192.png` / `icon-512.png`（朱砂印泥底 + 白文「国学」竖排，无边框；墨迹 190×400，四周留白 56 起）、`maskable-512.png`（整幅缩到 75%，预留启动闪屏 / 自适应图标安全区）、`apple-touch-icon.png` |
| `favicon.svg` | 标签页用：朱砂底 + 单字「学」——16～38px 下双字必糊，故这里只留一字；首页顶栏为纯文字品牌标识 |
| `scripts/logo/` | 站徽源文件（SVG + 导出说明），字体用马善政毛笔楷书，OFL 授权可商用 |

缓存策略：

- **安装期**：预缓存首页、共享 CSS/JS（含书封组件）、纹理 SVG、图标，再读 `books.json` 动态铺开每本书的入口页 / `data.json` / `study.html`——**新增书目不需要改 `sw.js`**
- **页面导航**：network-first，断网回退同地址缓存，再退回首页
- **`data.json` / `study.html`**：network-first，保证勘误与新增章节即时可见
- **`/shared/*`**：network-first，避免改版后新 DOM 配旧 CSS
- **图标 / 书封纹理 / favicon / manifest**：cache-first + 后台更新

改了 `sw.js` 的缓存清单或策略时，把 `VERSION` 加一（如 `guoxue-v2`），旧缓存在 `activate` 中自动清理。

`vercel.json` 已为 `/sw.js`、`/manifest.webmanifest` 设置 `must-revalidate`，避免 CDN 缓存住旧版本。

本地验证离线：浏览器 DevTools → Network → Offline，刷新任意书籍页仍可翻章；或 `curl` 检查 `/manifest.webmanifest` 与三张图标均为 200。

## 迁移说明

本仓库由原 7 个独立仓库（6 部书 + 导航页）合并而来，内容数据于 2026-11 用
`scripts/extract.py` 从旧版 `index.html` 中无损抽取，`validate.py` 校验通过：

| 书 | 章 | 译文句 | 注释 | 解读组 | 朱注章 |
|---|---|---|---|---|---|
| 止学 | 10 | 100 | 102 | 60 | 0（伴读 10） |
| 素书 | 6 | 132 | 0 | 6 | 0（伴读 6） |
| 大学 | 11 | 106 | 54 | 41 | 11（伴读 11） |
| 中庸 | 33 | 294 | 0 | 165 | 33（伴读 33） |
| 长短经 | 64 | 45* | 51 | 33 | 0（伴读 64/64） |
| 冰鉴 | 7 | 156 | 89 | 7 | 0（伴读 7） |

\* 长短经原站仅 16 篇核心章有逐句译文，余者只有原文与串讲。

伴读（`reading`）覆盖说明：各书均已按中庸式伴读结构接入——大学（11 章全量）、
中庸（33 章全量）、止学（10 章全量）、素书（6 章全量）、冰鉴（7 章全量）；
长短经已接入 64 章（全量）：第一批核心 16 章（1-6、9、10、12-15、17-19、41）、第二批权术短章 12 章（24、25、26、28、30、31、34-39）、第三批政论三章（7 论士、8 政体、11 德表）、第四批兵略十三章（44 道德、46 教战、52 料敌、53 势略、54 攻心、55 伐交、56 格形、57 蛇势、59 围师、60 变通、62 奇兵、63 掩发、64 还师）、第五批八章（43 结营、45 禁令、47 天时、49 水火、50 五间、51 将体、58 先胜、61 利害）、第六批五章（22 钓情、23 诡信、27 诡顺、32 昏智、33 卑政）与第七批三章（21 时宜、40 定名、42 练士）、第八批一章（29 运命）、第九批一章（16 正论）、第十批一章（20 惧戒，168 段全量）、第十一批一章（48 地形）——长短经 64 章伴读全量接入。
各书保留原生视角标签：中庸/大学用「程朱理学·陆王心学·现代视界」，止学用
「道家/儒家/权谋/以史为鉴」，冰鉴用「识人视角」，素书用「黄老视角·历史回声」，
长短经用「知人任贤·王霸之辨·经权之辨·现代启示」。校验配置由各书
`data.json` 的 `meta.requireReading / requireResonance / requiredDeepDiveLabels`
等字段驱动（见 `scripts/validate.py`）。

旧仓库（zhixue/sushu/daxue/zhongyong/changduanjing/bingjian）将归档并由 README 指向本仓库。
