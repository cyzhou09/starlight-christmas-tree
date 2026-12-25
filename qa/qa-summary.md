# 星光粒子圣诞树 · QA 验收总结（第二阶段：出场动画 + 基线回归）

> **最终结论：PASS** — 自动检查 **277/277** 全部通过（浏览器 **234** + 静态 **43**），阻塞失败 **0**，自动 P0/P1/P2 失败 **0/0/0**；人工逐张目检 **P0 = 0、P1 = 0**，保留 **7 项非阻塞 P2**（3 项开场 + 4 项历史美术/氛围，均不影响验收）。
>
> 全量运行：2026-12-25，`node tests/browser-qa.mjs`，Chrome 159 headless + SwiftShader，耗时 **304.8s**（intro 106s / desktop 122s / mobile 29s / low 17s / auto 30s，另 static 43 项），`QA_RESULT: PASS`。应用代码定稿版：Lead 冻结、`IntroLights.js` 15:59:11 / sha256 `C0A16D93…`。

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
| URL 参数 | `?intro=0`（desktop/mobile/low/auto 基线）、`?intro=1`（强制播开场，本期未单列跑）、`?theme=ice`、`?quality=low`、`?adaptive=0`、`?quality=high&adaptive=0` 均验证生效 |
| 服务 / 清理 | 自动空闲端口启动 `node serve.mjs`；结束后清理 Chrome / 服务 / 临时 profile；无 favicon 404 |

**开场关键帧采集方法（重要）**：预演阶段用 `Page.startScreencast` 选帧时发现帧到达时间相对 wall/elapsed 滞后约 **0.8–1.4s**，按到达时间映射会把 2.2s 帧误标为 2.17s（实际画面约 1.4s），曾据此产生 0.5s 空场 / 2.2s 无光柱 / 5.6s 无树 / 7.9s 无爆闪的误判，已全部撤回。正式 QA 改为：**自然播放做真实计时、skip/replay、finale 状态与 UI 校验；关键帧用 Lead 新增的 `seekIntro(t, true)` 定格后 `Page.captureScreenshot`**；16.8s 关键帧用**自然播放的 settled finale 静帧**；不再使用 screencast。`seekIntro` 后 `introPaused=true`、`introPlaying=false`、`introElapsed` 与目标误差 0.00s，`resumeIntro()` 可继续到 finale；`seek` 只用于逐帧验证，真实计时/正片流程仍为自然播放。

> 低帧率说明：`introElapsed` 用 `Math.min(rawDt, 0.25)` 累计，正常 SwiftShader 帧率（≈4–8fps）下接近真实时间。本期实测自然播放 intro 起点→finale：**wall 16.47s、introElapsed 16.50s**（差 -0.03s），finalizing 首帧 wall 13.98s / elapsed 14.04s，fps≈6.1–6.8，不存在被 `dt` 钳成慢动作；若设备帧率低于 4fps，时间线会略慢于真实时间（非 0.05 钳制型慢动作）。

---

## 2. 自动检查结果（277/277）

| 段 | 检查数 | 通过 | 说明 |
| --- | --- | --- | --- |
| static | 43 | 43 | 文件/importmap/无外链/file://、DOM ID、README 启动命令、ES import、新模块/新 ID/`__XMAS__` API |
| intro | 69 | 69 | 真实计时、状态机/UI、replay、skip、seek 关键帧（17 张）、finalizing、finale、reduced-motion、移动端 playing→skip→finale |
| desktop | 99 | 99 | `?intro=0` finale 基线、四主题、密度、自动旋转/速度/闪烁/辉光、雪、复位、面板开合、focus、resize、1920、鼠标唯一 |
| mobile | 39 | 39 | finale 基线、面板默认收起/打开/关闭/重开、触摸、控件、无溢出、触控目标 ≥40px |
| low | 14 | 14 | `?low` 粒子 9672（high 25694 的 37.6%）、轻量徽标、finale 构图、面板、无错误 |
| auto | 11 | 11 | 默认 auto 判定 low、自适应窗口稳定、`?theme=ice&intro=0` |
| global | 2 | 2 | 全部同源（288 次请求 / 41 URL）、必需截图 34 张齐全且尺寸正确 |
| **合计** | **277** | **277** | **浏览器 234 + 静态 43**；阻塞失败 0 |

