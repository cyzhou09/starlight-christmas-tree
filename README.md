# 星光粒子圣诞树 · Starlight Christmas Tree

**在线预览（GitHub Pages）：** <https://cyzhou09.github.io/starlight-christmas-tree/>  
**单文件离线版：** [`starlight-christmas-tree.html`](starlight-christmas-tree.html)（约 719 KB，双击即可运行全部功能；在线打开：<https://cyzhou09.github.io/starlight-christmas-tree/starlight-christmas-tree.html>）  
**GitHub 仓库：** <https://github.com/cyzhou09/starlight-christmas-tree>  
> 在线版由 `main` 分支直接静态直出（`.nojekyll`，无需构建）；打开后自动播放约 12.4 秒开场，可点右上角「跳过开场」，或访问 `?intro=0` 直接看成品落款。单文件离线版把 JS / CSS / Three.js 全部内联，可直接双击（`file://`）打开，同样支持全部交互与开场。

> 一棵由 **25,694 颗光尘**（高画质 100% 密度：24,000 树体 + 1,650 花环 + 44 装饰球）与 1,300 片雪花/浮尘组成的 3D 粒子圣诞树。
> 七层裙摆式松枝在深蓝星夜里缓慢旋转，金色、香槟金与象牙白的粒子各自呼吸闪烁；树顶五角星芒呼吸明灭。
> 开场是一段约 **12.4 秒**的完整演出（相比参考视频约 18 秒，展示段已压缩）：4 条交叉星轨与中心光核/星芒蓄能 → 蓝白+暖金地面光池铺开 → 6 股金色光柱升起 → 12 条粒子流束旋入成树 → 树顶星亮起 → 约 7.9s 全屏粒子闪爆 → 成品树仅停留 0.5s（8.5–9.0s）→ 9.0s 起树右移、左侧标题淡入、粒子祝福语 `Merry Christmas` / `2026` 在标题下方汇聚（窄屏时祝福语在树下方），11.4s 落定。高画质使用约 14,000 颗临时粒子 + 中心光核/光池/全屏闪屏三层光源；开场可跳过（右上角「跳过开场」），`?intro=0` 或 reduced-motion 可直接进入成品落款。36 张关键帧与代码阶段的逐帧对应见 [`演示视频/关键帧分析与代码映射.md`](演示视频/关键帧分析与代码映射.md)。
> 源码版是纯原生 ES Module + Three.js + 自写 GLSL，无需构建、无需 `npm install`、无外部图片/字体/接口；单文件离线版则由同一份源码打包生成（仅重建单文件版时需要 `npm install` 安装开发依赖 esbuild）。

![暖金圣诞 · 默认状态（自动旋转开启）](qa/desktop-hero.png)

| 冰雪蓝 | 红绿经典 |
| --- | --- |
| ![冰雪蓝](qa/desktop-ice.png) | ![红绿经典](qa/desktop-classic.png) |

| 极光幻境 | 移动端 | 移动端控制台 |
| --- | --- | --- |
| ![极光幻境](qa/desktop-aurora.png) | ![移动端](qa/mobile-golden.png) | ![移动端控制台](qa/mobile-panel.png) |

> 截图均在无头 Chrome（SwiftShader 软件 WebGL）中真实渲染，位于 [`qa/`](qa/)：顶部 hero 为默认状态实拍（自动旋转开启），
> 其余主题/移动端/低画质/加载页截图由 `npm run qa` 生成；真实 GPU 上粒子更细、动画更顺滑。
> 加载遮罩、低画质、默认 auto 档与 QA 报告也都在 [`qa/`](qa/) 中。

---

## 零、单文件离线版（最省事：双击一个 HTML）

如果只想把圣诞树发给别人或在自己电脑上直接打开，用仓库根目录的 [`starlight-christmas-tree.html`](starlight-christmas-tree.html)：

- **双击即可**（或拖进 Chrome / Edge / Safari / Firefox）；**不需要本地服务器、不需要联网、不需要解压目录**。
- 全部功能都在里面：约 12.4 秒开场与跳过/重播、四套主题、密度/闪烁/辉光/自动旋转/飘雪/复位、移动端适配（树略缩、祝福语更大）、键盘与 reduced-motion 支持、`window.__XMAS__` 调试钩子。
- 支持相同 URL 参数，例如 `starlight-christmas-tree.html?intro=0` 直达成品落款、`?quality=high&adaptive=0` 固定高画质（直接改地址栏即可）。
- 已用 `file://` 实测：`npm run test:single` → **29/29 通过**（真实点击跳过、四主题、全部滑杆/开关、滚轮缩放、复位、重播后自然播完、移动端抽屉、无外网请求/无 console 错误）。
- 由 [`tools/build-single.mjs`](tools/build-single.mjs) 从同一份源码生成（esbuild 打包 + 内联 CSS/Three.js）。改完源码后重新生成：
  ```bash
  npm install                 # 只安装开发依赖 esbuild；运行网页本身不需要依赖
  npm run build:single        # 重新生成 starlight-christmas-tree.html
  npm run test:single         # 可选：用本机 Chrome/Edge 做 file:// 验收（约 1 分钟）
  ```
- 体积约 719 KB（内联了 Three.js r170 + 全部手写 GLSL/UI/QA 钩子）；若需要完整源码、参考视频与 QA 截图，见下方源码版。

---

## 一、快速启动（源码版，推荐直接用终端）

