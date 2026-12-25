# 星光粒子圣诞树 · QA 验收总结（第二阶段：12.4s 压缩开场 + 手机树缩小/祝福语放大）

> **最终结论：PASS** — 自动检查 **282/282** 全部通过（浏览器 **239** + 静态 **43**），阻塞失败 **0**，自动 P0/P1/P2 失败 **0/0/0**；人工逐张目检 **P0 = 0、P1 = 0**，保留 **7 项非阻塞 P2**（3 项开场 + 4 项历史美术/氛围，均不影响验收）。单文件离线版 `npm run test:single` **29/29**（不计入 282 项）。
>
> 全量运行：2026-12-25 18:30 冻结版，`node tests/browser-qa.mjs`，Chrome 159 headless + SwiftShader，耗时 **297.9s**（intro 101s / desktop 121s / mobile 28s / low 18s / auto 30s，另 static 43 项），`QA_RESULT: PASS`。源码定稿：Lead 冻结（`IntroLights.js` 15:59:11 起未再改；移动端 `fitWidth 13.2` / `narrowGreetingScale 0.70` / `narrowGreetingY -2.45` / 窄屏 `uGain 1.18`）；单文件 `starlight-christmas-tree.html` 18:15 重建（736,570 B）。

---

## 1. 环境、参数与方法

| 项 | 值 |
| --- | --- |
| 主机 / Node | Windows，Node **v24.14.1**（内置 WebSocket，零 npm 依赖） |
| 浏览器 | **Chrome 159.0.8154.113**，`--headless=new` + ANGLE/SwiftShader（`--enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader`） |
| 渲染器 | `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`；WebGL2 正常、无 context lost |
| 开场段（自然播放 / seek） | 默认 URL `?quality=high&adaptive=0`，**1280×720**；真实计时/跳过/重播走自然播放；关键帧用 `window.__XMAS__.seekIntro(t, true)` 定格 |
| 桌面基线 | `?quality=high&adaptive=0&intro=0`，**1440×900**，DPR 1，`prefers-reduced-motion: no-preference` |
| 移动端基线 | `?quality=high&adaptive=0&intro=0`，**390×844**，`mobile:true` + 触摸模拟 |
| 移动端开场 | 默认 URL，**390×844**，`mobile:true` + 真实触摸；`seekIntro(1.4)` 定格 playing 截图，恢复后真实触摸 skip |
| 低画质 | `?quality=low&adaptive=0&intro=0`，1440×900 |
| 默认 auto | `?intro=0`，1440×900；SwiftShader 下自动判定 `tier=low`、`adaptiveLevel=0`、9672 粒 |
| 额外视口 | resize 1440×900 → **1100×700** → 1440×900；**1920×1080**；均无溢出 |
| reduced-motion | `prefers-reduced-motion: reduce`（`Emulation.setEmulatedMedia`）+ `?quality=low&adaptive=0`（**不带** intro=0）；直达 finale、`autoRotate=false` |
| 时间线（冻结版） | orbit 0–1.55 / ground 0.9–2.45 / ascent 1.55–2.95 / wave 2.2–7.15 / gather 3.2–6.8 / starIn 5.75–6.65 / burst 7.55–8.5（峰 7.91）/ **layout 9.0–11.4** / **total 12.4**；爆闪后 0.5s 即落款 |
| 单文件离线版 | `npm run test:single` → **29/29**（file://，自然 finale introElapsed 11.57s；独立检查，不替代 282 项源码版 QA） |
| 服务 / 清理 | 自动空闲端口启动 `node serve.mjs`；结束后清理 Chrome / 服务 / 临时 profile；无 favicon 404 |

**开场关键帧采集方法**：预演阶段曾发现 `Page.startScreencast` 帧到达相对 wall/elapsed 滞后约 **0.8–1.4s**，按到达时间映射会产生相位误判（已撤回）；正式 QA 一律：**自然播放做真实计时、skip/replay、finale 状态与 UI 校验；关键帧用 `seekIntro(t,true)` 定格后 `Page.captureScreenshot`**；12.0s 关键帧用**自然播放的 settled finale 静帧**；不使用 screencast。`seekIntro` 后 `introPaused=true`、`introPlaying=false`、`introElapsed` 与目标误差 0.00s，`resumeIntro()` 可继续到 finale。

