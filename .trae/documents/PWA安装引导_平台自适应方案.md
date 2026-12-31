# PWA 安装引导 · 平台 / 浏览器自适应方案

## 一、摘要

现状：点击「安装 APP」后，除了 Chromium 家族的 `beforeinstallprompt` 原生弹窗外，其余全部落到两条粗糙分支——`isIOS()` 走 Safari 分享指引，否则弹一句「请打开浏览器菜单，选择『安装应用』或『添加到主屏幕』」。问题有五：

1. **没有浏览器区分**：桌面 Safari、Firefox、Samsung Internet、Opera、微信/QQ 内置浏览器，全部吃同一句通用文案。
2. **没有 PC / 移动区分**：桌面 Chrome 与安卓 Chrome 文案一样。
3. **已知事实错误**：iPad 的「分享」按钮在**顶部**，现有 iOS 文案却写「点击浏览器底部的『分享』按钮」。
4. **「已安装」识别不全**：已安装但用**浏览器标签页**打开时识别不到，仍会重复提示安装。
5. **弹窗未居中**：全局 `*{margin:0}` 重置覆盖了 `<dialog>` 的 UA `margin:auto`，弹窗被钉在视口**左上角**（见截图），PC 端尤为突兀。

目标：把安装引导改为**先探测环境 → 再给对应平台/浏览器的精确步骤**，并在内置浏览器（微信/QQ/UC 等）场景先引导用户「在浏览器打开」；同时补齐「已安装」识别，并把引导弹窗在 PC / 移动端**居中**。

范围（已与用户确认）：**完整矩阵** + **内置浏览器特殊处理** + **保持现有入口，只重写引导文案/弹窗** + **安装识别用轻量持久标记**（不引入 `getInstalledRelatedApps()`、不改 manifest、不加用户开关）。

---

## 二、现状分析

### 2.1 现有实现