**源码版必须通过本地 HTTP 访问**（ES Module + importmap 不支持 `file://` 直接双击打开）。如果只想双击打开，请用上面的[单文件离线版](#零单文件离线版最省事双击一个-html)。推荐在终端里启动，不需要双击任何 `.bat`。

### Windows（PowerShell 或 CMD）

打开终端，进入项目目录，然后运行：

```powershell
cd "你的路径\christmas-particle-tree"
python serve.py
# 如果提示找不到 python：py serve.py
# 也可以（Node.js 18+）：node serve.mjs   或   npm start
```

浏览器打开 **<http://localhost:8000/>**；停止服务按 `Ctrl+C`。
端口被占用时：`python serve.py --port 8080`，然后访问 `http://localhost:8080/`。

### macOS / Linux

```bash
cd christmas-particle-tree
python3 serve.py            # 或 python3 serve.py --port 8080 --open
# 没有 Python 3 时：node serve.mjs  或  npm start
```

`--open` 会自动打开浏览器；不加则手动访问 **<http://localhost:8000/>**。

### 为什么推荐 `serve.py`，而不是 `python3 -m http.server 8000`？

`python3 -m http.server 8000` 在 macOS / Linux 上通常可以；但在部分 Windows 机器上，注册表把 `.js` 关联为 `text/plain`，Python 内置的 `http.server` 会用错误的 MIME 返回 ES Module，浏览器会拒绝加载并报：

```text
Failed to load module script: Expected a JavaScript-or-Wasm module script
but the server responded with a MIME type of "text/plain".
```

本项目自带的 [`serve.py`](serve.py) 只用 Python 标准库，但强制把 `.js/.mjs` 以 `text/javascript` 返回，并带正确的中文 charset，所以在 Windows 上也能直接启动。这是本项目最省事的启动方式。

> **仍然想用 Python 内置服务器？** 在 Linux / macOS 或 MIME 映射正常的 Windows 上，也可以：
> ```bash
> cd christmas-particle-tree
> python3 -m http.server 8000        # Windows: python -m http.server 8000
> ```
> 然后访问 <http://localhost:8000/>。若 Windows 上出现 MIME 加载错误，请改用 `python serve.py` 或 `node serve.mjs`。项目页面也内置了启动失败提示：遇到这种情况会在加载遮罩里直接告诉你怎么换命令，而不会卡在 0%。

### 关于 `start.bat`（可选，已修复；但不推荐作为首选）

早期版本的 `start.bat` 使用了 LF 换行 + UTF-8 中文，Windows `cmd` 会解析错位并报出 `'--port' 不是内部或外部命令`、`'?JS' ...` 之类的错误。现已修复为**纯 ASCII + CRLF**，并实测可以启动；行为等价于在终端运行 `node serve.mjs`（有 Node 时）或 `python serve.py`（没有 Node 时）。它**不再自动打开浏览器**，请自行访问 <http://localhost:8000/>。你完全可以忽略它，直接使用上面的终端命令。

### 其他说明

- 端口参数：`serve.py --port 8080`、`serve.mjs --port 8080`；`npm start` 等价于 `node serve.mjs`。
- 也可以用任意正确设置 MIME 的静态服务器（VS Code Live Server、`npx serve` 等），只要以项目根目录为静态根。**不要用 `file://` 直接打开**。
- 页面不请求任何外部网络资源；Three.js r170 已放在 [`vendor/three/`](vendor/three/)，断网也能运行。
- **GitHub Pages 部署**：仓库根目录即静态站点（入口 `index.html`，全部资源使用相对路径），已通过 `main` 分支 Pages 直出；根目录 `.nojekyll` 关闭 Jekyll 处理。修改后推送到 `main` 即可自动重新部署。
- Vite 是可选的（默认交付形态不依赖）。

---

## 二、交互与功能

| 操作 | 效果 |
| --- | --- |
| 开场动画 | 约 12.4 秒分阶段呈现：交叉星轨 + 中心光核/星芒 → 地面蓝金光池 → 金色光柱 → 12 条流束旋涡成树 → 树顶星与全屏闪爆（7.9s）→ 0.5s 成品展示 → 9.0s 起树右移、标题与粒子祝福语 `Merry Christmas` / `2026` 落款（窄屏树居中、祝福语在树下方），11.4s 落定。时间线见 [`src/config.js`](src/config.js) 的 `CONFIG.intro.timeline` |
| 跳过开场 | 开场播放期间只在右上角显示「跳过开场」，点击立即进入成品落款；`?intro=0` 或系统 reduced-motion 可在加载后直达尾声 |
| 重播按钮 | 落款后显示在右上角（与「控制台」launcher 并排）；重播完整开场并重置视角/面板状态；开场播放期间视角依旧可拖动，结束后仍可拖动旋转与缩放 |
| 树体自身 | 缓慢自动旋转（默认约 31 秒/圈），可在面板关闭或调速 |
| 鼠标左键拖动 / 单指拖动 | 绕树旋转视角（带阻尼，平滑跟手；不平移，场景构图保持稳定） |
| 滚轮 / 双指捏合 | 缩放视角（限制在初始距离的 56%–160%，不会穿进树里或缩没） |
| 面板「粒子密度」 | 35%–150% 实时重建树体光尘，粒子数/画面密度即时变化；其余场景不变 |
| 面板「自动旋转」+「旋转速度」 | 控制树体自转开关与速度；关闭后立即停转 |
| 面板「闪烁强度」 | 统一调制树体、花环、雪花、装饰球的专属闪烁/呼吸幅度；0% 时完全安静地亮着 |
| 面板「辉光强度」 | 调制 UnrealBloom 强度（50% 默认约 0.56，100% 约 1.95）；可拉到 0 完全关闭辉光 |
| 面板「主题」 | 暖金圣诞 / 冰雪蓝 / 红绿经典 / 极光幻境 四套主题，约 1.2 秒平滑换色；同时联动 UI 强调色 |
| 面板「飘雪」 | 开关雪花 + 暖色浮尘 |
| 面板「复位视角」 | 0.85 秒平滑回到初始相机位置（拖动、滚轮中途可打断；低帧率下仍按真实时间完成） |
| `Esc` | 收起面板；移动端还会把焦点还给 launcher |
| 键盘 Tab / 空格 / 方向键 | 面板、滑杆、开关、主题卡片均可键盘操作，带清晰 `:focus-visible` 样式 |

**响应式**：桌面（>820px）面板固定在右上，但**默认收起**；开场与落款阶段保持收起，避免遮住落款/祝福语，点击右上角「控制台」launcher 展开；≤820px 自动变为底部玻璃抽屉（默认收起，launcher 打开，带遮罩与滚动）。390×844、1440×900、1920×1080 以及 resize / 横竖屏切换都已适配；相机取景会自动按宽高比重新拟合并保留用户当前缩放比例。

**无障碍 / 降级**：
- 开启系统 `prefers-reduced-motion: reduce` 时，自动跳过开场直接显示成品落款，初始不自动旋转，UI / loader 过渡减弱；仍可手动打开自动旋转或点重播。可用 `?intro=1` 强制播放开场进行验收。
- 无 WebGL2 或初始化失败时，加载遮罩显示可读的中文错误提示，不会黑屏卡住。
- 低端设备自动降低粒子数与渲染分辨率，见下文「性能」。

---

## 三、核心实现思路

### 1. 不是圆锥，也不是随机团：7 层裙摆式树体

树体在 [`src/scene/TreeSystem.js`](src/scene/TreeSystem.js) 中生成，分三步：

1. **骨架（固定种子）**：`7` 层枝层，每层由 `24 → 9` 根枝臂组成，从树心上方斜向下垂到层底；枝臂末端长度、角度、下垂量、弧度都有随机差异，层与层之间旋转错位并互相重叠（`tierOverlap = 1.12`），形成真实松枝的「裙摆」轮廓。
2. **枝层粒子（约 89%）**：每根枝臂分配独立数量，粒子沿枝臂参数曲线分布并偏向枝梢（`s = rand^0.62`，另 22% 概率聚到枝梢末端）；再叠加角向/径向/垂直的高斯散布，形成蓬松枝簇。14% 的粒子会向外/向下探出成「松针」，让外轮廓参差自然；枝梢粒子更大、更亮、更容易成为四角星芒。另有 1.8% 的点缀光（默认主题为松绿）和少量枝层星芒。
3. **内部体积雾（约 11%）**：用深铜/深蓝/深绿的暗色小粒子填充枝层内部，低亮度、低透明度，制造「里面有树、后面还有树」的体积感；让中心不发空，但不会把树变成实心亮块。

**视觉验收要点**：从任何角度看都有清晰的 7 层台阶；底部宽、顶部收尖；枝梢由粒子密度、尺寸、四角星芒共同勾出；层与层之间有暗部间隙。密度滑杆只重建粒子数量，**骨架使用固定种子**，所以拖动密度不会让树「变形」成另一棵。

- 装饰球（44 颗）：按层环状分布 + 随机角度/高度偏移，越靠顶部越小，嵌在枝层外侧；球体与光晕双层绘制。见 `_buildOrnamentGeometry()`。
- 流光花环：5.25 圈螺旋（两股细线拧在一起）+ 每层枝梢的 1–2 颗亮珠。花环的流光脉冲是沿 `aFlow` 坐标在 vertex shader 中移动的亮度波，不是 CPU 逐粒子动画。见 `_buildGarlandGeometry()`。
- 总粒子构成：`24,000 树体 + 1,650 花环/亮珠 + 44 装饰球 = 25,694 粒光尘`，雪花/浮尘 1,300 片单独计。面板数字与 `window.__XMAS__.getState()` 完全一致。

### 2. 自定义 GLSL（全部手写，无外部 shader 库）

| 文件 | 内容 |
| --- | --- |
| [`src/shaders/tree.js`](src/shaders/tree.js) | 树体 + 花环：逐粒子色槽、尺寸、亮度、透明度、闪烁相位/频率/幅度；四角星芒；柔和圆形光斑；纵深衰减；花环流光波 |
| [`src/shaders/ornament.js`](src/shaders/ornament.js) | 装饰球：球面法线光照 + 菲涅尔边缘光 + 锐利高光（NormalBlending 遮住背后粒子）+ 加法光晕（两层共用几何体） |
| [`src/shaders/snow.js`](src/shaders/snow.js) | 雪花/浮尘：顶点着色器内循环下落、双正弦飘摆、靠树体变暖、近大远小、失焦大雪花 |
| [`src/shaders/star.js`](src/shaders/star.js) | 树顶星：IQ `sdStar5` 五角星 SDF + 横竖长星芒 + 斜向短星芒 + 三层光晕 + 呼吸脉冲/轻微摆动；纯加法 HDR |
| [`src/shaders/sky.js`](src/shaders/sky.js) | 全屏深空：午夜蓝渐变 + 蓝色辉光 + 暖雾 + 低对比极光/星云（4 层 fbm）+ 稀疏闪烁星点 + 晕影 + dither |
| [`src/shaders/ground.js`](src/shaders/ground.js) | 树底雾光：暖光核心 → 冷蓝外缘、雪面细闪、完全淡出的软边 |

重点细节：

- **柔和圆形光斑**：`exp(-r²·7.0)` 亮核 + `exp(-r²·2.2)` 柔晕，边缘 `1 - smoothstep(0.70, 1.0, r)` 归零；不是硬边方形 sprite。
- **独立闪烁**：每个粒子有 `aPhase / aSpeed / aTwinkle`；`flicker = pow(sin(phase)·0.5+0.5, 2.4)·0.72 + 二阶谐波·0.28`，再叠加 1.3 倍幅度调制 → 有「亮一下、歇一会」的节奏；不是全体同步的呼吸。
- **星芒**：少量枝层粒子（枝梢处概率更高：普通约 2.8%、枝梢约 10%）与部分花环粒子成为四角星芒，片元里用横竖长针 + 斜向短针 + 亮核；所有星芒尺寸更大、亮度更高，经 bloom 后成为真正的星屑。
- **远处更暗更小**：顶点 shader 根据视深在 `uDepthRange`（由相机到树心距离动态换算）之间衰减，远侧粒子亮度降到约 40%、尺寸降到约 62%；所以后脑勺的枝层会自然退到暗处，旋转时纵深感明显。
- **透明差异**：每个树体粒子用相位哈希生成 0.70–1.0 的独立 alpha，在加法混合下同时改变亮度与通透感；星芒保持更实。
- **树顶星**：五角星本体 + 4 条长星芒 + 4 条斜向短星芒 + 3 层指数光晕；核心/边缘/星芒/光晕四组颜色由主题调色板驱动；呼吸与浮沉克制，billboard 始终正对相机，`depthTest:false` 永不被雪/树遮挡；HDR 输出让 bloom 形成星晕。使用平面单 quad，不增加几何负担。
- **光晕与色彩管线**：所有自写 shader 输出**线性 HDR**，统一交给 `EffectComposer → RenderPass → UnrealBloomPass → OutputPass`；`OutputPass` 负责 ACES tone mapping 与 sRGB 输出。颜色全部通过调色板 uniform 传入，主题切换只插值颜色，不重建几何体/不重编译 shader。
- **花环流光**：`uFlowStrength` 沿 `aFlow` 做 `pow(flowWave, 3.0)` 亮度波；花环波峰只比平均亮约 60%，波谷不会完全熄灭。树体粒子的 `uFlowStrength = 0`。
- **透明度/颜色管线**：注意所有 `pow()` 底数都做了 `max(x, 0.0)` 保护（浮点误差导致负底数时，部分 GPU 会产生 NaN，进而整棵树不可见——开发时实际踩过的坑，已在 `tree.js` 注释标明）。

### 3. 色彩主题与平滑换色

- 四套主题集中在 [`src/themes.js`](src/themes.js)：`golden`（暖金圣诞，默认）、`ice`（冰雪蓝）、`classic`（红绿经典）、`aurora`（极光幻境，彩蛋主题）。
- 每套主题共享一套「色槽」结构：`foliage[8]`（6 个枝层主色 + 内部暗部色 + 点缀色）、`garland[4]`、`ornaments[5]`、`star*`、`sky*`、`snow/dust`、`ground*`、以及 UI 的 `accent`。
- **主题切换不重建树**：[`src/core/ThemeAnimator.js`](src/core/ThemeAnimator.js) 维护当前色板与目标色板，用指数缓动逐帧 `Color.lerp`；材质每帧读取当前色板写入 uniform。约 1.2 秒完成过渡，连续快速切换也平滑。UI 强调色通过 CSS 变量联动；标题保持象牙金，保证品牌感与可读性。
- 默认「暖金圣诞」中，约 80% 的枝层粒子使用暖金/香槟金/象牙白/琥珀金，红/绿只出现在 44 颗光泽装饰球、1.8% 的点缀粒子和花环上的少量色点上；「红绿经典」把 0–3 号主色换成松绿系，红球与金球比例提高；「冰雪蓝」用冰白/青蓝/淡紫与银蓝装饰球；「极光幻境」是紫/青/粉/金。

### 4. 夜空、雪、地面与氛围

- **夜空**是屏幕空间单 quad（[`src/scene/Sky.js`](src/scene/Sky.js) + [`src/shaders/sky.js`](src/shaders/sky.js)）：午夜蓝渐变、树后深蓝辉光、少量暖雾、4 层 fbm 极光/星云、两层稀疏闪烁星点、四角压暗与 dither 防色带。相机旋转/缩放时天空保持稳定，不随树转，避免眩晕；星点使用 `uAspect` 修正，竖屏不拉伸。
- **雪花 + 浮尘**（[`src/scene/Atmosphere.js`](src/scene/Atmosphere.js) + [`src/shaders/snow.js`](src/shaders/snow.js)）：全部运动在 GPU：循环下落、两路正弦飘摆、近树体渐变为暖金、远小远暗；约 5% 是低透明度的失焦大雪花。无 CPU 逐粒子更新。
- **地面雾光**（[`src/scene/Ground.js`](src/scene/Ground.js) + [`src/shaders/ground.js`](src/shaders/ground.js)）：树底暖光核心向冷蓝外缘过渡，边缘完全淡出，带极淡雪面闪点；无硬边圆盘，用来「托住」树。
- **没有堆砌**：场景元素只有树 + 星 + 天空 + 雪 + 地面雾光 + 极克制的 UI；没有后景建筑、礼物盒、彩带雨、镜头光斑数组等容易杂乱的元素。**没有使用帧缓冲拖尾**：拖尾容易在旋转时产生残留/糊边，且需要额外 render target；这里用「流光花环波 + 星芒/光晕 + 极光 + 雪」实现更干净的流光感。

### 5. 相机、交互与自适应

- **树体自转与相机分离**：自动旋转作用在 `tree.group` 上（绕自身 Y 轴），背景、雪、星保持稳定；用户拖动由 `OrbitControls` 环绕相机完成。两者互不抢夺状态，所以「拖动旋转视角」不会打断树的缓慢自转，也不会改变树的形态。
- **相机拟合**（[`src/core/SceneApp.js`](src/core/SceneApp.js)）：`fitHeight = 20.8`、`fitWidth = 13.2`、`fov = 38`、目标点位于树高约 58.5% 处，初始约 4° 俯视。横屏由高度决定距离，竖屏由宽度决定距离；窗口 resize 时保留用户当前缩放比与观察方向，只重算默认距离与限制。`fitWidth` 从 11.9 调到 13.2 后，手机竖屏的树约缩小 10%，给顶部标题和下方两行祝福语留出更多空间。
- **平滑度**：`OrbitControls` 开启 damping（0.06），`enablePan = false` 保持构图；滚轮/双指缩放范围 56%–160%；复位视角使用 0.85s easeInOutCubic 的 wall-clock 补间（低帧率不会慢动作）。交互期间不会重建几何体。
- **性能**：

  | 档位 | 树体 | 花环 | 装饰球 | 雪/尘 | DPR 上限 |
  | --- | --- | --- | --- | --- | --- |
  | 高画质 `high` | 24,000 | 1,650 | 44 | 1,300 | 1.6 |
  | 标准 `medium` | 16,000 | 1,100 | 32 | 900 | 1.35 |
  | 轻量 `low` | 9,000 | 650 | 22 | 550 | 1.0 |

  - **初始档位**：URL `?quality=high|medium|low` 可强制；否则按触屏/移动设备、CPU 核数、内存、`saveData`、以及 GPU 是否为软件渲染（SwiftShader / llvmpipe 等）自动判断。软件渲染器默认 `low`（否则 bloom 会非常慢）。
  - **自适应降档**：加载后持续采样真实 FPS；连续两个 2.2 秒窗口低于 40 FPS 时自动降档一次，最多 3 次：
    1. 渲染 DPR × 0.82；
    2. 关闭雪/浮尘，bloom 强度 × 0.55；
    3. 树体与花环绘制数量降到 74%，DPR × 0.72。
    降档时面板底部显示「轻量模式」并弹出提示；`?adaptive=0` 可关闭，供截图/录屏/排障保持稳定。
  - 密度滑杆重建有 80ms 防抖，拖动时不会每个 input 都重算 2.4 万粒子；重建只替换 buffer，材质与宇宙不重建。
  - 单帧 CPU 只更新少量 uniform、主题插值、相机和 8 个 Points/Mesh 的绘制；雪/尘与花环流动全部在 GPU。全场景仅 8 个 draw call（不含后处理 pass）。
  - 点精灵尺寸按物理像素 `uPixelScale` 计算，DPR 变化时视觉大小保持一致；点的大小/亮度由视深进一步调制，形成空间纵深。所有几何体 `frustumCulled = false` 避免旋转时边缘弹出（树始终在视锥内）。
  - `prefers-reduced-motion`：关闭初始自动旋转并减弱 UI 过渡，但保留用户手动交互。

### 6. 开场动画（约 12.4 秒，真实时间推进）

时间线统一放在 [`src/config.js`](src/config.js) 的 `CONFIG.intro`（`timeline`、`layout`、`effects`、`lights`），由 `SceneApp._applyIntroFrame(t)` 每一帧写入场景；`scene/IntroEffects.js` 负责 14,000 颗临时粒子（4 条椭圆星轨、地面蓝金粒子环、6 股金色光柱、12 条旋涡流束 + 云团、4400 颗爆闪粒子），`scene/IntroLights.js` 负责中心光核/星芒、地面光池与全屏闪屏三层加法光源。树体在 gather 前完全隐藏，随后按高度/外侧错峰螺旋收束；树顶星、粒子祝福语与落款跟着同一时间线走。

- **真实时间**：loader 完全隐藏后才开始计时，`introElapsed` 用 `Math.min(rawDt, 0.25)` 推进，低帧率设备上不会被 `dt` 钳成慢动作；12.4s 结束后继续呼吸/旋转。爆闪 8.5s 结束后只停留 0.5s 就进入落款（9.0s），标题随即出现、11.4s 前两行祝福语完全成形，不再有“树已经转完却迟迟不出字”的等待。
- **落款布局**：宽屏（宽高比 ≥ 1.18）树与地面光池/粒子环/雾光一起右移 4.9 世界单位，标题在左淡入，祝福语在左侧标题下方汇聚；窄屏树居中、祝福语在树下方。手机版额外调整：`camera.fitWidth` 13.2（树约缩小 10%）、`narrowGreetingScale` 0.70 / `narrowGreetingY -2.45` / 窄屏 `uGain 1.18`（两行祝福语更大、更清楚）。面板在所有阶段保持收起，最终 launcher 与 replay 同时出现在右上角。
- **状态机**：`SceneApp` 每帧只调用 `ui.setIntroState('playing' | 'finalizing' | 'finale')`；UI 负责 body class、标题淡入、chrome 显隐、面板关闭、`inert` 与焦点。开场期间仅显示 `#skip-intro`；9.0s 落款开始后标题先出现，11.4s 完成后显示 hint/corner/launcher/replay。
- **跳过/重播**：`skipIntro()` 立即落到 finale；`replayIntro()` 重置时间线、树、地面、祝福语、视角与面板；`?intro=0`、reduced-motion 直达 finale。
- **QA 钩子**：`window.__XMAS__.seekIntro(seconds, paused=true)` 可把开场定格到任意秒（逐帧验证），`resumeIntro()` 继续；状态字段见 §六。逐帧/参考视频对照见 [`演示视频/关键帧分析与代码映射.md`](演示视频/关键帧分析与代码映射.md)。

### 7. 加载与启动

![加载遮罩](qa/desktop-loader.png)

- 加载遮罩是纯 HTML/CSS/SVG：深空渐变 + 五角星徽 + 星轨 + 标题 + 进度条 + 文案；由 [`src/ui/ControlPanel.js`](src/ui/ControlPanel.js) 的 `setProgress / finishLoading / failLoading` 驱动。
- 启动顺序（[`src/main.js`](src/main.js)）：先绘制 loader → 构建 `SceneApp` → 按真实画质/状态创建面板 → 渲染前几帧 → 至少展示约 0.9s → `ready = true` → loader 淡出（约 0.8s）→ UI 入场 stagger。
- WebGL 上下文丢失会暂停循环并显示错误提示；`webglcontextrestored` 时自动刷新恢复。
- 无构建步骤、无外部依赖下载；启动即页面。

---

## 四、可调参数在哪里？

> 绝大多数「想改一下」的参数都集中在两个文件，均有中文注释。改完直接刷新，无需构建。

### 1. [`src/config.js`](src/config.js) — 全局配置对象 `CONFIG`

| 区块 | 关键参数 | 作用 |
| --- | --- | --- |
| `tree` | `height` `baseY` `baseRadius` `tiers` `tierOverlap` `tierPhase` | 树高、树根高度、底部半径、层数、层重叠、层间角度 |
| `tree` | `branchCountBase` / `branchCountTop` `radiusPower` `branchDroop` `tipRadiusMin/Max` `tipBias` `tipClusterChance` `angularSpread` `radialSpread` `verticalSpread` `wispChance` `wispLength` `fillFraction` | 枝臂数量、树形收分、枝梢长度/参差/聚集、松针外探、内部雾比例 |
| `particles` | `branchSlotWeights` `size.*` `brightness.*` `twinkle.*` `tintJitter` `sizeAttenuation` | 粒子色槽比例、尺寸分布、亮度范围/增益、闪烁频率/幅度、色温微差 |
| `garland` | `spiralTurns` `spiralStart/End` `spiralRadiusScale` `spiralBraids` `braidSpread` `rimBeadsPerArm` `rimExtraBeadChance` `rimFlareChance` `flareChance` `size` `brightness` `flowSpeed` `flowWaves` `gain` | 螺旋圈数/范围/细股、枝梢亮珠、花环尺寸与亮度、流光速度与脉冲数 |
| `ornaments` | `size` `radiusScale` `heightJitter` `haloScale` `haloIntensity` `slotWeights` `tierWeightPower` `angleJitter` `gain` | 装饰球大小/位置/分布/色槽/光晕强度 |
| `star` | `offsetY` `planeSize` `pulseSpeed` `floatAmplitude` `floatSpeed` | 树顶星位置、星芒平面大小、呼吸速度、浮动幅度 |
| `sky` | `starDensity` `starTwinkle` `auroraStrength` `glowStrength` `vignette` | 背景星点密度/闪烁、极光/星云强度、蓝色辉光、暗角 |
| `ground` | `radius` `y` `intensity` `glintDensity` | 地面雾光范围/强度/闪点 |
| `snow` | `enabled` `area.*` `fallSpeed` `swayAmp` `swaySpeed` `size` `bokehChance` `bokehSize` `opacity` `gain` `warmRadius` `warmMix` | 雪花/浮尘数量（在 quality 中）、范围、下落/飘摆、大小、大光斑比例、亮度、暖色范围 |
| `camera` | `fov` `elevation` `targetYFactor` `fitHeight` `fitWidth` `zoomMinFactor` `zoomMaxFactor` `minPolarAngle` `maxPolarAngle` `dampingFactor` `rotateSpeed` `zoomSpeed` `resetDuration` `depthNearFactor` `depthFarFactor` | 取景、初始俯视角、相机拟合、缩放/旋转限制、复位时长、纵深衰减区间 |
| `density` | `min` `max` `default` `step` | 密度滑杆范围/默认值 |
| `autoRotate` | `defaultEnabled` `speedDefault` `speedMax` | 自动旋转默认开关、默认速度（归一化）、最大角速度 rad/s |
| `twinkle` | `strengthDefault` `strengthMax` | 闪烁默认强度与最大强度 |
| `bloom` | `strengthDefault` `strengthMax` `threshold` `radius` `exposure` `curve` | 辉光默认/上限/阈值/半径、ACES 曝光、滑杆幂曲线 |
| `quality` | `high` / `medium` / `low` 中的 `foliage` `garland` `ornaments` `snow` `pixelRatio` | 三档画质粒子数量与 DPR 上限 |
| `adaptive` | `fpsThreshold` `windowSeconds` `warmupSeconds` `consecutiveWindows` `maxDowngrades` | 自动降档阈值和策略 |
| `intro` | `enabled` `timeline.{orbit,ground,ascent,wave,gather,starIn,burst,layout,total}` | 出场动画总开关与各阶段起止秒数（真实时间） |
| `intro` | `layout.wideAspect` `wideShiftX` `wideGreetingX` `wideGreetingYOffset` `wideGreetingScale` `narrowGreetingY` `narrowGreetingScale` | 落款：宽屏树右移距离、左侧祝福语位置/缩放；窄屏祝福语位置/缩放 |
| `intro` | `effects.counts.{orbit,ground,ascent,wave,burst}` `effects.qualityScale.{high,medium,low}` | 五类临时粒子的高画质数量与画质缩放 |
| `intro` | `lights.{coreGain,groundGain,flashGain}` | 中心光核 / 地面光池 / 全屏闪屏的亮度倍率（当前 0.52 / 0.52 / 0.70） |

### 2. [`src/themes.js`](src/themes.js) — 四套主题色板

- 修改主题颜色：直接改 `THEMES.[id].colors` 里的十六进制颜色。
- 主题顺序、默认主题：`THEME_ORDER`、`DEFAULT_THEME`。
- 新增主题：在 `THEMES` 中加一个对象（需提供与现有主题相同的 `id / name / nameEn / caption / hint / swatch / ui / colors` 字段），并把 `id` 加入 `THEME_ORDER`；面板会自动生成新卡片，`ThemeAnimator` 会自动插值。
- `foliage[8]` 的 0–5 号是枝层主色，6 是内部暗部，7 是点缀色；`garland[4]`、`ornaments[5]` 顺序与 `branchSlotWeights` / `slotWeights` 对应。
- `ui.accent*` 控制面板高亮、滑杆、开关、launcher 的强调色；`swatch` 是主题卡片的五个色点。

### 3. Shader 内部常量

各 [`src/shaders/`](src/shaders/) 文件顶部都有中文注释与命名清晰的常量/公式，适合做更细的视觉定制：
- 光斑形状与柔度、四角星芒长度/粗细 → `tree.js` 片元；
- 树顶星 SDF 半径、射线长度/宽度、呼吸/摆动 → `star.js`；
- 极光噪声层数、星点密度/亮度、暗角 → `sky.js`；
- 地面雾光半径、雪面闪点 → `ground.js`；
- 装饰球高光方向/锐度、菲涅尔 → `ornament.js`；
- 雪花柔焦程度 → `snow.js`；
- 开场粒子（星轨/地面环/光柱/旋涡/爆闪）的轨道倾角、延迟、弧线、能量、尺寸 → [`src/scene/IntroEffects.js`](src/scene/IntroEffects.js)；
- 开场光源（光核/星芒/竖向光束、地面光池、全屏闪屏）的脉冲包络、涟漪、闪点、边缘淡出 → [`src/scene/IntroLights.js`](src/scene/IntroLights.js) 顶部 `ORBIT_ENV / GROUND_ENV / BURST_ENV` 与各 shader。

### 4. 页面文字 / 布局 / 配色 / 动画

- 标题、副标题、加载文案、按钮文字、面板文案：在 [`index.html`](index.html) 与 [`src/ui/ControlPanel.js`](src/ui/ControlPanel.js) 中。
- 字体、间距、玻璃质感、响应式断点、主题强调色变量：在 [`styles/main.css`](styles/main.css) 顶部 `:root` 变量与各 `@media` 区块中。
- 主题卡片的标题/描述来自 `src/themes.js`；UI 的 `ui` 对象只改 CSS 变量，不直接写 shader。

### 5. 目检后的可选美术微调（均非阻塞，供你按口味取舍）

QA 逐张目检没有发现 P0/P1 视觉问题；下面几条是「可以更好但当前已可交付」的小建议，以及对应旋钮：

| 想调整的观感 | 怎么改 |
| --- | --- |
| 暖金主题里红/绿装饰球略抢眼 | 降 `CONFIG.ornaments.size`（如 `[0.31, 0.47]`）、`haloIntensity`，或把 `quality.*.ornaments` 数量从 44 降到 36；保留 44 颗但缩小约 10% 即可更克制 |
| 背景中下部蓝紫雾略亮 | 降 `CONFIG.sky.glowStrength`（0.86 → 0.76）、`auroraStrength`，或在 `themes.js` 里把 golden 的 `skyWarm` 调暗（如 `#9a5f28`）；星与雪无需动 |
| 想让树顶三层之间的「台阶暗部」更明显 | 略降 `CONFIG.tree.tierOverlap`（1.12 → 1.07），或提高 `tree.branchWeightPower` 让上层稍稀；也可以在 `TreeSystem` 里把上层 `fillFraction` 再调暗 |
| 近景失焦大雪片略多 | 降 `CONFIG.snow.bokehChance`（0.05 → 0.035）或 `bokehSize`；总雪量由 `quality.*.snow` 控制 |
| 星芒光晕想更收敛 | 只调 [`src/shaders/star.js`](src/shaders/star.js) 里的光晕权重/`edgeCol` 增益；不要动 `CONFIG.bloom.threshold` 太多（星空星点与亮部会一起变） |
| 开场 3.4–4.8s 的旋涡静态帧仍偏“粒子云/漏斗”，绕核弧线不够抢眼（P2） | 在 [`src/scene/IntroEffects.js`](src/scene/IntroEffects.js) 的 wave 生成里加大流束粒子尺寸/能量、减少每条流束的 target 夹角与 delay 抖动，或加少量 AfterimagePass 拖尾（有残影与性能成本）；这属于风格取舍，不影响叙事节奏 |
| 开场地面光池略大/偏亮（P2） | 降 `CONFIG.intro.lights.groundGain`（0.52 → 0.48）或 `IntroLights.js` 的 `GROUND_ENV.afterglow`（0.47 → 0.40）/ `poolRadius`；不要同时动 `Ground.js` 的雾光，否则树底会发灰 |
| 7.9s 爆闪中心想更“粒子感”、少一点白热（可选微调，未计入 QA 的 7 项 P2） | 降 `CONFIG.intro.lights.flashGain`（0.70 → 0.62）或解冻 [`src/scene/IntroLights.js`](src/scene/IntroLights.js) 的 `FLASH_FRAGMENT` 中心权重；不要降低 `BURST` 粒子尺寸，否则满屏飞散会变空 |
| 移动端 finale 的祝福语仍叠在光池高亮区、`2026` 偏淡（P2；已放大/提亮/下移） | 当前 `narrowGreetingScale=0.70`、`narrowGreetingY=-2.45`、窄屏 `uGain=1.18`；`Merry Christmas` 清晰度已改善，与 hint/corner 间隔约 60px 且不重叠。若想进一步：再下调 `narrowGreetingY` 避开光池最亮带、提高 `uGain`，或在窄屏布局加一层很淡的暗底；不要同时缩字，否则会回到“偏小” |
| 想改开场节奏/时长 | 改 `CONFIG.intro.timeline`；当前 `layout: [9.0, 11.4]`、`total: 12.4`（爆闪 8.5s 后仅留 0.5s）。例如把 `layout` 提前到 `[8.6, 11.0]` 并同步 `total: 12.0` 即可整体再快 0.4s；改完记得用 `?intro=0` 与重播各跑一次 |

这些调整都只改颜色/尺寸/权重，不会破坏 7 层骨架；改完刷新即可。

---

## 五、文件结构

```text
christmas-particle-tree/
├─ index.html                    # 源码版页面骨架：canvas、loader、标题、控制面板、importmap
├─ starlight-christmas-tree.html # ★ 单文件离线版（719 KB，双击打开；由 npm run build:single 生成）
├─ README.md
├─ THIRD_PARTY_NOTICES.md        # 第三方依赖与许可
├─ package.json                  # 提供 start / qa / check / build:single / test:single；运行时零依赖
├─ package-lock.json             # 开发依赖（仅 esbuild）的锁定文件
├─ serve.mjs                     # 零依赖 Node 静态服务器（可选）
├─ serve.py                      # 零依赖 Python 静态服务器（强制正确 JS MIME，Windows 友好）
├─ start.bat                     # Windows 可选一键启动（已修复为纯 ASCII + CRLF；推荐用终端）
├─ styles/
│  └─ main.css                   # 星空主题 UI、玻璃面板、响应式、动效、无障碍
├─ src/
│  ├─ main.js                    # 入口：启动流程、loader、UI 回调、window.__XMAS__
│  ├─ config.js                  # ★ 全局参数中心（树、粒子、相机、性能、控制默认值）
│  ├─ themes.js                  # ★ 四套主题色板与 UI 强调色
│  ├─ core/
│  │  ├─ SceneApp.js             # 渲染器/相机/OrbitControls/后期/主循环/自适应
│  │  ├─ ThemeAnimator.js        # 主题色平滑插值
│  │  └─ Quality.js              # 设备画质判断 + FPS 性能守护
│  ├─ scene/
│  │  ├─ TreeSystem.js           # 树体、花环、装饰球几何生成 + 材质（含 gather 种子属性）
│  │  ├─ Atmosphere.js           # 雪花/浮尘 Points 系统
│  │  ├─ Star.js                 # 树顶星 billboard 与更新
│  │  ├─ Sky.js                  # 全屏夜空 quad
│  │  ├─ Ground.js               # 树底雾光（落款时随树移动）
│  │  ├─ IntroEffects.js         # 开场粒子：星轨/地面环/光柱/旋涡/爆闪
│  │  ├─ IntroLights.js          # 开场光源：中心光核星芒/地面光池/全屏闪屏
│  │  └─ ParticleGreeting.js     # 粒子祝福语（宽屏左侧标题下方 / 窄屏树下方）
│  ├─ shaders/                   # 手写 GLSL：tree / ornament / snow / star / sky / ground
│  ├─ ui/
│  │  └─ ControlPanel.js         # createUI：loader 进度、面板、主题卡片、键盘/焦点
│  └─ utils/
│     └─ random.js               # 固定种子 PRNG、高斯、权重分配等
├─ vendor/three/                 # Three.js r170 本地化（MIT）
│  ├─ three.module.js
│  ├─ LICENSE
│  └─ addons/{controls,postprocessing,shaders}/...
├─ tools/
│  └─ build-single.mjs           # 单文件离线版构建（esbuild 打包 IIFE + 内联 CSS）
├─ tests/
│  ├─ browser-qa.mjs             # 无头 Chrome CDP 全量交互/视觉/响应式验收（Node 22+）
│  ├─ static-check.mjs           # 静态完整性 + 无外链 + DOM ID + 启动命令检查
│  └─ single-file-check.mjs      # 单文件离线版 file:// 验收（29 项：开场/跳过/控件/移动端/无外网）
└─ qa/                           # QA 生成的截图/报告（npm run qa 覆盖）
   ├─ desktop-hero.png
   ├─ desktop-{golden,ice,classic,aurora}.png
   ├─ mobile-golden.png / mobile-panel.png
   ├─ low-quality.png
   ├─ intro-01-…17-*.png         # 真实开场关键时间点（16 张 seek 定格 + 12.0s 自然 finale）
   ├─ intro-extra-*.png / intro-reduced-motion.png / mobile-intro-01-playing.png / mobile-intro-02-finale.png
   ├─ qa-report.json / qa-summary.md / manual-issues.json / static-report.json
   └─ ...（加载页、面板收起、密度、主题等附加证据）
```

> `qa/` 是验收产物，不影响运行；删掉后 `npm run qa` 会重新生成。`qa/` 截图由无头 SwiftShader 生成，帧率与细节和真实 GPU 会有差异。

---

## 六、URL 参数（调试 / 验收用）

| 参数 | 取值 | 作用 |
| --- | --- | --- |
| `quality` | `high` / `medium` / `low` | 强制画质档位；缺省自动判断（软件渲染器默认 low） |
| `adaptive` | `0` / `1` | `0` 关闭自动性能降档，截图/录屏更稳定 |
| `theme` | `golden` / `ice` / `classic` / `aurora` | 初始主题（同时同步 UI 选中态） |
| `autoRotate` | `0` / `1` | 强制初始自动旋转开关（覆盖 reduced-motion 默认） |
| `intro` | `0` / `1` | `0`：跳过开场直达成品落款（QA 基线/调试）；`1`：在 reduced-motion 下仍强制播放开场 |

示例：
- 完整体验：`http://localhost:8000/`（加载后播放约 12.4 秒开场）
- 强制高画质且关闭自动降档（截图/展示）：`http://localhost:8000/?quality=high&adaptive=0`
- 直达成品落款（跳过开场）：`http://localhost:8000/?intro=0`
- 低端设备演示：`http://localhost:8000/?quality=low&adaptive=0`
- 冰雪蓝初始：`http://localhost:8000/?theme=ice`

调试状态：`window.__XMAS__.getState()` 返回 `{ ready, theme, autoRotate, rotateSpeed, twinkle, bloom, density, snow, snowVisible, tier, quality, qualityReason, adaptive, adaptiveLevel, particleCount, counts, treeRotation, cameraDistance, fps, introElapsed, introProgress, finaleProgress, introComplete, introPlaying, introPaused, introSkipped, introMode, layoutProgress, treeOffsetX, greetingProgress }`，QA 脚本用它读回真实状态（不替代真实 DOM 交互）。

调试方法：`window.__XMAS__.replayIntro()` / `skipIntro()` 等价于真实点击重播/跳过；`seekIntro(seconds, paused=true)` 把开场定格到某秒（逐帧截图用），`resumeIntro()` 继续播放。正常用户访问不会暴露额外 UI，这些只挂在调试对象上。

---

## 七、验收与自检

> **最终验收结果（Chrome 159 headless + SwiftShader，2026-12-25，12.4s 压缩开场 + 手机树缩小/祝福语放大定稿版）**：自动检查 **282/282 全部通过**（浏览器 **239** + 静态 **43**），阻塞失败 **0**，自动 P0/P1/P2 失败 **0/0/0**；无 console.error / pageerror / 失败请求 / 外部请求（仅有 4 条 SwiftShader 的 `ReadPixels` 性能警告）；逐张目检 **P0 = 0、P1 = 0**，保留 **7 项非阻塞 P2**（3 项开场：3.4–4.8s 旋涡静态弧线、8.5–11.8s 地面光池偏大偏亮、移动端祝福语虽已放大/提亮/下移但仍叠光池且 `2026` 偏淡；4 项历史美术/氛围项，详见 [`qa/manual-issues.json`](qa/manual-issues.json) 与 §四.5）。全量耗时约 **298s**（intro 101s / desktop 121s / mobile 28s / low 18s / auto 30s / static 43 项）；真实自然播放 intro 起点→finale 实测 **wall 11.67s / introElapsed 11.52s**（finalizing 首帧 9.01s；总时间线 12.4s），不存在 dt 钳制慢动作。单文件离线版另行检查 `npm run test:single` **29/29**（自然 finale 11.57s，不计入上面 282 项）。证据与逐项明细见 [`qa/qa-summary.md`](qa/qa-summary.md)、[`qa/qa-report.json`](qa/qa-report.json)、[`qa/manual-issues.json`](qa/manual-issues.json)、[`qa/static-report.json`](qa/static-report.json)。

```bash
# 1) 静态完整性：文件、importmap、无外链、file://、DOM ID、README 启动命令、ES import 可解析
node tests/static-check.mjs      # 或 npm run check

# 2) 完整浏览器 QA（Node 22+；自动找 Chrome/Edge，自动起本地服务，截图 + 报告）
node tests/browser-qa.mjs        # 或 npm run qa（全量约 5 分钟）
node tests/browser-qa.mjs --only intro        # 仅开场：真实计时 + skip/replay + seek 关键帧（约 101s）
node tests/browser-qa.mjs --only mobile,low
node tests/browser-qa.mjs --only desktop --stable 2500
BASE_URL=http://127.0.0.1:8000/ node tests/browser-qa.mjs

# 3) 单文件离线版验收（直接 file:// 打开，不需要服务器）
node tests/single-file-check.mjs   # 或 npm run test:single；需先有构建好的 starlight-christmas-tree.html
```

**单文件离线版（独立检查，不替代上面的 282 项源码版 QA）**：`npm run test:single` 用本机 Chrome/Edge 以 `file://` 打开 `starlight-christmas-tree.html`，实测 **29/29 通过**：开场自动播放→真实点击跳过→finale、四主题、密度/闪烁/辉光/速度滑杆、自动旋转/飘雪开关、滚轮缩放、复位视角、重播后自然播完（约 11.57s）、移动端 390×844 抽屉、无 http(s) 请求、无 console/page 错误。单文件版与源码版共用同一套 JS/CSS，只是打包内联，因此源码版 QA 覆盖的视觉/交互逻辑同样适用。

无头 Chrome 默认使用 SwiftShader 软件 WebGL：它保证 WebGL2 可用，但帧率只有几 FPS，不能代表真实 GPU 性能；为了拿到完整画质，QA 桌面/主题/移动端用 `?quality=high&adaptive=0`，并单独测试 `?quality=low&adaptive=0` 与默认 auto。真实低端设备上的自动降档与 DPR 限制由 `Quality.js` + `SceneApp.js` 处理。

QA 检查覆盖：
- 加载：中文标题、loader 自动消失、无 console/page 错误、无失败请求、无外部资源请求；
- 开场：真实自然播放计时（约 11.4s 落定、12.4s 结束，不是 dt 慢动作）、关键时间点 seek 定格目检、跳过/重播、`?intro=0`、reduced-motion 直达、finale 标题/祝福语/树右移/地面跟随/launcher/replay/面板收起、移动端 playing→跳过→finale；
- 树体存在：树冠区域暖金/亮部启发式 + 逐张人工目检（避免只被星芒/背景「骗过」）；
- 交互：自动旋转开关/速度/停止、闪烁、辉光、密度 40→140→100、四主题、飘雪、复位视角、面板开合；
- 移动端 390×844：默认收起、launcher、打开/关闭、抽屉滚动到底可操作、无溢出；**树缩小（cameraDistance 37.4→41.5）与祝福语更大/更亮/下移**，与 hint/corner 不重叠；
- 低画质：粒子数明显降低、轻量徽标出现、不报错；
- resize 1440×900 → 1100×700；键盘 focus-visible；主题按钮 `aria-pressed`；无外链/无 file://。

最新截图与逐项结果见 [`qa/qa-report.json`](qa/qa-report.json)、[`qa/qa-summary.md`](qa/qa-summary.md) 与 [`qa/static-report.json`](qa/static-report.json)。

---

## 八、设计与实现取舍 / 已知限制

- **开场是约 12.4 秒的演出**：加载完成后自动播放，期间标题/面板/launcher/replay/底部提示隐藏，只保留右上角「跳过开场」；这是为了接近参考视频的沉浸式开场，不是功能缺失。`?intro=0` 或系统 reduced-motion 可直达成品落款；重播按钮可在落款后重看。由于开场计时按真实时间推进，低帧率设备上不会拖成几十秒。第二轮优化把原 18 秒版本压缩为 12.4 秒：爆闪 8.5s 后只停留 0.5s 即开始落款，9.0s 标题开始出现、11.4s 前祝福语完整成形。
- **落款构图与面板默认状态**：宽屏结束时树与地面光池/粒子环右移、标题与粒子祝福语在左，面板保持收起；因此桌面首次加载不再默认展开面板，需点右上角「控制台」打开。面板打开时会覆盖右侧部分树景，这是浮层控制的预期取舍。
- **开场粒子的数量**：高画质约 14,000 颗临时粒子（星轨 3000 / 地面粒子环 1700 / 光柱 1300 / 旋涡 3600 / 爆闪 4400），medium / low 分别按 0.82 / 0.62 缩放；外加上 `IntroLights` 的三层加法光源与树体本身，因此开场是全片最重的阶段。低端设备如觉得开场吃紧，可优先降 `CONFIG.intro.effects.qualityScale.low` 或 `CONFIG.intro.lights` 的 gain。
- **开场光源是全屏加法层**：中心光核与爆闪在峰值时会很亮（这是对参考 8/31 帧强闪的还原）；如果觉得过曝，调低 `CONFIG.intro.lights.coreGain / flashGain` 即可，不必改 shader。
- **单文件离线版**：由同一份源码经 esbuild 打包内联生成，功能与源码版一致（不含 `演示视频/`、`qa/` 证据等开发资料，体节约 719 KB）；修改源码后需要重新运行 `npm run build:single`。它不经过 importmap / 模块加载，因此没有源码版那个“模块 MIME 加载失败”的 watchdog；WebGL 不可用或上下文丢失仍由页面自身的错误提示处理。
- **WebGL2 必需**：Three.js r170 使用 WebGL2；非常旧的浏览器/关闭硬件加速且禁用软件 WebGL 的环境会在 loader 中看到中文错误提示。
- **静态服务器 MIME**：ES Module 必须由服务器以 JavaScript MIME 返回。macOS/Linux 的 `python3 -m http.server` 一般没问题；部分 Windows 机器上内置 `http.server` 会把 `.js` 当作 `text/plain`，此时请用 `python serve.py` 或 `node serve.mjs`。如果模块加载失败，页面会在加载遮罩中显示明确的中文提示，而不是停在 0%。
- **无帧缓冲拖尾**：为保持旋转干净与 60fps 余量，流光通过花环行波、星芒/光晕、极光与雪实现；如果一定要「粒子拖尾」，可在 `EffectComposer` 前加 AfterimagePass（会带来残影与额外开销，未默认启用）。
- **树体是粒子云而非实心网格**：从正侧面看有 7 层可辨的裙摆与间隙；极端低密度（35%）下会显得更空灵，这是有意的可调范围。
- **花环与枝梢亮珠是粒子流**，不是实体松枝/实体灯串；装饰球为双层点精灵（球面光照 + 光晕），并非 3D 网格——因此可用极低 draw call 获得体积感与高光，但不支持真实反射/环境贴图。
- **低画质**减少粒子数量与 DPR，不再为省一点性能而强制关闭全部辉光；若帧率仍低，自适应第 2 档会关闭雪并压低辉光，第 3 档进一步减少树体绘制。需要完全无 bloom 时把面板辉光强度拉到 0 即可。
- **无声音**：本页面没有音频，也不请求自动播放权限。
- **不使用摄像头 / MediaPipe Hands / 手势识别**：本项目完全由鼠标、滚轮、触屏与键盘操作。
- **无后端、无登录、无统计、无外部图片/字体**；只使用本地 Three.js 与系统字体。
- **字体**：中文标题优先使用设备上的宋体/衬线体（Windows: 宋体 / macOS: 宋体-SC / 支持思源宋体的设备自动使用），不同系统字形略有差异；不下载网络字体。
- **QA 环境**：本机验收使用 Chrome 159 headless + SwiftShader；在带独立/集成 GPU 的真实浏览器里，点精灵与 bloom 细节会比截图更细腻，帧率也更高；`fps` 状态在软件渲染下偏低，不代表真实设备性能。

---

## 九、许可与致谢

- Three.js r170：MIT，见 [`vendor/three/LICENSE`](vendor/three/LICENSE) 与 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。
- 树体、花环、装饰球、雪花、树顶星、夜空、地面与 UI 均为本项目原创。
- 参考的公开技术思路：Inigo Quilez 的 2D 距离场 `sdStar5`（树顶五角星 SDF）；除此之外的 shader 代码为本项目手写。
- 祝你圣诞快乐，愿这一树星辉落在你的冬夜里。 ✦
