# 账号体系 UI 整体重构计划

> 目标：把「账号 / 多端同步」相关的全部界面从「能用」提升到「好看且统一」——
> 以"精修统一"为方向，沿用现有「纸墨」配色令牌与宋/楷字体，不引入新色板；
> 新增一层共享 design token（`shared/tokens.css`），账号 UI 全面引用；
> 覆盖全部账号触点（顶栏按钮、账号弹窗、用户中心页、同步状态条、阅读器工具箱账号行）。
>
> 硬约束（延续既往）：**未登录零阻断**——阅读 / 写笔记 / 省察 / 阅读进度必须本地可用；
> 仅账号相关入口提示登录。任何改动不得影响既有功能与数据。

---

## 一、现状分析（基于勘察结论）

### 1.1 账号触点清单（本轮全部纳入）

| # | 触点 | 渲染处 | 样式处 |
|---|---|---|---|
| 1 | 顶栏「登录 / 账号」按钮 `#acctNavBtn` | [account.js `insertNavButton()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L533-L545)、[`renderStatus()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L491-L516) | [account.css L9](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.css#L9)（+ index.html 的 `.icon-btn`） |
| 2 | 账号弹窗（登录 / 重置 / 待确认 / 已登录面板） | [`ensureAuthModal()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L557-L571)、[`renderAuthBody()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L593-L658)、[`renderResetPanel()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L669-L704)、[`renderConfirmPanel()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L707-L767) | [account.css L11-94](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.css#L11-L94)（`.acct-*`） |
| 3 | 用户中心页 `/account` | [account.html](file:///Users/ht-2502/Documents/Code/guoxue/account.html)、[`renderAccountPage()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L925-L1031) | [account.css L119-162](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.css#L119-L162) |
| 4 | 「我的笔记」弹窗里的同步状态条 `.dm-sync` | [deep-reading.js L1353](file:///Users/ht-2502/Documents/Code/guoxue/shared/deep-reading.js#L1353)（容器） + account.js `renderStatus()` 注入内容 | [account.css L96-117](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.css#L96-L117) |
| 5 | 阅读器工具箱「云端同步」行 | [reader.js L216-217](file:///Users/ht-2502/Documents/Code/guoxue/shared/reader.js#L216-L217)（静态标记） + account.js `renderStatus()` / `findSurfaces()` | reader.css 的 `.tp-row` / `.btn`（本文件不改） |

### 1.2 视觉现状问题（重构要解决的）

1. **缺令牌层**：除配色 [palette.css](file:///Users/ht-2502/Documents/Code/guoxue/shared/palette.css) 外，间距 / 圆角 / 阴影 / 字阶 / 动效**全是散落的硬编码**；`--shadow` 只在 [index.html L32/L165](file:///Users/ht-2502/Documents/Code/guoxue/index.html#L32) 与 [account.html L25](file:///Users/ht-2502/Documents/Code/guoxue/account.html#L25) 各自重复定义。
2. **弹窗层级弱**：`.acct-head` 只是标题 + ×，无副标题/说明；表单字段（label 上置、输入框 `min-height:40px`）、错误提示（`.acct-msg.err` 仅变色）、主次按钮（`.acct-btn` 等宽 `flex:1 1 auto`）都缺层次。
3. **用户中心页信息平铺**：五张 `.acct-sec` 卡片同权重排列，「危险操作」与「账号安全」视觉压迫相当；无页头层次、无载入骨架。
4. **同步状态条样式单薄**：仅一个小圆点 + 文字 + 胶囊按钮，与账号弹窗内已登录面板的状态行**不成体系**（两处各写一遍）。
5. **可访问性缺项**：弹窗无 Esc 关闭、无初始焦点、状态文案无 `aria-live`；focus 样式在各处手写 `outline:2px solid var(--accent)`。
6. **触达尺寸不一**：顶栏 `.icon-btn` 高约 30px、账号弹窗按钮高约 40px、`.dm-sync-btn` 约 26px。

### 1.3 可对齐的既有约定（必须沿用）

- 配色令牌：`--paper / --card / --ink / --soft / --muted / --accent / --accent-deep / --accent-bg / --line / --line-strong / --dot / --on-accent`。
- 字体：正文 `Songti SC/STSong/…, serif`；标题与强调 `STKaiti/KaiTi, serif`；代码与数字 `ui-monospace/Menlo, monospace`。
- 圆角习惯：卡片 10–14px、弹窗 14–16px、控件 6–8px、胶囊 999px。
- 动效时长：`.15s–.18s`（交互）、`.22s–.25s`（抽屉/入场）。
- 主题切换：`<html data-theme="light|dark" data-pal="a..e">`，由 [appearance.js](file:///Users/ht-2502/Documents/Code/guoxue/shared/appearance.js) 与各页 head 内联脚本设置；localStorage `guoxue_theme` / `guoxue_pal`。
- 焦点样式基线：`outline:2px solid var(--accent); outline-offset:2px`。

---

## 二、设计方向（精修统一）

保持「纸墨古朴」气质，只做**层级、留白、组件统一、状态反馈**的升级：

1. 先立令牌，再让账号 UI **100% 引用令牌**（不再出现账号域内的硬编码圆角/间距/阴影）。
2. 统一三类"面"：**卡片面**（`--card` + `--line` + `--shadow-sm`）、**浮层面**（弹窗 `--shadow-lg`）、**内嵌面**（`--paper` + `--line`）。
3. 统一控件规格：输入 / 主按钮高 `--ctl-h:44px`，胶囊按钮高 `--ctl-h-sm:34px`，圆角 `--r-sm:8px`。
4. 统一状态表达：同步状态条做成**一个可复用组件**（账号弹窗已登录面板、用户中心页、我的笔记弹窗共用一套 `.dm-sync` 视觉）。
5. 危险操作降权：用户中心页「危险操作」改为可折叠 `<details>`，默认收起。
6. 补 a11y：Esc 关闭、初始焦点、`aria-live`、统一 `--focus-ring`。

---

## 三、新增令牌层 `shared/tokens.css`

**只定义变量，不写任何选择器样式**；颜色一律引用 palette 变量，本文件不写死色值（阴影除外，阴影无法用调色令牌表达，按日/暗两态给出）。

```css
/* ================================================================
   设计令牌层：间距 / 圆角 / 字阶 / 动效 / 阴影 / 控件尺寸 / 语义色
   - 仅声明 CSS 变量，不产生任何样式；供全站与账号 UI 引用
   - 颜色一律来自 palette.css（--paper/--card/--ink/...），此处不写死
   - 阴影分日/暗两态：暗色底需加深，故在 [data-theme="dark"] 覆盖
   ================================================================ */
:root{
  /* 间距（4px 基准） */
  --sp-1:4px; --sp-2:8px; --sp-3:12px; --sp-4:16px;
  --sp-5:20px; --sp-6:24px; --sp-7:32px; --sp-8:40px;

  /* 圆角 */
  --r-xs:6px; --r-sm:8px; --r-md:10px; --r-lg:14px; --r-xl:16px; --r-pill:999px;

  /* 字阶与行高 */
  --fs-xs:11.5px; --fs-sm:12.5px; --fs-md:13.5px; --fs-base:14px;
  --fs-lg:16px; --fs-xl:19px; --fs-2xl:23px;
  --lh-tight:1.35; --lh-body:1.7; --lh-relaxed:1.85;

  /* 动效 */
  --dur-fast:.15s; --dur-base:.18s; --dur-slow:.25s;
  --ease-out:cubic-bezier(.16,1,.3,1);

  /* 阴影（日间）；--shadow 为兼容既有用法的别名 */
  --shadow-sm:0 1px 3px rgba(43,36,24,.05), 0 10px 30px -18px rgba(43,36,24,.18);
  --shadow-md:0 2px 6px rgba(43,36,24,.06), 0 16px 40px -20px rgba(43,36,24,.24);
  --shadow-lg:0 20px 60px rgba(0,0,0,.25);
  --shadow:var(--shadow-sm);

  /* 焦点环与控件尺寸 */
  --focus-ring:0 0 0 3px var(--accent-bg);
  --ctl-h:44px; --ctl-h-sm:34px; --ctl-radius:var(--r-sm);

  /* 语义色（引用 palette，禁止写死） */
  --text-1:var(--ink); --text-2:var(--soft); --text-3:var(--muted);
  --surface:var(--card); --surface-2:var(--paper);
  --border:var(--line); --border-strong:var(--line-strong);
  --interactive:var(--accent); --interactive-hover:var(--accent-deep);
  --interactive-text:var(--on-accent);
}
[data-theme="dark"]{
  --shadow-sm:0 1px 3px rgba(0,0,0,.3), 0 12px 30px -20px rgba(0,0,0,.6);
  --shadow-md:0 2px 8px rgba(0,0,0,.35), 0 18px 44px -22px rgba(0,0,0,.7);
  --shadow-lg:0 24px 64px rgba(0,0,0,.6);
}
```

> `--shadow:var(--shadow-sm)` 只声明一次，暗色态会随 `--shadow-sm` 覆盖自动生效（`var()` 在使用时解析），因此无需在暗色块重复声明 `--shadow`。

---

## 四、改动清单（逐文件）

### 4.1 新增 `shared/tokens.css`（见第三节）

### 4.2 `shared/account.css`（**重写为基于令牌**）

保持文件职责与类名不变（`.acct-*` / `.dm-sync*` / `#acctNavBtn`），把取值改为令牌、重排层级：

| 区块 | 改动要点 |
|---|---|
| `#acctNavBtn` | 保持 `.icon-btn` 胶囊；新增 `.acct-on` 态（已登录）：`border-color:var(--accent); color:var(--accent-deep)`；`max-width` 由 140px 收紧为 `clamp(72px, 22vw, 132px)`，窄屏 `96px` 保持 |
| `.acct-mask` | 遮罩色改 `rgba(20,16,10,.42)` 不变；`z-index` 不变；`padding:var(--sp-4)` |
| `.acct-modal` | `max-width:420px`（原 400）；`border-radius:var(--r-xl)`；`box-shadow:var(--shadow-lg)`；`max-height:min(88dvh, 720px)` |
| `.acct-head` | 高度固定 `56px`，`padding:0 var(--sp-5)`；`.acct-title` `font-size:var(--fs-xl)`、`letter-spacing:2.5px`；新增可选 `.acct-sub`（副标题，`--fs-sm` `--text-3`）；`.acct-close` 触达扩到 `34×34` |
| `.acct-body` | `padding:var(--sp-5)`；`gap:var(--sp-4)`；窄屏 `padding:var(--sp-4)` |
| `.acct-field` | label `font-size:var(--fs-sm)`、`color:var(--text-2)`；`gap:var(--sp-2)` |
| `.acct-input` | `height:var(--ctl-h)`、`border-radius:var(--ctl-radius)`、`padding:0 var(--sp-3)`（原 `9px 12px`+`min-height:40`）；focus 用 `--focus-ring` |
| `.acct-msg` | 做成**提示块**：`padding:var(--sp-2) var(--sp-3)`、`border-radius:var(--r-sm)`、`background:var(--accent-bg)`、`color:var(--accent-deep)`；`.acct-msg.err` 同底色但字色更深（`--accent-deep`），并前置「!」字符；`.acct-msg.ok` 用中性底 |
| `.acct-actions` | `gap:var(--sp-3)`；主按钮不再 `flex:1 1 auto` 铺满，改为**按内容**排布、窄屏自动换行（`flex-wrap`） |
| `.acct-btn` | 高 `var(--ctl-h)`、`border-radius:var(--ctl-radius)`、`font-size:var(--fs-base)`、`padding:0 var(--sp-5)`；hover/`:focus-visible` 用令牌；`.acct-btn.ghost` 保持描边幽灵；`.acct-btn.danger` / `.danger-armed` 保持现有危险语义 |
| `.acct-link` | 保持文本链；hover 用 `--interactive-hover` |
| `.acct-kv` | 行距 `gap:var(--sp-3)`；`dd` 用 `--text-1`，长邮箱 `word-break:break-all`（已有）；窄屏竖排（已有） |
| `.acct-sec` | 卡片面：`background:var(--surface)`、`border:1px solid var(--border)`、`border-radius:var(--r-lg)`、`padding:var(--sp-5)`、`box-shadow:var(--shadow-sm)`、`gap:var(--sp-3)`；`.acct-sec-t` 统一为「小标题 + 细线」样式：`font-size:var(--fs-base)`、`color:var(--accent-deep)`、`letter-spacing:2px`、下加 `1px` `--border` 分隔（用 `::after` 或 `border-bottom`） |
| `.acct-page` | `max-width:640px` 保持；`gap:var(--sp-4)`；`padding:var(--sp-6) var(--sp-6) …` |
| `.acct-nav`（页头） | 与首页 `.nav` 同高 58px、同款毛玻璃与描边；窄屏 54px（已有）；品牌字号统一 `--fs-2xl` |
| `.acct-danger`（新） | 危险操作折叠：`<details>` 样式——`summary` 用 `.acct-sec-t` 同级样式 + 右侧「展开/收起」指示（`::marker` 去除，自绘 ▸/▾）；展开后内容 `gap:var(--sp-3)` |
| `.dm-sync*` | 统一为**可复用同步条**：`padding:var(--sp-3)`、`border-radius:var(--r-md)`、`background:var(--surface-2)`、`border:1px solid var(--border)`、`gap:var(--sp-2)`；圆点 `.dm-sync-dot` 4 态（`ok`/`busy`/`warn`/`off`）沿用但经令牌取色；`.dm-sync-btn` 改胶囊 `--ctl-h-sm`；`.dm-sync-text` 单行省略、窄屏可换行（已有） |
| 动效 | 保留 `acctPop`；`@media (prefers-reduced-motion:reduce){ animation:none; transition:none }` |
| 载入骨架 | `.acct-page:empty::after` 保持；新增 `.acct-skel`（`--line` 底 + 微光）用于用户中心页骨架（可选，见 4.3-⑥） |

### 4.3 `shared/account.js`（**结构微调，保持全部 ID 与行为不变**）

> 原则：只调标记与少量交互增强，**不改任何业务逻辑、ID、外部 API**。

1. **① 弹窗头部结构**（[`ensureAuthModal()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L557-L571)）
   在 `.acct-head` 版式不变的前提下，允许 `.acct-body` 首行渲染**副标题行**（由各面板自行输出，不新增容器）。

2. **② 登录 / 注册表单**（[`renderAuthBody()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L623-L657)）
   - 文案与 ID 不变；错误提示复用 `.acct-msg.err` 新块样式（无需改 JS）。
   - 顶部加一行 `.acct-sub`：「未登录也能阅读与记录，登录后可多端同步」。
   - 「忘记密码？」保持在主操作下方。

3. **③ 已登录面板（弹窗内）**（[`renderAuthBody()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L605-L618)）
   在现有内容外包一层结构：账号信息用 `.acct-kv`（已有）、同步状态用 `.dm-sync`（改为与状态条同一组件，替换现在的 `.acct-sync-line`）、主操作与「用户中心 →」入口保留；仅调 class。

4. **④ 重置 / 待确认面板**（[`renderResetPanel()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L669-L704)、[`renderConfirmPanel()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L707-L767)）
   仅把 `.acct-note` 段落的层级统一（首段引导语用 `.acct-sub`），逻辑与 ID 不动。

5. **⑤ 顶栏按钮与状态**（[`renderStatus()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L491-L516)）
   - `navBtn.classList.toggle('acct-on', isSignedIn())`（新增，用于 `.acct-on` 态）。
   - 同步状态条 innerHTML 结构不变（已含 `.dm-sync-dot/.dm-sync-text/.dm-sync-btn`），仅由新样式接管外观。
   - **不改**阅读器工具箱 `#acctCloudBtn` 的类（仍 `.btn.ghost`），避免工具箱内部按钮风格不一致（见第六节决策 D3）。

6. **⑥ 用户中心页**（[`renderAccountPage()`](file:///Users/ht-2502/Documents/Code/guoxue/shared/account.js#L925-L1031)）
   - 未登录态：单引导卡（账号）+ 本机数据卡，class 结构不变。
   - 已登录态：五块卡片顺序不变；**「危险操作」改为 `<details class="acct-danger">` + `<summary>`**，内部内容（说明、`#acctDelEmail`、`#acctDelMsg`、`#acctDeleteBtn`）原样保留 —— 绑定的 ID 与事件全部不变。
   - 各卡「云端同步」区仍用 `.dm-sync#acctPageSyncBar`（由 `mountSyncBar()` 注入）。
   - 载入骨架（可选）：`mountAccountPage()` 首次渲染前，向 `#acctPageRoot` 注入 2~3 个 `.acct-skel` 占位，`loadBooks()` 完成后被真实内容替换。**若实现，需保证 `renderAccountPage()` 首次即覆盖骨架**。

7. **⑦ 可访问性增强**（低风险）
   - `ensureAuthModal()` 中绑定 `document.addEventListener('keydown', e => { if (e.key === 'Escape' && mask.classList.contains('open')) closeAuth(); })`。
   - `openAuth()` 渲染后把焦点落到**弹窗容器**（给 `.acct-modal` 加 `tabindex="-1"`，`modal.focus()`），避免移动端自动弹键盘。
   - `.acct-msg` 元素加 `aria-live="polite"`（在各面板 `innerHTML` 中就地添加属性，不新增 ID）。

### 4.4 `account.html`

- `<head>` 在 [palette.css 之后](file:///Users/ht-2502/Documents/Code/guoxue/account.html#L18) 增加：
  `<link rel="stylesheet" href="/shared/tokens.css?v=1">`
- 版本号：[account.css?v=4 → ?v=5](file:///Users/ht-2502/Documents/Code/guoxue/account.html#L19)、[account.js?v=7 → ?v=8](file:///Users/ht-2502/Documents/Code/guoxue/account.html#L22)。
- 移除内联 [`--shadow` 定义（L24-26 的 `:root` 块）](file:///Users/ht-2502/Documents/Code/guoxue/account.html#L24-L26)，改由 tokens.css 提供。
- `<header class="acct-nav">` 结构不变（样式已统一）。

### 4.5 `index.html`

- 在 [palette.css 之后](file:///Users/ht-2502/Documents/Code/guoxue/index.html#L18) 增加 `tokens.css?v=1`。
- 移除内联 [`--shadow` 定义（L31-33）](file:///Users/ht-2502/Documents/Code/guoxue/index.html#L31-L33) 与 [暗色覆盖（L163-166 `html[data-theme="dark"]` 块）](file:///Users/ht-2502/Documents/Code/guoxue/index.html#L163-L166)，改由 tokens.css 提供（`var(--shadow)` 用法在 `.resume-card`、`.pal-menu` 处保持不变）。
- 版本号：[account.css?v=4 → ?v=5](file:///Users/ht-2502/Documents/Code/guoxue/index.html#L23)、[account.js?v=7 → ?v=8](file:///Users/ht-2502/Documents/Code/guoxue/index.html#L29)。

### 4.6 `scripts/gen_meta.py`

- `SHELL` 模板在 [palette.css 之后](file:///Users/ht-2502/Documents/Code/guoxue/scripts/gen_meta.py#L42) 增加 `<link rel="stylesheet" href="/shared/tokens.css?v=1">`。
- 版本号：[account.css?v=4 → ?v=5（L46）](file:///Users/ht-2502/Documents/Code/guoxue/scripts/gen_meta.py#L46)、[account.js?v=7 → ?v=8（L53）](file:///Users/ht-2502/Documents/Code/guoxue/scripts/gen_meta.py#L53)。
- 执行 `python3 scripts/gen_meta.py` 重新生成 6 本书的 `index.html`（daxue / zhongyong / zhixue / sushu / changduanjing / bingjian）。

### 4.7 `sw.js`

- `VERSION`：`guoxue-v57` → `guoxue-v58`（[L3](file:///Users/ht-2502/Documents/Code/guoxue/sw.js#L3)）。
- `SHELL` 列表在 [/shared/account.css 前](file:///Users/ht-2502/Documents/Code/guoxue/sw.js#L22) 增加 `'/shared/tokens.css'`。
- 拦截策略不变（`/shared/` 走网络优先，`tokens.css` 自动随新版本下发）。

### 4.8 版本号汇总（三处必须同步）

| 资源 | 旧 → 新 |
|---|---|
| `/shared/tokens.css` | 新增 `?v=1` |
| `/shared/account.css` | `?v=4` → `?v=5` |
| `/shared/account.js` | `?v=7` → `?v=8` |
| `sw.js` VERSION | `guoxue-v57` → `guoxue-v58` |

（`tokens.css` 版本号写在 `account.html`、`index.html`、`gen_meta.py` 三处 + `sw.js` SHELL；`account.css/js` 版本号写在 `account.html`、`index.html`、`gen_meta.py` 三处，其余 6 本书页由 `gen_meta.py` 生成。）

---

## 五、组件规格速查（实现时照此取值）

| 组件 | 高度/尺寸 | 圆角 | 底/边 | 文字 | 阴影 |
|---|---|---|---|---|---|
| 主按钮 `.acct-btn` | `--ctl-h` 44px | `--r-sm` | `--interactive` / 同色边 | `--interactive-text` | 无 |
| 幽灵按钮 `.acct-btn.ghost` | 44px | `--r-sm` | 透明 / `--border` | `--text-2` | 无 |
| 危险按钮 `.acct-btn.danger` | 44px | `--r-sm` | `--accent-deep` | `--on-accent` | 无 |
| 输入框 `.acct-input` | 44px | `--r-sm` | `--surface-2` / `--border` | `--text-1` | 无 |
| 卡片 `.acct-sec` | 自适应 | `--r-lg` | `--surface` / `--border` | `--text-1` | `--shadow-sm` |
| 弹窗 `.acct-modal` | ≤`min(88dvh,720px)` | `--r-xl` | `--surface` / `--border-strong` | `--text-1` | `--shadow-lg` |
| 同步条 `.dm-sync` | 自适应 | `--r-md` | `--surface-2` / `--border` | `--text-2` | 无 |
| 胶囊按钮 `.dm-sync-btn` / `.icon-btn` | `--ctl-h-sm` 34px | `--r-pill` | 透明 / `--interactive` | `--interactive` | 无 |
| 提示块 `.acct-msg` | 自适应 | `--r-sm` | `--accent-bg` | `--accent-deep` | 无 |

焦点：所有可交互元素 `:focus-visible{ outline:2px solid var(--accent); outline-offset:2px }`；
或统一 `box-shadow:var(--focus-ring)`（实现时择一，全文件保持一致）。

---

## 六、假设与决策

| # | 决策 | 理由 |
|---|---|---|
| D1 | 不引入新色板 / 新字体 | 用户选择「精修统一」，需与全站一致 |
| D2 | 新建 `tokens.css` 而非改 palette.css | 用户选择；palette 专管配色，tokens 管度量与语义，职责分离 |
| D3 | 阅读器工具箱 `#acctCloudBtn` **不改**为胶囊 | 工具箱内所有行都用矩形 `.btn`，单独改一个会破坏工具箱内部一致性；仅由 `renderStatus()` 保持文案一致 |
| D4 | 「危险操作」折叠为 `<details>` 默认收起 | 降权、减少压迫；ID 与事件不变，零功能影响 |
| D5 | 弹窗初始焦点落在容器而非输入框 | 避免移动端自动弹起键盘 |
| D6 | `--shadow` 收敛到 tokens.css，各页内联定义删除 | 消除重复定义；`var(--shadow)` 既有用法零改动 |
| D7 | 不改 `.nav` 全局顶栏 | 用户未选「全局顶栏」范围；仅动账号按钮 |
| D8 | 不动任何业务逻辑 / 同步模型 / ID / 外部 API | 重构只碰「表现层」，保证零回归 |
| D9 | 保持 `palette.css?v=6` 不变 | 本轮不修改该文件 |

---

## 七、验证步骤

1. **静态检查**：`npm run lint`（含 `shared/account.js`）→ exit 0；`python3 scripts/gen_meta.py` → 6 本书页重新生成成功。
2. **本地起服务**：`npm run dev`（端口以控制台打印为准，3000 被占用则顺延）。
3. **触点逐项回归（agent-browser，先 `open` 再 `set viewport`）**：
   - **未登录**：首页与 `/account`
     - 顶栏按钮显示「登录」；点击弹出登录弹窗（标题「登录 / 注册」、副标题、输入框、主/次按钮、忘记密码）。
     - 「忘记密码？」→ 重置面板（标题「重置密码」）；「注册」→ 待确认面板（验证码输入居中放大）。
     - Esc 可关闭弹窗；打开后焦点在弹窗容器（移动端不弹键盘）。
   - **已登录**（`GuoxueAccount.state.user = {...}` 注入 + `mountAccountPage()`）：
     - 顶栏按钮显示「账号」且带 `.acct-on`（边框强调色）。
     - `/account` 五块齐全，卡片层级一致；「危险操作」默认**收起**，展开后 `#acctDeleteBtn` 初始 disabled、输入正确邮箱启用（与既有行为一致）。
     - `/daxue/` 工具箱「云端同步」行文案与账号体系一致。
     - 「我的笔记」弹窗顶部同步条样式与账号弹窗内一致（同一 `.dm-sync` 组件）。
4. **响应式**：`set viewport 390 844`、`320 700`、`1280 900`，在 `/`、`/account`、`/daxue/` 上断言
   `document.documentElement.scrollWidth <= window.innerWidth`（无横向溢出），并目视截图确认弹窗不超出屏幕。
5. **主题**：切 `data-theme=dark` 与 5 套 `data-pal`（a–e），确认令牌与阴影在两态下均正常（尤其 `--shadow-*`）。
6. **零阻断**：未登录下 `/daxue/` 阅读渲染正常、`GuoxueReader` 就绪、笔记/省察/进度本地可写；账号状态 `anonymous` 不阻断。
7. **控制台**：全程 `agent-browser errors` 无报错。
8. **缓存**：`sw.js` VERSION 已变，刷新后确认 `tokens.css?v=1` / `account.css?v=5` / `account.js?v=8` 请求命中新版本。

---

## 八、风险与回滚

- **风险 1：删除各页内联 `--shadow` 后若 `tokens.css` 未加载** → `.resume-card`/`.pal-menu`/`.acct-modal` 阴影丢失。
  - 缓解：三处（account.html、index.html、gen_meta.py SHELL）同步新增 `tokens.css` link，并在验证步骤 8 确认加载。
- **风险 2：`.acct-actions` 由「等宽铺满」改为「按内容」，极端窄屏可能出现按钮换行** → 已用 `flex-wrap:var(--sp-3)` 兜底，验证步骤 4 覆盖 320px。
- **风险 3：`<details>` 危险操作在某些浏览器 `summary` 默认三角** → 用 `summary::-webkit-details-marker{display:none}` + `list-style:none` 处理。
- **回滚**：本重构只涉及表现层与新增文件；`git revert` 本轮提交即可完全还原，无数据迁移、无接口变更。

---

## 九、改动文件总览

**新增（1）**：`shared/tokens.css`

**修改（5 + 6 生成）**：`shared/account.css`、`shared/account.js`、`account.html`、`index.html`、`scripts/gen_meta.py`、`sw.js`，以及由脚本重新生成的 `daxue|zhongyong|zhixue|sushu|changduanjing|bingjian/index.html`（6 个）。

**不修改**：`shared/palette.css`、`shared/reader.css`、`shared/deep-reading.css`、`shared/appearance.js`、`server.js`、`lib/api-handlers.js`、`api/*`、`.env*`、`vercel.json`。