> 低帧率说明：`introElapsed` 用 `Math.min(rawDt, 0.25)` 累计。本期自然播放 intro 起点→finale：**wall 11.67s / introElapsed 11.52s**（差 0.15s），finalizing 首帧 wall 9.15s / elapsed 9.01s，fps≈5.8，不存在被 `dt` 钳成慢动作；若设备帧率低于 4fps 会略慢于真实时间（非 0.05 钳制型慢动作）。与 Lead 单文件实测 11.62s 一致。

---

## 2. 自动检查结果（282/282）

| 段 | 检查数 | 通过 | 说明 |
| --- | --- | --- | --- |
| static | 43 | 43 | 文件/importmap/无外链/file://、DOM ID、README 启动命令、ES import、新模块/新 ID/`__XMAS__` API |
| intro | 72 | 72 | 12.4s 真实计时、状态机/UI、replay、skip、seek 关键帧（17 张）、finalizing 9.8/10.6、finale、reduced-motion、移动端 playing→skip→finale |
| desktop | 99 | 99 | `?intro=0` finale 基线、四主题、密度、自动旋转/速度/闪烁/辉光、雪、复位、面板开合、focus、resize、1920、鼠标唯一 |
| mobile | 41 | 41 | finale 基线、面板默认收起/打开/关闭/重开、触摸、控件、无溢出、触控目标 ≥40px、**树缩小/祝福语带**新检查 |
| low | 14 | 14 | `?low` 粒子 9672（high 25694 的 37.6%）、轻量徽标、finale 构图、面板、无错误 |
| auto | 11 | 11 | 默认 auto 判定 low、自适应窗口稳定、`?theme=ice&intro=0` |
| global | 2 | 2 | 全部同源（288 次请求 / 41 URL）、必需截图 34 张齐全且尺寸正确 |
| **合计** | **282** | **282** | **浏览器 239 + 静态 43**；阻塞失败 0 |

### 2.1 开场（intro，72/72）

**真实计时（自然播放，不 seek、不截图）**

| 指标 | 实测 |
| --- | --- |
| intro 起点 → finalizing | wall 9.15s / introElapsed 9.01s（layout 9.0 起） |
| intro 起点 → finale | **wall 11.67s / introElapsed 11.52s**（差 0.15s；≈11.4s 落定） |
| intro 采样数 / 末段 fps | 159 次 / 5.8fps（SwiftShader） |
| 状态字段 | `introElapsed/introProgress/finaleProgress/introComplete/introPlaying/introPaused/introSkipped/introMode/layoutProgress/treeOffsetX/greetingProgress` 全部存在 |
| `?intro=0` 直达 | desktop/mobile/low/auto 四段均验证：`introComplete=true, introMode=finale, introSkipped=true, introPlaying=false, layoutProgress=1, treeOffsetX=4.9(宽屏)/0(移动), greetingProgress=1` |

**状态机 / UI（自然播放 + seek）**