[shared/pwa.js](file:///Users/brucewang/Documents/AIYA/guoxue/shared/pwa.js)（159 行，全量已读）：

- `isStandalone()`（L10-13）：`installed || navigator.standalone === true || matchMedia('(display-mode: standalone)')`。**只判了 `standalone` 一种显示模式**，且 `installed` 仅内存态。
- `isIOS()`（L15-19）：`/iPad|iPhone|iPod/` 或 `MacIntel + maxTouchPoints > 1`（iPadOS 被归为 iOS）。
- `install()`（L56-77）三分支：
  1. `deferredPrompt` 存在 → 原生 `prompt()`；
  2. `isIOS()` → 分享指引（**文案写「底部」**）；
  3. 其他 → 通用「打开浏览器菜单」文案。
- `showGuide(html)`（L35-54）：首次调用创建 `<dialog class="pwa-guide">`，标题固定「安装国学共读」，正文 `.pwa-guide-body`，底部固定「知道了」。
- `appinstalled` 事件（L85-89）：只设内存 `installed = true`，**刷新即丢**。
- 触发点：`[data-pwa-install]` 点击 → `install()`；底部 `pwa-tip` 轻提示条由 `maybeShowFirstVisitTip()` 在首页/专题/我的页（非阅读器）延时 4s 弹出，带「暂不」持久关闭（`guoxue_install_tip_dismissed_v1`）。

### 2.2 引导弹窗与样式

[shared/pwa.css](file:///Users/brucewang/Documents/AIYA/guoxue/shared/pwa.css)（56 行，全量已读）：`.pwa-guide[-head|-body|-foot|-close|-ok]` + `.pwa-tip*`。正文已有 `p / ol / li` 样式，**无**环境标签、无动作按钮区样式。

### 2.3 安装入口分布（不变）

| 入口 | 位置 |
|---|---|
| 页脚按钮 | [index.html](file:///Users/brucewang/Documents/AIYA/guoxue/index.html#L685)、[routes.html](file:///Users/brucewang/Documents/AIYA/guoxue/routes.html#L88)、[topics.html](file:///Users/brucewang/Documents/AIYA/guoxue/topics.html#L97)、[account.html](file:///Users/brucewang/Documents/AIYA/guoxue/account.html#L130) |
| 阅读器目录面板 | [reader.js](file:///Users/brucewang/Documents/AIYA/guoxue/shared/reader.js#L439-L440) |
| 底部轻提示条 | `pwa.js#maybeShowFirstVisitTip` |

### 2.4 现有 UA 探测能力

全仓库仅 [pwa.js](file:///Users/brucewang/Documents/AIYA/guoxue/shared/pwa.js#L15-L19) 有 `userAgent` 使用；无共享的 UA / 平台探测工具，因此**本次探测逻辑自带于 `pwa.js` 内**，不新增共享模块。

### 2.5 缓存约定

[README.md](file:///Users/brucewang/Documents/AIYA/guoxue/README.md#L335)：改了 `sw.js` 缓存清单或 `/shared/*` 静态资源，须把资源 `?v=N` 加一、`sw.js` 的 `VERSION` 加一。

---

## 三、方案设计

### 3.1 环境探测 `detectEnv()`

新增纯函数（无副作用），返回：

```js
{
  os: 'ios' | 'ipados' | 'android' | 'windows' | 'macos' | 'linux' | 'other',
  form: 'mobile' | 'tablet' | 'desktop',
  browser: 'safari' | 'chrome' | 'edge' | 'firefox' | 'samsung' | 'opera' | 'chromium' | 'other',
  inApp: null | 'wechat' | 'qq' | 'uc' | 'weibo' | 'dingtalk' | 'feishu' | 'baidu',
  canNativePrompt: Boolean   // = !!deferredPrompt
}
```

实现要点（顺序敏感，越具体的先判）：

```js
function detectEnv() {
  var ua = navigator.userAgent || '';
  var touch = navigator.maxTouchPoints || 0;
  var ipad = /iPad/.test(ua) || (navigator.platform === 'MacIntel' && touch > 1);
  var iphone = /iPhone|iPod/.test(ua);
  var android = /Android/.test(ua);

  var os = ipad ? 'ipados' : iphone ? 'ios' : android ? 'android'
    : /Windows/.test(ua) ? 'windows'
    : /Macintosh|Mac OS X/.test(ua) ? 'macos'
    : /Linux|X11/.test(ua) ? 'linux' : 'other';
  var tablety = ipad || (android && !/Mobile/.test(ua));
  var form = tablety ? 'tablet'
    : (iphone || /Mobile/.test(ua)) ? 'mobile' : 'desktop';

  // 内置浏览器优先识别（它们同时含 Chrome/Safari 关键字，必须最先判）
  var inApp = null;
  if (/MicroMessenger/i.test(ua)) inApp = 'wechat';
  else if (/DingTalk/i.test(ua)) inApp = 'dingtalk';
  else if (/Lark|Feishu/i.test(ua)) inApp = 'feishu';
  else if (/Weibo/i.test(ua)) inApp = 'weibo';
  else if (/UCBrowser|UCWEB/i.test(ua)) inApp = 'uc';
  else if (/\bQQ\/[\d.]+/.test(ua) && !/MQQBrowser/i.test(ua)) inApp = 'qq';
  else if (/baiduboxapp/i.test(ua)) inApp = 'baidu';

  var browser = 'other';
  if (/EdgA?\//i.test(ua) || /EdgiOS\//i.test(ua)) browser = 'edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'opera';
  else if (/SamsungBrowser/i.test(ua)) browser = 'samsung';
  else if (/Firefox|FxiOS/i.test(ua)) browser = 'firefox';
  else if (/Chrome\/|CriOS/i.test(ua) && !inApp) browser = 'chrome';
  else if (/Safari/.test(ua) && !/Chrome|CriOS|Chromium/.test(ua)) browser = 'safari';
  else if (/Chromium/.test(ua)) browser = 'chromium';

  return { os: os, form: form, browser: browser, inApp: inApp,
           canNativePrompt: !!deferredPrompt };
}
```

> 说明：
> - **不用** `navigator.userAgentData`（Firefox/Safari 不支持，收益低、增加分支），仅 UA 正则。
> - `iPadOS 13+` 会伪装成 `Macintosh`，靠 `maxTouchPoints > 1` 区分，这是行业通行做法。
> - iOS 上 Chrome(`CriOS`)/Firefox(`FxiOS`)/Edge(`EdgiOS`) 均为 WebKit 套壳，**都无法添加到主屏幕**，必须回落 Safari。

### 3.2 安装状态识别（已安装 → 不再打扰）

用 `isInstalled()` 取代 `isStandalone()`。判定为「已安装」的条件（任一成立）：

1. `matchMedia` 命中任一非浏览器显示模式：
   `standalone | minimal-ui | fullscreen | window-controls-overlay | tabbed`
   （实现：`['standalone','minimal-ui','fullscreen','window-controls-overlay','tabbed'].some(m => matchMedia('(display-mode: '+m+')').matches)`，并兼容旧浏览器的 `matchMedia` 不存在的情况）
2. `navigator.standalone === true`（iOS 主屏启动）；
3. `document.referrer` 以 `android-app://` 开头（旧式 TWA 启动）；
4. localStorage 持久标记 `guoxue_pwa_installed_v1 === '1'`；
5. 运行期 `installed === true`（本会话已收到 `appinstalled`）。

标记的写入与自校正：

- `appinstalled` → 写标记 `'1'`（覆盖「在浏览器菜单里手动安装」的场景）；
- 页面初始化时若命中条件 1/2/3 → 补写标记（便于同源浏览器标签页后续识别）；
- `beforeinstallprompt` 触发 → **说明当前必然未安装** → 清除标记。这是唯一可靠的反向校正信号，可避免「卸载后仍显示已安装」。

行为影响（均**沿用现状**，只是判定更准）：

- `updateButtons()`：已安装 → 按钮文案 `已安装` + `disabled`；
- `maybeShowFirstVisitTip()`：已安装 → 不弹 tip；
- `install()`：已安装 → 直接 `return`，不显示引导。

标记为**设备本地偏好**（与既有 `guoxue_install_tip_dismissed_v1` 同性质），**不参与账号同步**。

### 3.3 引导内容矩阵（核心）

`guideFor(env)` 返回 `{ title, envLabel, steps: string[], hint?, action? }`。**原生弹窗路径不进入本表**——`install()` 若命中 `deferredPrompt` 直接 `prompt()`。

| # | 环境 | 标题 | 步骤（要点） |
|---|---|---|---|
| 1 | 任意 + Chromium(Chrome/Edge/Samsung/Opera) 且 `canNativePrompt` | — | 不显示引导，直接 `prompt()` |
| 2 | `inApp != null` | 先在浏览器中打开 | ① 点右上角「…」→「在浏览器打开」；②（微信/QQ 无该选项时）点「复制链接」→ 粘贴到 Chrome / Safari 打开。附「复制链接」按钮 |
| 3 | `os`=ios/ipados 且 `browser`≠safari | 请用 Safari 打开 | ① 点「…」→「在 Safari 中打开」；② 回到 Safari 后按下方步骤安装 |
| 4 | `os`=ios/ipados 且 `browser`=safari | 安装到 iPhone / iPad | ① 点「分享」（**iPhone 在底部，iPad 在顶部**）；②「添加到主屏幕」；③「添加」 |
| 5 | `os`=android + browser=chrome | 安装到手机 | Chrome 菜单「⋮」→「安装应用」或「添加到主屏幕」 |
| 6 | `os`=android + browser=edge | 安装到手机 | Edge 菜单「…」→「应用」→「将此站点作为应用安装」 |
| 7 | `os`=android + browser=samsung | 安装到手机 | 底部菜单「≡」→「添加页面到」→「主屏幕」 |
| 8 | `os`=android + browser=opera | 安装到手机 | Opera 菜单「O」→「安装应用」 |
| 9 | `os`=android 且 `browser`=firefox | 添加桌面快捷方式 | Firefox 安卓**不支持** PWA 安装，仅能「添加到主屏幕」建快捷方式（如实说明） |
| 10 | `os`=macos + browser=safari | 安装到程序坞 | 菜单栏「文件」→「添加到程序坞」（需 macOS 14 + Safari 17） |
| 11 | `os`∈{windows,macos,linux} + browser=chrome | 安装到电脑 | 地址栏右侧「安装」图标；或菜单「⋮」→「安装国学共读」 |
| 12 | `os`∈{windows,macos,linux} + browser=edge | 安装到电脑 | 地址栏右侧「应用可用」图标；或菜单「…」→「应用」→「安装此站点」 |
| 13 | 桌面 + browser=firefox/chromium/other | 暂不支持直接安装 | 说明 Firefox 桌面不支持安装 PWA，建议换 Chrome / Edge（保留说明，不强制） |

> 标题按**形态**命名（安装到手机 / 电脑 / iPhone），比固定「安装国学共读」更贴近用户下一步动作；正文顶部另显示一枚**环境小标签**（如「iPhone · Safari」「Windows · Chrome」「微信内置浏览器」），便于用户核对。

### 3.4 弹窗渲染改造（`showGuide`）

- 标题改为可传参：`showGuide({ title, envLabel, steps, hint, action })`。
- 正文结构固定为：环境标签 `<div class="pwa-guide-env">` + 步骤 `<ol>` + 可选说明 `<p class="pwa-guide-hint">`。
- 新增可选动作区：当 `action === 'copy'` 时，底部「知道了」左侧追加「复制链接」按钮（`data-pwa-copy`），点击复制 `location.href` 并把 `.pwa-guide-hint` 文案切为「链接已复制，请粘贴到浏览器打开」。
- 保留不支持 `<dialog>.showModal` 时的 `alert` 兜底。

`install()` 新流程：

```js
function install() {
  if (isInstalled()) return;
  if (deferredPrompt) { /* 原生 prompt，逻辑不变 */ return; }
  renderGuide(guideFor(detectEnv()));
}
```

### 3.5 样式补充（`pwa.css`）

新增（放在 `.pwa-guide-*` 区块后）：

```css
.pwa-guide-env{display:inline-flex;align-items:center;gap:6px;margin:0 0 12px;
  padding:3px 10px;border-radius:999px;background:var(--accent-bg);
  color:var(--accent-deep);font-size:12px}
.pwa-guide-hint{margin-top:10px;color:var(--muted);font-size:13px}
.pwa-guide-foot{gap:10px}
.pwa-guide-copy{padding:7px 16px;border:1px solid var(--line);border-radius:999px;
  background:transparent;color:var(--soft);font-family:inherit;font-size:14px;cursor:pointer}
.pwa-guide-copy:hover{color:var(--ink);border-color:var(--ink)}
```

### 3.6 弹窗定位修复（PC / 移动端均居中）

**问题（截图实证）**：当前弹窗贴在视口**左上角**，未居中，PC 端尤其突兀。

**根因**：`<dialog>` 的原生居中依赖 UA 样式表的 `dialog{margin:auto}`；而全站全局重置
`*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}`
（[index.html#L41](file:///Users/brucewang/Documents/AIYA/guoxue/index.html#L41)、[account.html#L37](file:///Users/brucewang/Documents/AIYA/guoxue/account.html#L37)、[routes.html#L30](file:///Users/brucewang/Documents/AIYA/guoxue/routes.html#L30)、[topics.html#L32](file:///Users/brucewang/Documents/AIYA/guoxue/topics.html#L32)、[reader.css#L3](file:///Users/brucewang/Documents/AIYA/guoxue/shared/reader.css#L3)）把 `margin` 归零，导致 `dialog:modal` 的 `inset:0` 生效而 `margin:auto` 失效 → 左上角对齐。（`reader.css:3` 的 `*{margin:0;padding:0}` 同样影响 6 本书页。）

**仓库既有约定**：其它弹窗并非原生 `<dialog>`，而是自建遮罩走 flex 居中——
[.bm-mask](file:///Users/brucewang/Documents/AIYA/guoxue/shared/bookmark-card.css#L3-L11) 与 [.acct-plan-mask](file:///Users/brucewang/Documents/AIYA/guoxue/shared/account.css#L1123-L1129) 均为 `position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:20px`。

**决策**：保留原生 `<dialog>`（可访问性好、`::backdrop` 与 ESC 关闭免费），只**显式补回居中**——最小改动；不改成自建遮罩（那会牺牲原生能力、增加代码）。

```css
.pwa-guide{
  position:fixed;inset:0;margin:auto;        /* 补回被全局 * { margin:0 } 覆盖的居中 */
  width:min(420px,calc(100vw - 32px));
  max-height:calc(100vh - 48px);
  max-height:calc(100dvh - 48px);            /* 移动端 URL 栏，与 .acct-plan-dialog 一致 */
  overflow:auto;                             /* 内容超高可滚，避免溢出视口 */
  padding:0;border:1px solid var(--line);border-radius:16px;
  background:var(--card);color:var(--ink);
  box-shadow:0 20px 60px rgba(0,0,0,.22);font-family:inherit;line-height:1.8;
}
```

要点：
- `position:fixed;inset:0;margin:auto` 是「固定尺寸 + 四边归零 + 自动外边距」的标准居中手法，视觉上与 `.bm-mask` 的 flex 居中一致。
- `.pwa-guide`（选择器权重 0,1,0）> 全局 `*`（0,0,0），故 `margin:auto` 必定生效，与 CSS 书写顺序无关。
- 桌面宽屏 → 水平垂直居中；移动端 → 仍居中，宽度 `calc(100vw - 32px)` 两侧留白，`max-height` 用 `dvh` 防地址栏顶出。
- **不做**移动端底部抽屉（bottom-sheet）：本次范围是「只重写引导文案/弹窗」，居中已满足「友好」，避免过度设计。

### 3.7 版本戳升级

| 资源 | 旧 | 新 |
|---|---|---|
| `shared/pwa.js` | `?v=2` | `?v=3` |
| `shared/pwa.css` | `?v=2` | `?v=3` |
| `sw.js` `VERSION` | `guoxue-v99` | `guoxue-v100` |

---

## 四、改动清单

### 4.1 `shared/pwa.js`（主要改动）

| 位置 | 动作 | 说明 |
|---|---|---|
| L10-13 `isStandalone()` | 重构为 `isInstalled()` | 显示模式扩到 5 种 + `android-app://` referrer + 持久标记（见 3.2） |
| 新增 `isInstalled()` 内嵌标记工具 | 新增 | `readInstalledFlag()` / `writeInstalledFlag()` / `clearInstalledFlag()`，键 `guoxue_pwa_installed_v1` |
| L15-19 `isIOS()` | 替换 | 删除 `isIOS()`，新增 `detectEnv()`（见 3.1） |
| 新增常量 | 新增 | `IN_APP_NAMES` / `OS_NAMES` / `BROWSER_NAMES`（环境标签用） |
| 新增 `guideFor(env)` | 新增 | 返回 `{ title, envLabel, steps, hint, action }`，实现 3.3 矩阵 |
| L35-54 `showGuide(html)` | 重构 | 改为对象入参，渲染环境标签 + `ol` + hint + 可选复制按钮 |
| L56-77 `install()` | 重构 | `isInstalled()` 提前返回；原生分支不变；其余 `guideFor(detectEnv())` |
| L79-83 `beforeinstallprompt` | 补充 | 触发时 `clearInstalledFlag()`（反向自校正） |
| L85-89 `appinstalled` | 补充 | 触发时 `writeInstalledFlag()` |
| L100-123 `maybeShowFirstVisitTip` | 微调 | 改判 `isInstalled()`（原为 `isStandalone()`），行为不变 |
| L125-141 点击委托 | 补充 | 新增 `[data-pwa-copy]` 分支：复制 `location.href` |

### 4.2 `shared/pwa.css`

- **L2 `.pwa-guide` 重写**：补 `position:fixed;inset:0;margin:auto`、`overflow:auto`、`max-height` 增加 `dvh` 回退（见 3.6）。这是本次「PC 端不居中」的直接修复。
- 在 `.pwa-guide-close:focus-visible/.pwa-guide-ok:focus-visible`（L15）之后、`.pwa-app-suffix` 媒体查询（L16）之前，插入 3.5 的样式。

### 4.3 版本戳同步（机械替换，共 12 个文件）

`pwa.css?v=2 → ?v=3` 与 `pwa.js?v=2 → ?v=3`，出现于：

- [index.html](file:///Users/brucewang/Documents/AIYA/guoxue/index.html#L26)（css L26 / js L32）
- [account.html](file:///Users/brucewang/Documents/AIYA/guoxue/account.html#L27)（L27 / L29）
- [topics.html](file:///Users/brucewang/Documents/AIYA/guoxue/topics.html#L25)（L25 / L27）
- [routes.html](file:///Users/brucewang/Documents/AIYA/guoxue/routes.html#L25)（L25 / L27）
- `daxue|sushu|bingjian|zhixue|changduanjing|zhongyong/index.html`（各 L25 / L31）
- [scripts/gen_meta.py](file:///Users/brucewang/Documents/AIYA/guoxue/scripts/gen_meta.py#L48)（L48 / L54）
- [sw.js](file:///Users/brucewang/Documents/AIYA/guoxue/sw.js#L30)（L30 / L31）+ `VERSION`（L3）

> 只需机械替换版本号；因 `SHELL` 模板与 6 本书保持一致，**无需**重跑 `gen_meta.py`（若改了模板再用 `python3 scripts/gen_meta.py` 重生成）。

---

## 五、假设与决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 用 UA 正则而非 `userAgentData` | 覆盖面更全；`userAgentData` 在 Firefox/Safari 缺失 |
| 2 | iPadOS 靠 `MacIntel + maxTouchPoints>1` 判定 | iPadOS 13+ 的标准识别方式 |
| 3 | 探测逻辑内联在 `pwa.js` | 全站只有这一处用；避免新增共享模块（YAGNI） |
| 4 | 原生 `beforeinstallprompt` 优先，不弹引导 | 用户已确认「保持现有入口，只重写文案/弹窗」 |
| 5 | 内置浏览器给「复制链接」而非自动跳转 | 微信/QQ 不允许脚本唤起外部浏览器 |
| 6 | 安装识别用轻量持久标记 | 用户已选；不引入 `getInstalledRelatedApps()`、不改 manifest、不加用户开关 |
| 7 | 用 `beforeinstallprompt` 反向清除标记 | 唯一可靠的「未安装」信号，规避卸载后误报 |
| 8 | 对 Firefox 安卓/桌面**如实**说明能力边界 | 避免用户按不存在的菜单项反复试错 |
| 9 | 弹窗保留原生 `<dialog>`，只补回居中 | 不牺牲 `::backdrop` / ESC / 焦点管理；比重写为自建遮罩改动更小 |
| 10 | 移动端不做 bottom-sheet | 本次范围是「只重写引导文案/弹窗」，居中已足够 |

## 六、风险与取舍

- **UA 嗅探脆弱性**：UA 可被篡改/伪装 → 「关键字优先级 + 兜底分支」降低误判；最坏落到通用文案，不劣于现状。
- **iPadOS 桌面模式**（请求桌面网站）会伪装成 macOS Safari，可能误判为桌面 Safari → 影响可接受（两者都给「添加到程序坞/主屏幕」类指引），标注为已知边界。
- **持久标记的边界**：
  - 在 A 浏览器安装、用 B 浏览器打开 → 标记不共享，仍会提示；
  - 同一浏览器卸载后立即打开页面（`beforeinstallprompt` 尚未触发）→ 标记短暂残留，待其触发即自动清除；
  - Firefox 桌面不派发 `beforeinstallprompt`，卸载后标记可能残留 → 该环境本就不建议安装，影响极小。
- **文案量增大**：仅增加 JS 字符串，无新请求；`pwa.js` 体积增量预计 < 3KB。
- **弹窗居中的样式耦合**：`.pwa-guide` 的 `margin:auto` 依赖它继续用原生 `<dialog>`；若日后有人把全局 `*{margin:0}` 重置换成更高权重写法，或改走自建遮罩，需同步复核。已在注释中标明用途。
- **未覆盖**：HarmonyOS 自带浏览器、部分国产 ROM 定制浏览器 → 归入 `other` 通用分支。

## 七、验证步骤

1. **语法**：`node --check shared/pwa.js`。
2. **残留版本号**：`grep -n "pwa.js?v=2\|pwa.css?v=2\|guoxue-v99\|isStandalone\|isIOS"` 应无匹配（排除 `.trae/`）。
3. **矩阵逐项验证**（DevTools → Network conditions → User agent 覆写，逐条改 UA）：
   - `iPhone ... Version/17.0 Safari/604.1` → 「安装到 iPhone」、步骤含「底部」；
   - `iPad ... Version/17.0 Safari/604.1` → 「安装到 iPad」、步骤含「顶部」；
   - `iPhone ... CriOS/120` → 「请用 Safari 打开」；
   - `Android ... Chrome/120 ... Mobile` → 「安装到手机」+ Chrome 步骤；
   - `Android ... SamsungBrowser/23` → Samsung 步骤；
   - `Android ... Firefox/121` → 「添加桌面快捷方式」+ 能力说明；
   - `Windows ... Edg/120` → 「安装到电脑」+ Edge 步骤；
   - `... MicroMessenger/8.0` → 「先在浏览器中打开」+ 显示「复制链接」按钮；
   - `macOS ... Safari/605` → 「安装到程序坞」。
4. **原生路径**：本地 Chrome（HTTPS / localhost）清空站点数据后重进，点「安装 APP」仍直接出原生弹窗，不显示引导。
5. **已安装识别**（本次新增重点）：
   - 安装完成后，在同源**普通标签页**刷新 → 按钮仍为「已安装」且禁用、tip 不弹（依赖 `guoxue_pwa_installed_v1`）；
   - `localStorage.removeItem('guoxue_pwa_installed_v1')` 后刷新，且 `beforeinstallprompt` 未触发 → 恢复可安装态；
   - 在 Chrome 触发 `beforeinstallprompt` 的场景下确认标记被清除、按钮恢复「安装 APP」；
   - 已安装状态下点击任一入口 → 不弹引导、无异常。
6. **显示模式**：DevTools → Rendering → Emulate CSS media → `display-mode: minimal-ui` → 刷新，应识别为「已安装」。
7. **弹窗定位**（本次新增重点）：
   - **PC**：宽 1440×900 与 1920×1080 下打开引导 → 弹窗应在**视口正中**（水平垂直居中），不再是左上角；背景 `::backdrop` 变暗；
   - **移动**：DevTools 设备模式（iPhone SE 375×667、iPhone 14 Pro Max 430×932）→ 居中、宽度两侧留白约 16px、内容不外溢；
   - **内容超高**：临时把 `steps` 加到 8 条 → 弹窗不超出视口，内部可滚动；
   - **覆盖页面情形**：在 6 本书页（`reader.css` 同样有 `*{margin:0}`）与首页 / account / routes / topics 各验一遍，居中表现一致。
8. **回归**：底部 tip 条、页脚 / 阅读器目录「安装 APP」按钮文案与禁用态（`已安装`）不变。
9. **缓存**：Network 面板确认 `pwa.js?v=3` / `pwa.css?v=3` 已加载；`sw.js` 版本 `guoxue-v100`。
10. **提交**：`fix(pwa): 安装引导按浏览器与平台自适应，并补齐已安装识别与弹窗居中`，随后推送 `main`（若用户要求）。

## 八、执行顺序

1. 改 `shared/pwa.css`：先修 `.pwa-guide` 居中（3.6，**独立于 JS 改动，可单独验证**）。
2. 改 `shared/pwa.js`（`isInstalled()` + 标记工具 + 探测 + 内容矩阵 + 渲染）。
3. 改 `shared/pwa.css`：补 3.5 新增样式。
4. `node --check shared/pwa.js` 校验。
5. 批量升版本戳（12 文件）+ `sw.js` `VERSION`。
6. 残留检查 → 提交 → 推送（若用户要求）。