### 2.1 开场（intro，69/69）

**真实计时（自然播放，不 seek、不截图）**

| 指标 | 实测 |
| --- | --- |
| intro 起点 → finalizing | wall 13.98s / introElapsed 14.04s |
| intro 起点 → finale | **wall 16.47s / introElapsed 16.50s**（差 -0.03s；≈16.4s 落定） |
| intro 采样数 / 末段 fps | 229 次 / 6.1–6.8fps（SwiftShader） |
| 状态字段 | `introElapsed/introProgress/finaleProgress/introComplete/introPlaying/introPaused/introSkipped/introMode/layoutProgress/treeOffsetX/greetingProgress` 全部存在 |
| `?intro=0` 直达 | desktop/mobile/low/auto 四段均验证：`introComplete=true, introMode=finale, introSkipped=true, introPlaying=false, layoutProgress=1, treeOffsetX=4.9(宽屏)/0(移动), greetingProgress=1` |

**状态机 / UI（自然播放 + seek）**

| 阶段 | 断言结果 |
| --- | --- |
| playing（自然启动 & seek 0.5/1.0/2.2/5.6/7.2/7.85/10/12.5） | body `is-intro-playing...`；仅 `#skip-intro` 可见（1280：x=1118,y=7,131×40；移动 101×42）；title/h1/launcher/replay/hint/corner 全隐、面板收起；`introPaused=true` 时 `introElapsed` 700ms 不变 |
| finalizing（自然首帧 + seek 14.8 / 15.6） | body `is-finalizing`；14.8s：layout=.333、offX=1.270、greet=.259；15.6s：layout=.667、offX=3.630、greet=.741；标题可见（`is-title-settled`）、skip/launcher/replay/hint/corner 全隐、面板收起 |
| finale（自然 settled） | body `is-finale`；title/h1/launcher/replay/hint/**corner** 可见、skip 隐藏、面板收起；无 DOM 重叠、全在视口、无溢出；`treeOffsetX=4.900`、`layoutProgress=1`、`greetingProgress=1`；标题右缘 436px < 树中心 819px |
| 关键帧时间 | 17/17 张；16 张 seek 与目标误差 **0.00s** + 16.8s 自然 settled（elapsed 16.91s）；全部非全黑 |
| 开场阶段内容启发式 | 0.5s 中心亮部 87.0%/mean 115.9；1.0s 中心 100%/194.9；2.2s 地面 117.7/74.9%；3.0/3.8/4.6s 树冠 17.6→36.8→47.4%；5.6s 树冠亮部 81.1%、暖金 22.6%；7.85s meanLuma 112.0（7.2s 的 2.79×）、亮部 63.8%；7.2/10/12.5s 暖金 11.8/11.5/11.4% |
| 真实点击 replay | 鼠标命中 `#replay-intro`（`hit=svg`，`hitSelf=true`）：进入 playing、`introSkipped=false`、treeOffsetX≈0、greeting≈0、标题隐藏、面板收起、skip 出现、launcher/replay 隐藏 |
| 真实点击 skip | replay 后 playing（elapsed 0.683）真实鼠标点 `#skip-intro`（命中 `SPAN.skip-intro__label`）：立即 `introSkipped=true/introComplete=true/introMode=finale`，延迟 **0.00s**；finale UI 正确、无重叠 |
| skip 后再次 replay | 真实鼠标点击复现 playing 状态 |
| `resumeIntro()` | 从 seek 16.5 恢复自然播放并在 finale 落定（`introPaused=false`、`introComplete=true`） |
| reduced-motion | 直达 finale（`introComplete=true, introSkipped=true`）、`autoRotate=false`、tier=low/9672、标题/launcher/replay/hint/corner 可见、skip 隐藏、面板收起；截图 `intro-reduced-motion.png` |
| 移动端开场 | `seek(1.4)` 定格截图：`is-intro-playing`，仅 skip 可见（x=273,y=14,101×42）；`resumeIntro()` 后真实触摸 skip（elapsed 1.815，命中 label，延迟 0.00s）→ finale：标题/launcher/replay/hint/corner 可见、skip 隐藏、树居中 `treeOffsetX=0`、greeting=1、面板收起、无重叠/无溢出 |

### 2.2 桌面基线（desktop，99/99；`?quality=high&adaptive=0&intro=0`，1440×900）

- 加载：`#loader` 1440×900 捕获（进度 42%，含中文标题），ready 后自动消失；桌面/移动端 favicon 404 = 0。
- 标题：`h1` 含「星光粒子圣诞树」，54px，`rgb(255,229,181)`，可见且在视口内（rect x=52,y=69,428×62）；`.title` 容器可见。
- finale 默认：**面板默认收起**，`#panel-launcher` 可见；真实鼠标点击 launcher 才展开；树右移（`treeOffsetX=4.900`）、标题左、祝福语左（introGreeting 区域亮部 3.9%、暖金 2.2%）、launcher/replay/hint/corner 同框、无重叠、无溢出。
- 主题：4 个按钮（137×58）真实鼠标逐一切换；`state.theme`、`aria-pressed`、`html[data-theme]`、CSS `--accent`（golden `rgb(242,207,150)` vs ice `rgb(180,226,255)`）全部同步；四主题截图均 finale 面板收起构图，与 golden 的像素差 meanAbsDiff 11.1–15.2、changedFrac 15.9%–61.8%；主题切换后均关面板再截图。
- 自动旋转：默认开（`autoRotate=true`），4.54s 内 Δ=0.224rad（0.049rad/s）；真实点击关闭后 Δ≈0；可再次开启。
- 速度：0 → 1.0 → 恢复 32%；文本 `0%/100%/32%` 回读一致；100% 时 0.134rad/s > 默认 0.047rad/s。
- 闪烁 0/100、辉光 0/100：state 与文本回读一致；辉光 0→100 画面 meanLuma 34.5→64.3、veryBright 0.170%→0.820%。
- 密度 40/140/100：10278 / 35972 / 25694（0.400 / 1.400 / 1.000×）；文本「40% / 140% / 100%」与计数文本同步；重建期间与恢复后无错误。
- 飘雪：真实鼠标关/开，state 与复选框一致。
- 拖拽/滚轮/复位：真实指针拖拽与滚轮；cameraDistance **30.204 → 39.843 → 复位 30.204**（±2% 内）；`#reset-view` 鼠标命中 label。
- 面板：真实鼠标关闭（250ms 轮询通过，`hitSelf=true`）→ `is-finale` 无 `is-panel-open`、launcher 出现；再打开（rect x=1080,y=27,328×831）；面板打开时树左/中部仍可见。
- focus-visible：Tab 13 次，9 次可见焦点样式（示例 auto-rotate `outline: solid 2px rgb(255,229,181)`）。
- resize：1100×700 canvas/状态正常、`introComplete` 保持、无溢出，`corner` 在右下可见（截图放大可辨）；恢复 1440×900；1920×1080 无溢出、finale 布局与 launcher/replay 正常。
- 指针日志：面板开合、主题、密度关面板、雪、复位、launcher 全部 `mouse`，无 JS 兜底。

### 2.3 移动端基线（mobile，39/39；`?quality=high&adaptive=0&intro=0`，390×844）

- 标题 31.98px、可见不截断；finale：标题/launcher(42×42)/replay(42×42)/hint/corner 无重叠、无溢出、skip 隐藏、面板默认收起；`treeOffsetX=0`、greeting=1。
- 真实触摸 launcher 打开面板：rect x=10,y=176,370×658（78% 高度），完整在视口内、无溢出；`aria-expanded` 同步。
- 控件：密度 60%→100%（15416→25694 粒）、速度 70%、闪烁 80%、辉光 70%、雪开关、主题 ice→golden、自动旋转关、复位视角——全部真实触摸，文本/状态回读一致；无 JS 兜底。
- 触控目标：#panel-launcher 42×42、#replay-intro 42×42、#panel-close 44×44、#reset-view 328×46、#auto-rotate/#snow 328×48、主题卡 160×62，全部 ≥40px。
- 关闭面板（触摸，251ms 轮询通过）→ launcher 恢复；再次触摸打开；Esc 可关闭；全流程无错误。

### 2.4 低画质 / 默认 auto（low 14/14、auto 11/11）

- low：`?quality=low&adaptive=0&intro=0`，tier=low，粒子 9672 / high 25694 = **0.376**；轻量徽标「轻量模式」可见；finale 面板收起构图、树右移、祝福语区亮部 3.8%；真实鼠标打开面板截图；无错误。
- auto：`?intro=0` 无画质参数 → 自动 tier=low（quality=low, adaptiveLevel=0, 9672 粒），7s 内未变化（SwiftShader 直接判低档）；canvas/ready 稳定；`default-auto.png` 为 finale 面板收起。
- URL 参数：`?quality=low&adaptive=0&theme=ice&intro=0` → theme=ice、按钮选中、finale 直达、标题可见、面板收起、文本「轻量模式」。

### 2.5 错误 / 告警 / 外链

- **console.error = 0，pageerror = 0，Log error = 0，失败请求 = 0，HTTP 4xx/5xx = 0，外部请求 = 0**；288 次网络请求 / 41 个 URL 全部同源或 data/blob/about；favicon 404 = 0。
- **consoleWarnings = 4**，全部为 SwiftShader 的 `GL Driver Message (OpenGL, Performance, ...): GPU stall due to ReadPixels`（`Page.captureScreenshot` 读回像素触发；其中 1 条带 "this message will no longer repeat"），**非页面缺陷/非 console.error**；无 shader 编译错误、无 WebGL 警告。
- 静态：43/43（新增 `intro-qa-api` / `intro-qa-api-attached`、`skip-intro`/`replay-intro` 进 DOM ID 契约、`IntroLights.js`/`IntroEffects.js`/`ParticleGreeting.js` 进结构模块；README 启动命令与 MIME 检查通过）。

---

## 3. 逐张目检结论

### 3.1 开场关键帧（1280×720；`qa/intro-*.png`，17 张）

| 时间 | 文件 | 目检结论 |
| --- | --- | --- |
| 0.5s | `intro-01-0.5s-orbit.png` | 4 条不同倾角椭圆星轨 + 中心光核 + 十字星芒已清晰可见；skip 右上；无标题/面板；好 |
| 1.0s | `intro-02-1.0s-orbit.png` | 星轨/光核/竖光束达峰值；星轨成环、核心白亮但不脏；接近参考 1.0–1.5s；好 |
| 1.6s | `intro-03-1.6s-ground.png` | 星轨淡出，地面蓝白+暖金光池与涟漪亮起，金色火花初起；好 |
| 2.2s | `intro-04-2.2s-ascent.png` | **6 股金色粒子光柱**从光池升起、清晰可辨；skip 仍显；好 |
| 3.0s | `intro-05-3.0s-vortex.png` | 金柱收束、左右粒子帘幕出现；中心略空（见 P2 INTRO-01） |
| 3.8s | `intro-06-3.8s-vortex.png` | 粒子云加宽、中心开始填满，向树位收束；仍偏“帘幕/云团” |
| 4.6s | `intro-07-4.6s-vortex.png` | 粒子云覆盖树位、漏斗感明显；绕核弧线不抢眼（P2 INTRO-01） |
| 5.6s | `intro-08-5.6s-tree.png` | 树体大部分成形（下层+彩球可辨、星未全亮）；比旧版提前；好 |
| 6.4s | `intro-09-6.4s-tree.png` | 树形完整、星亮起、上层枝裙可辨；好 |
| 7.2s | `intro-10-7.2s-tree.png` | 成品树+星+地面光环稳定；好 |
| 7.85s | `intro-11-7.85s-burst.png` | 爆闪峰值：满屏金白粒子+放射光+白色核心（meanLuma 112、亮部 63.8%）；中心白热属强闪表现；好 |
| 8.4s | `intro-12-8.4s-after-burst.png` | 爆闪退场、余辉渐落、树/光环/星可辨；过渡自然 |
| 10.0s | `intro-13-10.0s-showcase.png` | 成品展示；树 7 层、彩球、星、地面光池稳定；好 |
| 12.5s | `intro-14-12.5s-showcase.png` | 与 10.0s 一致、无漂移；好 |
| 14.8s | `intro-15-14.8s-layout.png` | 标题已现（左）、树开始右移、skip/launcher/replay/hint/corner 全隐、面板收起；好 |
| 15.6s | `intro-16-15.6s-layout.png` | 树右移中、左侧祝福语收束成云、标题完整；好 |
| 16.8s | `intro-17-16.8s-finale.png` | finale：标题左、祝福语 `Merry Christmas / 2026` 清晰、树右移、星、光池随树、launcher/replay 右上、hint 左下、corner 右下（1280 也可见）、无重叠；好 |

额外目检帧（`qa/intro-extra-*.png`，9 张）：0.30s（星轨更早可见）、2.60s（金柱更宽）、3.60s/4.10s（旋涡中段）、6.10s（树+星成形中）、7.50s（爆闪前）、8.10s（爆闪余辉）、14.90s（finalizing 中段）、16.50s（finale 稳定）——与上述关键帧结论一致。

### 3.2 基线 / 移动端 / 主题 / 其他

- `desktop-hero.png`：golden finale、**自动旋转开启**、面板收起；标题左、祝福语左、树右、corner/hint/launcher/replay 同框；更新为定稿版。
- `desktop-golden/ice/classic/aurora.png`：四主题均为 finale 面板收起构图；树右移、标题/祝福语配色随主题；冰雪蓝冷暖对比、红绿经典松绿+红球、极光幻境紫蓝星芒各具辨识度。
- `desktop-panel-closed.png` / `desktop-panel-open.png`：面板开合证据；面板打开覆盖右侧树景属浮层预期取舍。
- `resize-1100x700.png` / `desktop-1920x1080.png`：标题/祝福语/树/光池比例协调，无溢出；1100×700 的 corner 在右下（光池上方，对比度略低但可辨）。
- `desktop-loader.png` / `mobile-loader.png`：加载遮罩含中文标题/进度/副标，正常淡出。
- `mobile-golden.png` / `mobile-intro-02-finale.png`：树居中、标题顶部、launcher/replay 右上、hint/corner 底部、祝福语在树下方；无重叠/溢出。**祝福语叠在光池高亮区、对比度偏低**（P2 INTRO-03）。
- `mobile-panel.png`：底部抽屉 370×658（78% 高）、背景模糊、关闭按钮与标题/树不重叠；主题区需在抽屉内滚动（预期）。
- `low-quality.png` / `default-auto.png`：低画质树偏疏但树形/星/光环/标题/祝福语完整；`default-auto` 判定 low；均无异常。
- `intro-reduced-motion.png`：1440×900 直达 finale；面板收起、corner 可见、祝福语清晰。
- 全流程无黑帧/过曝异常（7.85s 峰值中心白热为设计强闪）。

### 3.3 人工目检遗留（P2，非阻塞；详见 `qa/manual-issues.json`）

| ID | 内容 | 严重度 |
| --- | --- | --- |
| INTRO-01 | 3.0–4.6s 旋涡：比旧版更连续、4.1s 起中心更满，但**静态帧仍是云团/漏斗多于清晰绕核弧线**，3.0/3.8s 仍偏左右帘幕 | P2 |
| INTRO-02 | 地面光池 9–17s 仍偏大偏亮（gain .52 后已柔化；可接受，可再降到 .48 或缩半径） | P2 |
| INTRO-03 | 移动端 finale 祝福语落在光池/最下层粒子上，对比度偏低（可读） | P2 |
| VIS-01 | 暖金主题红/绿装饰球视觉权重略高 | P2 |
| VIS-02 | 背景中下部蓝紫雾略亮/偏紫 | P2 |
| VIS-03 | 树顶三层之间的暗部台阶略弱 | P2 |
| VIS-04 | 近景失焦大雪花略多，个别靠近树冠会与树体光点混淆 | P2 |

**P0 = 0、P1 = 0**。P2 不影响验收；README §四.5 已给出对应旋钮（wave 流束/弧线、`groundGain`、`flashGain`、装饰球、雾、雪等）。

---

## 4. 缺陷与回归记录（QA 视角）

| 编号 | 级别 | 状态 | 摘要 |
| --- | --- | --- | --- |
| QA-R1 | P0 | 已解决 | 首轮树体不可见（shader 漏 `gl_Position` / 花环 uniform 长度）；已修复并加树冠区域启发式 |
| QA-R2 | P1 | 已解决 | loader h1 抢主标题；UI 改为单 h1，QA 取 `#ui h1` |
| QA-R3 | P1 | 已解决 | panel-close 被误判（verify 未轮询 + 340ms 离场）；act 改为 120ms 轮询 |
| QA-R4 | P2 | 已解决 | 旧 locate 无条件 scrollIntoView 滚动面板；改为仅裁切时 nearest 滚动 |
| QA-R5 | P2 | 已解决 | 1280×720 `.corner` 被旧媒体查询无条件隐藏；ui-designer 改为仅 `body.is-panel-open` 时隐藏；1280 finale 可见、1440 打开面板时隐藏、关闭恢复；已入断言 |
| QA-R6 | P2 | 已解决 | QA 方法：screencast 帧到达滞后 0.8–1.4s 造成相位误判；已撤回误报并改用 `seekIntro` 定格 + 自然计时 |

本次第二阶段（task-6）自动化无回归：桌面 99、移动 39、低画质 14、auto 11、静态 43 全绿；旧 190 项能力全部保留并扩展至 277 项。

---

## 5. 未覆盖 / 残余风险

1. **环境**：仅 Chrome 159 headless + SwiftShader 软件 WebGL；未在真实 GPU、Firefox/Safari、真实 iOS/Android 设备上跑。移动端为 390×844 触摸模拟，不是真机；Safari 的 100dvh/安全区/触摸惯性未实测。
2. **帧率/性能**：SwiftShader 约 3–8fps，不能代表真实设备；intro 在 <4fps 时因 `min(rawDt,0.25)` 会略慢于真实时间（本期实测 16.47s，正常）；未测量真实 GPU 的峰值帧率/内存/长时稳定性。
3. **关键帧为 seek 定格**：非连续自然帧；自然时间线已由无截图计时与状态采样验证，seek 帧与自然帧内容一致（同一 `_applyIntroFrame(t)`），但星轨/粒子相位在定格时可能与实时播放瞬间有细微差异；16.8s 为自然 settled 实拍。
4. **`?intro=1`**（reduced-motion 下强制播放）本期未单列跑（README 有文档）；常规 reduced-motion 直达 finale 已验证。
5. **装饰/氛围类 P2** 见 §3.3；wave 弧线、光池亮度、移动端祝福语对比度是主观美术项，已按 Lead 要求如实保留，不作为阻塞。
6. **无音频**（项目无音频），无声画同步风险；`prefers-reduced-motion` 只做了 Emulation，未在真实系统设置切换下验证。
7. 视口覆盖 390×844、1100×700、1280×720、1440×900、1920×1080；极端超宽/超矮或系统字体放大未覆盖。

---

## 6. 交付物与复现

**报告**

- `qa/qa-report.json` — 全量 277 项检查、47 张截图、状态快照、console 警告、人工 issues 合并结果、环境与参数
- `qa/static-report.json` — 静态 43/43
- `qa/manual-issues.json` — 人工 P2（7 项）+ 已解决记录（QA-R1…R6）
- `qa/qa-summary.md` — 本文件

**最终截图（47 张，全部由本次全量运行生成）**

- 开场关键帧（17，1280×720）：`intro-01-0.5s-orbit.png`、`intro-02-1.0s-orbit.png`、`intro-03-1.6s-ground.png`、`intro-04-2.2s-ascent.png`、`intro-05-3.0s-vortex.png`、`intro-06-3.8s-vortex.png`、`intro-07-4.6s-vortex.png`、`intro-08-5.6s-tree.png`、`intro-09-6.4s-tree.png`、`intro-10-7.2s-tree.png`、`intro-11-7.85s-burst.png`、`intro-12-8.4s-after-burst.png`、`intro-13-10.0s-showcase.png`、`intro-14-12.5s-showcase.png`、`intro-15-14.8s-layout.png`、`intro-16-15.6s-layout.png`、`intro-17-16.8s-finale.png`
- 开场附加：`intro-reduced-motion.png`、`mobile-intro-01-playing.png`、`mobile-intro-02-finale.png`、`intro-extra-0.30s/2.60s/3.60s/4.10s/6.10s/7.50s/8.10s/14.90s/16.50s.png`（9）
- 桌面（1440×900）：`desktop-hero.png`、`desktop-golden.png`、`desktop-ice.png`、`desktop-classic.png`、`desktop-aurora.png`、`desktop-density-40.png`、`desktop-density-140.png`、`desktop-panel-closed.png`、`desktop-panel-open.png`、`desktop-loader.png`
- 桌面其它视口：`resize-1100x700.png`（1100×700）、`desktop-1920x1080.png`（1920×1080）
- 移动端（390×844）：`mobile-golden.png`、`mobile-panel.png`、`mobile-loader.png`
- 低画质 / auto：`low-quality.png`、`low-quality-panel.png`（1440×900）、`default-auto.png`（1440×900）
- 保留的历史 MIME 验证图：`mime-fallback.png`（非本次运行生成）

**复现**

```bash
node tests/static-check.mjs                  # 静态 43 项
node tests/browser-qa.mjs                    # 全量：static + intro + desktop + mobile + low + auto（约 5 分钟）
node tests/browser-qa.mjs --only intro       # 仅开场（约 106s；写 qa-report-intro.json，不覆盖正式报告）
node tests/browser-qa.mjs --only desktop,mobile,low,auto
node tests/browser-qa.mjs --only desktop --stable 2500
```

`tests/` 仅保留正式脚本：`browser-qa.mjs`、`static-check.mjs`。`qa/` 仅保留最终截图与报告；临时探针、screencast 帧、旧失败图、旧分段报告均已清理。

---

## 7. README 需要更新的数字/链接（供 Lead 处理；QA 未改 README）

1. **L338**：`├─ intro/01-…18-*.png` → 现为 `qa/` 根目录下 **`intro-01-…17-*.png`**（17 张，16 张 seek + 16.8 自然 settled；无 `intro/` 子目录）；可补 `mobile-intro-01/02-*.png`、`intro-reduced-motion.png`、`intro-extra-*.png`。
2. **L372**（“此前版本验收结果…190/190…本次开场动画改动尚未重新生成”）：更新为本次结果 —— **277/277 全部通过（浏览器 234 + 静态 43）**，阻塞失败 0，自动 P0/P1/P2 失败 0；无 console.error/pageerror/失败请求/外部请求；仅 **4 条 SwiftShader `ReadPixels` 性能警告**；逐张目检 **P0=0、P1=0**，保留 **7 项非阻塞 P2**（INTRO-01/02/03 + VIS-01…04；详见 `qa/manual-issues.json`）；全量耗时 **304.8s**（intro 106s）；报告已重新生成（`qa/qa-report.json`、`qa/qa-summary.md`、`qa/manual-issues.json`、`qa/static-report.json`）。
3. **L382** 可选：加一行 `node tests/browser-qa.mjs --only intro`（约 106s）。
4. **§四.5 P2 表**（L282–284）已列 wave/光池/爆闪中心；建议补一行「移动端 finale 祝福语叠在光池上、对比度偏低（P2）→ 窄屏上移祝福语或略抬亮/柔和暗底」，与 `qa/manual-issues.json` 的 INTRO-03 对齐；爆闪中心白热在 manual-issues 中按“强闪设计”未计为 issue，README 可作为可选旋钮保留。
5. README 其余描述（18 秒、4 条星轨、6 股金柱、12 条流束、7.9s 爆闪、树右移 4.9、窄屏祝福语在树下、`groundGain/coreGain/flashGain = .52/.52/.70`、`?intro=0/1`、`seekIntro/resumeIntro`、面板默认收起、移动端抽屉）与定稿实现及本次 QA 实测一致，无需改动。