| 阶段 | 断言结果 |
| --- | --- |
| playing（自然启动 & seek 0.5/1.0/2.2/5.6/7.2/7.85/8.4） | body `is-intro-playing...`；仅 `#skip-intro` 可见（1280：x=1118,y=7,131×40；移动 101×42）；title/h1/launcher/replay/hint/corner 全隐、面板收起；`introPaused=true` 时 `introElapsed` 700ms 不变 |
| finalizing（自然首帧 + seek 9.8 / 10.6） | body `is-finalizing`；9.8s：layout=.333、offX=1.270、greet=.259；10.6s：layout=.667、offX=3.630、greet=.741；标题可见（`is-title-settled`）、skip/launcher/replay/hint/corner 全隐、面板收起 |
| finale（自然 settled + seek 11.8） | body `is-finale`；title/h1/launcher/replay/hint/**corner** 可见、skip 隐藏、面板收起；无 DOM 重叠、全在视口、无溢出；`treeOffsetX=4.900`、`layoutProgress=1`、`greetingProgress=1`；标题右缘 436px < 树中心 819px；11.8s 定格亦为 finale |
| 关键帧时间 | 17/17 张；16 张 seek 与目标误差 **0.00s** + 12.0s 自然 settled（实测 12.07s）；全部非全黑 |
| 开场阶段内容启发式 | 0.5s 中心亮部 89.1%/mean 118.0；1.0s 中心 100%/194.8；2.2s 地面 117.4/75.1%；3.4/4.2/4.8s 树冠 26.5→41.5→57.1%；5.6s 树冠亮部 81.5%、暖金 22.5%；7.85s meanLuma 111.7（7.2s 的 2.79×）、亮部 63.8%；7.2/8.4/11.8s 暖金 11.7/11.2/9.7% |
| 真实点击 replay | 鼠标命中 `#replay-intro`（`hit=svg`，`hitSelf=true`）：进入 playing、`introSkipped=false`、treeOffsetX≈0、greeting≈0、标题隐藏、面板收起、skip 出现、launcher/replay 隐藏 |
| 真实点击 skip | replay 后 playing（elapsed 0.71）真实鼠标点 `#skip-intro`（命中 `SPAN.skip-intro__label`）：立即 `introSkipped=true/introComplete=true/introMode=finale`，延迟 **0.00s**；finale UI 正确、无重叠 |
| skip 后再次 replay / `resumeIntro()` | 真实鼠标点击复现 playing；从 seek 11.0（finalizing）恢复自然播放在 finale 落定（`introPaused=false`、`introComplete=true`） |
| reduced-motion | 直达 finale（`introComplete=true, introSkipped=true`）、`autoRotate=false`、tier=low/9672、标题/launcher/replay/hint/corner 可见、skip 隐藏、面板收起；`intro-reduced-motion.png` |
| 移动端开场 | `seek(1.4)` 定格截图：`is-intro-playing`，仅 skip 可见；`resumeIntro()` 后真实触摸 skip（elapsed 1.816，命中 label，延迟 0.01s）→ finale：标题/launcher/replay/hint/corner 可见、skip 隐藏、树居中 `treeOffsetX=0`、`cameraDistance=41.481`、greeting=1、面板收起、无重叠/无溢出 |

### 2.2 桌面基线（desktop，99/99；`?quality=high&adaptive=0&intro=0`，1440×900）

- 加载：`#loader` 1440×900 捕获（进度 42%，含中文标题），ready 后自动消失；桌面/移动端 favicon 404 = 0。
- 标题：`h1` 含「星光粒子圣诞树」，54px，`rgb(255,229,181)`，可见且在视口内；`.title` 容器可见。
- finale 默认：**面板默认收起**、launcher 可见；真实鼠标点击 launcher 才展开；树右移 4.900、标题左、祝福语左（introGreeting 亮部约 3.9%、暖金 2.2%）、launcher/replay/hint/corner 同框、无重叠/无溢出。
- 主题：4 个按钮（137×58）真实鼠标逐一切换；`state.theme`、`aria-pressed`、`html[data-theme]`、CSS `--accent` 同步；四主题均 finale 面板收起构图，与 golden 像素差 meanAbsDiff 11.1–15.2、changedFrac 15.9%–61.8%；切换后关面板再截图。
- 自动旋转默认开：4.54s Δ=0.224rad（0.049rad/s）；真实点击关闭后 Δ≈0；可再开。
- 速度 0→1.0→恢复 32%；文本回读一致；100% 时 0.134rad/s > 默认 0.047rad/s。
- 闪烁 0/100、辉光 0/100：state/文本一致；辉光 0→100 画面 meanLuma 34.5→64.3、veryBright 0.170%→0.820%。
- 密度 40/140/100：10278 / 35972 / 25694（0.400 / 1.400 / 1.000×）；文本与计数同步；无错误。
- 飘雪：真实鼠标关/开；拖拽/滚轮/复位：cameraDistance **30.204 → 39.843 → 复位 30.204**。
- 面板：真实鼠标关闭/再打开（rect x=1080,y=27,328×831）；面板打开时树左/中部仍可见。
- focus-visible：Tab 13 次、9 次可见焦点样式；resize 1100×700 与恢复、1920×1080 均无溢出、finale 布局正常；指针日志全部 `mouse`，无 JS 兜底。

### 2.3 移动端基线（mobile，41/41；`?quality=high&adaptive=0&intro=0`，390×844）

- 标题 31.98px、可见不截断；finale：标题/launcher(42×42)/replay(42×42)/hint/corner 无重叠、无溢出、skip 隐藏、面板默认收起；`treeOffsetX=0`、greeting=1。
- **树缩小（新）**：`cameraDistance=41.481`（旧 37.40；fitWidth 13.2），`mobile-tree-scale` 通过；`mobileTree` 区域亮部 60.7%、暖金 12.6%，树形清晰、周围留白更大。
- **祝福语放大（新）**：`mobileGreeting` 区域（x 0.26–0.74 / y 0.81–0.93）亮部 71.9%、暖金 3.3%（含光池内缘）；暖金包围盒近似 **242×100**（`x≈70,y≈655`，含少量光池金边，仅记录）。肉眼：两行明显更大、`Merry Christmas` 更清楚；仍叠光池、`2026` 偏淡（INTRO-03 保留 P2）。
- 真实触摸 launcher 打开面板：rect x=10,y=176,370×658（78% 高度），完整在视口内、无溢出；`aria-expanded` 同步。
- 控件：密度 60→100%（15416→25694）、速度 70%、闪烁 80%、辉光 70%、雪、主题 ice→golden、自动旋转关、复位——全部真实触摸，无 JS 兜底；触控目标均 ≥40px（launcher/replay 42、close 44、reset 328×46、开关 328×48、主题卡 160×62）。
- 关闭面板（触摸，251ms 轮询通过）→ launcher 恢复；再次触摸打开；Esc 可关闭；全流程无错误。

### 2.4 低画质 / 默认 auto（low 14/14、auto 11/11）

- low：`?quality=low&adaptive=0&intro=0`，tier=low，粒子 9672 / high 25694 = **0.376**；轻量徽标「轻量模式」可见；finale 面板收起、树右移、祝福语区亮部约 3.8%；真实鼠标打开面板截图；无错误。
- auto：`?intro=0` → 自动 tier=low（quality=low, adaptiveLevel=0, 9672 粒），7s 内未变化；canvas/ready 稳定；`default-auto.png` 为 finale 面板收起。
- `?quality=low&adaptive=0&theme=ice&intro=0` → theme=ice、按钮选中、finale 直达、标题可见、面板收起、文本「轻量模式」。

### 2.5 错误 / 告警 / 外链

- **console.error = 0，pageerror = 0，Log error = 0，失败请求 = 0，HTTP 4xx/5xx = 0，外部请求 = 0**；288 次网络请求 / 41 个 URL 全部同源或 data/blob/about；favicon 404 = 0。
- **consoleWarnings = 4**，全部为 SwiftShader 的 `GL Driver Message (OpenGL, Performance, ...): GPU stall due to ReadPixels`（`Page.captureScreenshot` 读回像素触发；其中 1 条带 "this message will no longer repeat"），**非页面缺陷/非 console.error**；无 shader 编译错误、无 WebGL 警告。
- 静态：43/43；单文件离线版：29/29（见 §2.6）。

### 2.6 单文件离线版（独立检查，不计入 282 项）

`npm run test:single`（`tests/single-file-check.mjs`，`file://starlight-christmas-tree.html`，18:15 重建版）：**29/29 通过** — 自动开场→真实点击跳过→finale；四主题；密度/闪烁/辉光/速度滑杆；自动旋转/飘雪开关；滚轮缩放/复位；重播后自然播完；移动端 390×844 finale/抽屉开关/无横向溢出；无 http(s) 外部请求、无 importmap/外部入口残留、无 console.error/pageerror/log error。**自然 finale introElapsed 11.57s**（与源码版 11.52s 一致；Lead 单文件实测 11.62s）。

---

## 3. 逐张目检结论

### 3.1 开场关键帧（1280×720；`qa/intro-*.png`，17 张；新 12.4s 节奏）

| 时间 | 文件 | 目检结论 |
| --- | --- | --- |
| 0.5s | `intro-01-0.5s-orbit.png` | 4 条不同倾角椭圆星轨 + 中心光核 + 十字星芒；skip 右上；无标题/面板；好 |
| 1.0s | `intro-02-1.0s-orbit.png` | 星轨/光核/竖光束达峰值；成环、核心白亮但不脏；好 |
| 1.6s | `intro-03-1.6s-ground.png` | 星轨淡出，地面蓝白+暖金光池与涟漪亮起；好 |
| 2.2s | `intro-04-2.2s-ascent.png` | 6 股金色粒子光柱从光池升起、清晰可辨；好 |
| 2.8s | `intro-05-2.8s-ascent.png` | 金柱更宽、地面光池稳定；wave 起势；好 |
| 3.4s | `intro-06-3.4s-vortex.png` | 左右粒子帘幕、中心略空（P2 INTRO-01） |
| 4.2s | `intro-07-4.2s-vortex.png` | 粒子云加宽、中心填满，向树位收束；仍偏云团/漏斗 |
| 4.8s | `intro-08-4.8s-vortex.png` | 粒子云覆盖树位、漏斗感明显；绕核弧线不抢眼（P2） |
| 5.6s | `intro-09-5.6s-tree.png` | 树体大部分成形（下层+彩球可辨、星未全亮）；好 |
| 6.4s | `intro-10-6.4s-tree.png` | 树形完整、星亮起、上层枝裙可辨；好 |
| 7.2s | `intro-11-7.2s-tree.png` | 成品树+星+地面光环稳定；好 |
| 7.85s | `intro-12-7.85s-burst.png` | 爆闪峰值：满屏金白粒子+放射光+白色核心（meanLuma 111.7、亮部 63.8%）；好 |
| 8.4s | `intro-13-8.4s-after-burst.png` | 爆闪退场、余辉渐落、树/光环/星可辨；0.5s 后即落款，节奏紧凑 |
| 9.8s | `intro-14-9.8s-layout.png` | 标题已现（左，完整可读）、树开始右移、skip/launcher/replay/hint/corner 全隐、面板收起；好 |
| 10.6s | `intro-15-10.6s-layout.png` | 树右移中、左侧祝福语收束成云、标题完整；好 |
| 11.8s | `intro-16-11.8s-finale.png` | finale：标题左、祝福语清晰、树右移、星、光池随树、launcher/replay 右上、hint 左下、corner 右下（1280 可见）、无重叠；好 |
| 12.0s | `intro-17-12.0s-finale.png` | 自然 settled finale：与 11.8s 一致、气定神闲；好 |

额外目检帧（`qa/intro-extra-*.png`，9 张）：0.30s（星轨更早可见）、2.60s（金柱更宽）、3.60s/4.10s（旋涡中段）、6.10s（树+星成形中）、7.50s（爆闪前）、8.10s（爆闪余辉）、9.50s（finalizing 开头、标题刚现）、11.00s（落款收束、祝福语成形中）——与关键帧结论一致；**不再有旧版 14–16.4s 的“树转完等字”空档**。

### 3.2 基线 / 移动端 / 主题 / 其他

- `desktop-hero.png`：golden finale、自动旋转开启、面板收起；标题左、祝福语左、树右、corner/hint/launcher/replay 同框。
- `desktop-golden/ice/classic/aurora.png`：四主题均 finale 面板收起构图；树右移、标题/祝福语配色随主题；辨识度好。
- `desktop-panel-closed.png` / `desktop-panel-open.png`：面板开合证据；面板打开覆盖右侧树景属浮层预期取舍。
- `resize-1100x700.png` / `desktop-1920x1080.png`：标题/祝福语/树/光池比例协调，无溢出；1100×700 的 corner 在右下（放大可辨）。
- `desktop-loader.png` / `mobile-loader.png`：加载遮罩含中文标题/进度/副标，正常淡出。
- `mobile-golden.png` / `mobile-intro-02-finale.png`：**树更小更舒展**（星顶 y≈190、树根≈620；两侧留白明显）；**祝福语更大**（`Merry Christmas` 约 180px 宽、两行 y≈700–755）；launcher/replay 右上、hint(y=816)/corner(y=820) 底部、无重叠/溢出；**仍叠在地面光池/光环高亮区，2026 偏淡**（INTRO-03 改善但保留 P2）。
- `mobile-panel.png`：底部抽屉 370×658（78% 高）、背景模糊、关闭按钮与标题/树不重叠；主题区需在抽屉内滚动（预期）。
- `low-quality.png` / `default-auto.png`：低画质树偏疏但树形/星/光环/标题/祝福语完整；`default-auto` 判定 low；均无异常。
- `intro-reduced-motion.png`：1440×900 直达 finale；面板收起、corner 可见、祝福语清晰。
- 全流程无黑帧/过曝异常（7.85s 峰值中心白热为设计强闪）。

### 3.3 人工目检遗留（P2，非阻塞；详见 `qa/manual-issues.json`）

| ID | 内容 | 严重度 |
| --- | --- | --- |
| INTRO-01 | 3.4–4.8s 旋涡：比旧版更连续、4.2s 起中心更满，但**静态帧仍是云团/漏斗多于清晰绕核弧线**，3.4s 仍偏左右帘幕 | P2 |
| INTRO-02 | 地面光池在成品展示/落款阶段（8.5–11.8s）仍偏大偏亮（gain .52 已柔化；可接受，可再降到 .48 或缩半径） | P2 |
| INTRO-03 | **移动端祝福语已放大/提亮/下移**（scale .70 / Y -2.45 / uGain 1.18）：`Merry Christmas` 明显更清楚，与 hint/corner 不重叠、无溢出；**但仍叠在地面光池高亮区、2026 偏淡** → 改善但保留 P2 | P2 |
| VIS-01 | 暖金主题红/绿装饰球视觉权重略高 | P2 |
| VIS-02 | 背景中下部蓝紫雾略亮/偏紫 | P2 |
| VIS-03 | 树顶三层之间的暗部台阶略弱 | P2 |
| VIS-04 | 近景失焦大雪花略多，个别靠近树冠会与树体光点混淆 | P2 |

**P0 = 0、P1 = 0**。P2 不影响验收；README §四.5 已列对应旋钮（wave 流束、`groundGain`、`narrowGreetingY`/暗底、装饰球、雾、雪等）。

---

## 4. 缺陷与回归记录（QA 视角）

| 编号 | 级别 | 状态 | 摘要 |
| --- | --- | --- | --- |
| QA-R1 | P0 | 已解决 | 首轮树体不可见（shader 漏 `gl_Position` / 花环 uniform 长度）；已修复并加树冠区域启发式 |
| QA-R2 | P1 | 已解决 | loader h1 抢主标题；UI 改为单 h1，QA 取 `#ui h1` |
| QA-R3 | P1 | 已解决 | panel-close 被误判（verify 未轮询 + 340ms 离场）；act 改为 120ms 轮询 |
| QA-R4 | P2 | 已解决 | 旧 locate 无条件 scrollIntoView 滚动面板；改为仅裁切时 nearest 滚动 |
| QA-R5 | P2 | 已解决 | 1280×720 `.corner` 被旧媒体查询无条件隐藏；改为仅 `body.is-panel-open` 时隐藏；已入断言 |
| QA-R6 | P2 | 已解决 | QA 方法：screencast 帧滞后 0.8–1.4s 造成相位误判；撤回并改用 `seekIntro` 定格 + 自然计时 |
| QA-R7 | P2 | 已解决 | **task-7**：12.4s 时间线 + 手机树缩小/祝福语放大后，harness 时间线/关键帧/阈值/移动端测量全部更新；282 项通过；单文件 29/29；INTRO-03 改善但保留 P2 |

自动化无回归：桌面 99、移动 41、intro 72、低画质 14、auto 11、静态 43 全绿（旧 277 项能力全部保留并新增 5 项移动端树/祝福语检查 → 282）。

---

## 5. 未覆盖 / 残余风险

1. **环境**：仅 Chrome 159 headless + SwiftShader 软件 WebGL；未在真实 GPU、Firefox/Safari、真实 iOS/Android 设备上跑。移动端为 390×844 触摸模拟，不是真机；Safari 的 100dvh/安全区/触摸惯性未实测。
2. **帧率/性能**：SwiftShader 约 3–8fps，不能代表真实设备；intro 在 <4fps 时因 `min(rawDt,0.25)` 会略慢于真实时间（本期实测 11.67s，与单文件 11.62s 接近）；未测量真实 GPU 峰值帧率/内存/长时稳定性。12.4s 压缩后开场粒子负载未降低（临时粒子数未减），只是时间线压缩，真实低端机仍需观察性能/自动降档。
3. **关键帧为 seek 定格**：非连续自然帧；自然时间线由无截图计时与状态采样验证；12.0s 为自然 settled 实拍；定格时星轨/粒子相位可能与实时瞬间有细微差异。
4. **`?intro=1`**（reduced-motion 下强制播放）本期未单列跑（README 有文档）；常规 reduced-motion 直达 finale 已验证。
5. **移动端祝福语（INTRO-03）**：已改善但未彻底解决——仍叠光池、`2026` 偏淡；属主观美术取舍；若要关闭需 Lead 再调 Y/暗底/uGain。
6. **无音频**（项目无音频）；`prefers-reduced-motion` 只做 Emulation，未在真实系统设置切换下验证。
7. 视口覆盖 390×844、1100×700、1280×720、1440×900、1920×1080；极端超宽/超矮或系统字体放大未覆盖。
8. 单文件离线版仅由 `tests/single-file-check.mjs`（29 项）覆盖，不含源码版全部 282 项细粒度视觉/主题差异检查；`file://` 与 http 行为一致性限该脚本范围。

---

## 6. 交付物与复现

**报告**

- `qa/qa-report.json` — 全量 282 项检查、47 张截图、状态快照、console 警告、人工 issues 合并结果、环境与参数
- `qa/static-report.json` — 静态 43/43
- `qa/manual-issues.json` — 人工 P2（7 项）+ 已解决记录（QA-R1…R7）
- `qa/qa-summary.md` — 本文件
- 单文件离线版：`starlight-christmas-tree.html`（18:15 重建，736,570 B）；`npm run test:single` 29/29（独立检查，不计入 282 项）

**最终截图（47 张，全部由本次全量运行生成）**

- 开场关键帧（17，1280×720）：`intro-01-0.5s-orbit.png`、`intro-02-1.0s-orbit.png`、`intro-03-1.6s-ground.png`、`intro-04-2.2s-ascent.png`、`intro-05-2.8s-ascent.png`、`intro-06-3.4s-vortex.png`、`intro-07-4.2s-vortex.png`、`intro-08-4.8s-vortex.png`、`intro-09-5.6s-tree.png`、`intro-10-6.4s-tree.png`、`intro-11-7.2s-tree.png`、`intro-12-7.85s-burst.png`、`intro-13-8.4s-after-burst.png`、`intro-14-9.8s-layout.png`、`intro-15-10.6s-layout.png`、`intro-16-11.8s-finale.png`、`intro-17-12.0s-finale.png`
- 开场附加：`intro-reduced-motion.png`、`mobile-intro-01-playing.png`、`mobile-intro-02-finale.png`、`intro-extra-0.30s/2.60s/3.60s/4.10s/6.10s/7.50s/8.10s/9.50s/11.00s.png`（9）
- 桌面（1440×900）：`desktop-hero.png`、`desktop-golden.png`、`desktop-ice.png`、`desktop-classic.png`、`desktop-aurora.png`、`desktop-density-40.png`、`desktop-density-140.png`、`desktop-panel-closed.png`、`desktop-panel-open.png`、`desktop-loader.png`
- 桌面其它视口：`resize-1100x700.png`（1100×700）、`desktop-1920x1080.png`（1920×1080）
- 移动端（390×844）：`mobile-golden.png`、`mobile-panel.png`、`mobile-loader.png`
- 低画质 / auto：`low-quality.png`、`low-quality-panel.png`（1440×900）、`default-auto.png`（1440×900）
- 保留的历史 MIME 验证图：`mime-fallback.png`（非本次运行生成）

**复现**

```bash
node tests/static-check.mjs                  # 静态 43 项
node tests/browser-qa.mjs                    # 全量：static + intro + desktop + mobile + low + auto（约 5 分钟）
node tests/browser-qa.mjs --only intro       # 仅开场（约 101s；写 qa-report-intro.json，不覆盖正式报告）
node tests/browser-qa.mjs --only desktop,mobile,low,auto
npm run build:single && npm run test:single  # 单文件离线版重建 + 29 项 file:// 验收
```

`tests/` 现为 3 个正式脚本：`browser-qa.mjs`、`static-check.mjs`、`single-file-check.mjs`（Lead 提供；本期 QA 仅运行）。`qa/` 仅保留最终截图与报告；临时探针/旧版关键帧/旧分段报告均已清理。

---

## 7. README 需要更新的数字/链接（供 Lead 处理；QA 未改 README）

以下按当前 README 行号（18:40 读取）：

1. **L192**：`fitWidth = 11.9` → **`fitWidth = 13.2`**（L218 已写 13.2；L192 仍是旧值）。
2. **L300**：`开场 3.1–4.6s 的旋涡…` → 建议改为 **`3.4–4.8s`**（新关键帧/目检区间；wave 窗口仍 2.2–7.15）。
3. **L303**（移动端祝福语 P2 行）：`narrowGreetingY 从 -2.25…` → 现值为 **`-2.45`**，且窄屏 `uGain=1.18`；建议更新描述为“已放大/提亮/下移，`Merry Christmas` 改善，但**仍叠光池、2026 偏淡**；可再调 Y 或加淡暗底”。
4. **L304**：示例 `layout` 提前到 `[13.6, 16.0]` 已不适用；建议改成 **`[8.6, 11.0]`**（并同步 `total`，总长 ≈ 11.0 + 1.0 ≈ 12.0）。
5. **L362**：`16 张 seek 定格 + 16.8s 自然 finale` → **`16 张 seek 定格 + 12.0s 自然 finale`**（17 张，0.5…11.8 + 12.0）。
6. **L397**（最终验收结果）：更新为本次 —— **282/282 全部通过（浏览器 239 + 静态 43）**，阻塞失败 0，自动 P0/P1/P2 失败 0/0/0；仅 4 条 SwiftShader `ReadPixels` 警告；目检 P0=0/P1=0，**7 项非阻塞 P2**（3 项开场：3.4–4.8s 旋涡静态弧线、8.5–11.8s 光池偏大、移动端祝福语仍叠光池；4 项历史美术/氛围）；耗时约 **298s**（intro 101s / desktop 121s / mobile 28s / low 18s / auto 30s / static 43 项）；**自然 intro→finale wall 11.67s / introElapsed 11.52s**（单文件 11.57s，Lead 实测 11.62s）；并注明单文件 `npm run test:single` **29/29**（独立，不计入 282）。当前 L397 里的 277/234、305s、16.47s/16.50s、3–17s 光池等均为旧值。
7. **L405**：`--only intro` 约 **106s** → **约 101s**。
8. **L414**：`不替代上面的 277 项源码版 QA` → **282 项**；单文件 29/29 与自然 finale 11.57s 可保留/补上。
9. 其余 12.4s/9.0s/11.4s/`uGain`/`narrowGreetingY -2.45`/`narrowGreetingScale 0.70`/`fitWidth 13.2`/单文件 29/29/截图名（L362–363）与冻结实现及本次 QA 一致，无需改动；`qa/intro-01…17` 文件名已按新节奏更新（见 §6）。
