# 第三方组件说明

本项目唯一的第三方运行时依赖是 **Three.js**，已随项目本地化（`vendor/three/`），
因此页面打开时不会请求任何外部 CDN、字体、图片、统计或接口。

| 组件 | 版本 | 用途 | 许可 |
| --- | --- | --- | --- |
| [Three.js](https://threejs.org/) | 0.170.0（r170） | WebGL 渲染、OrbitControls、EffectComposer、UnrealBloomPass、OutputPass | MIT |

- Three.js 的完整许可文本见 `vendor/three/LICENSE`。
- `vendor/three/` 中仅保留下载自 npm 包 `three@0.170.0` 的必要文件：
  - `three.module.js`
  - `addons/controls/OrbitControls.js`
  - `addons/postprocessing/EffectComposer.js`、`RenderPass.js`、`ShaderPass.js`、`UnrealBloomPass.js`、`OutputPass.js`、`Pass.js`、`MaskPass.js`
  - `addons/shaders/CopyShader.js`、`LuminosityHighPassShader.js`、`OutputShader.js`
- 树体、花环、装饰球、雪花、树顶星、夜空、地面、后处理编排与全部页面 UI 均为本项目原创实现。
- 页面不包含任何外部图片；标题星形、favicon、加载动画、面板装饰均为内联 SVG 或 CSS / GLSL 生成。
- 字体只使用访问者设备上的系统字体（宋体 / 衬线体栈），不下载网络字体。

## 说明

Three.js 的 MIT 许可允许在商业和非商业项目中免费使用、修改和分发，但需保留版权与许可声明；
本项目已在 `vendor/three/LICENSE` 保留原始许可文件。
