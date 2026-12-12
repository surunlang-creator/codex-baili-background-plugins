# Codex 插件（Codex Background）

> 给 Apple 芯片 Mac 用的 **GPT / Codex 桌面端外观与行为增强插件**：4K 开屏动画、60fps 动态壁纸、毛玻璃输入框与菜单、人物眨眼动效，以及 DeepSeek Harness 推理强度滑条。
>
> 非官方项目，不修改 ChatGPT 客户端本体，不做任何联网上报。

[![npm](https://img.shields.io/npm/v/codex-baili-background-plugin-macos?color=cb3837&label=npm)](https://www.npmjs.com/package/codex-baili-background-plugin-macos) [![release](https://img.shields.io/github/v/release/surunlang-creator/codex-baili-background-plugins-macos?label=release)](https://github.com/surunlang-creator/codex-baili-background-plugins-macos/releases) [![platform](https://img.shields.io/badge/platform-macOS%2013%2B%20arm64-lightgrey)](https://github.com/surunlang-creator/codex-baili-background-plugins-macos) [![license](https://img.shields.io/badge/license-see%20NOTICE.md-blue)](NOTICE.md)

![Codex 插件预览](docs/preview.gif)

**版本**：1.1.0（build 110） · **平台**：Apple 芯片（arm64） · **系统**：macOS 13.0+ · **安装包**：约 112 MB

---

## 目录

- [它做了什么](#它做了什么)
- [功能详解](#功能详解)
- [安装](#安装)
- [首次设置](#首次设置)
- [日常使用与快捷键](#日常使用与快捷键)
- [工作原理](#工作原理)
- [目录结构](#目录结构)
- [配置项](#配置项)
- [数据与隐私](#数据与隐私)
- [性能设计](#性能设计)
- [从源码构建](#从源码构建)
- [许可与非官方声明](#许可与非官方声明)
- [FAQ](#faq)

---

## 它做了什么

打开 ChatGPT 时不再是一块白屏，而是一段完整的**启动动画 → 无缝衔接到循环动态壁纸 → 界面注入**的过程：

1. **开屏动画**：16 秒 4K（3840×2160 / 60fps）开场片段，带字幕（`Georgia` 衬线体）与可跳过的「跳过」按钮；
2. **无缝衔接**：动画播完直接切到同一条时间轴上的循环壁纸，**不闪、不黑、不重载**（把「开场 + 循环×5000」预拼成一条约 8 小时的 AVPlayer 时间轴）；
3. **界面注入**：把壁纸叠进 GPT 输入框、把侧边栏与面板做成毛玻璃、统一明暗主题、注入「白璃设置」面板与素材库入口；
4. **人物动效**：进场/思考/工作/等待等状态切换 + 眨眼微动效（精灵图驱动的桌宠式角色）；
5. **推理强度滑条**：在输入框区域提供「轻度 / 中 / 高 / 极高 / Ultra」五档，直连 DeepSeek Harness 的推理强度。

全程**不改动 ChatGPT.app 本体**：动画层由独立的 Swift 窗口绘制，界面改造通过本机调试接口注入 JavaScript 完成，退出即恢复。

---

## 功能详解

### 1. 开屏动画（Intro）

| 项 | 说明 |
| --- | --- |
| 分辨率 | 3840×2160，60fps，码率上限 40 Mbps |
| 时长 | 16 秒（`durationSeconds` 可改） |
| 字幕 | 三段式中英双语，`subtitle` 时间轴由 `config.json` 驱动 |
| 跳过 | 右下角「跳过」按钮（鼠标悬停变为手型指针），或等待自动结束 |
| 素材 | 内置「淡紫龙娘塔罗」「淡紫龙娘拔剑」「白璃 · 原版」三套；支持导入自选 MP4 / MOV / M4V |

### 2. 动态壁纸（Wallpaper）

- 播放模式 `single-periodic`：单集循环，放完从头再来，接缝处无卡顿；
- 默认不透明度 **19%**（`backgroundStrength`），最高 3840 宽（`liveMaxWidth`）；
- 支持「暂停背景」「重播」「恢复原外观」「恢复白璃默认」四个一键操作；
- 壁纸与音乐保存在**本机客户端素材数据库**，不上传。

### 3. 界面注入（Integration）

注入模块（`integration.mjs`，52 个函数）负责：

- 输入框壁纸遮罩与玻璃质感（`setComposerWallpaperMask` / `applyComposerSurface`）；
- 侧边栏、面板、弹层统一为毛玻璃；
- 明暗主题同步（`syncTheme` / `isDarkAppearance`），**只改背景层，不动文字色、强调色与 `color-scheme`**；
- 「白璃设置」面板（⌃⌥B 打开）：文字大小、左侧菜单玻璃、输入框底色/不透明度/玻璃强度、减少动态效果、启动音乐、重播、暂停背景等；
- 素材库入口：GPT 内「素材库 → 下次开场动画」，可查看封面、选择或拖入视频、右键删除（进废纸篓，不占空间）。

### 4. 角色动效（Baili Pets）

`dsh/baili-pets.json`（4.5 MB）是角色精灵表：按状态索引帧序列（`idle` / `left` / `right` / `wave` / `jump` / `failed` / `wait` / `work` / `review` / `look-a` …），由 `eye-motion.mjs` 做眨眼与视线微动，`scene.mjs` 负责合成。

### 5. 推理强度滑条（DeepSeek Harness）

`runtime/dsh/` 为 DeepSeek Harness 适配层（`adapter.js` + 内置 React / upstream）：

- 在输入框下方注入五档滑条：**轻度 / 中 / 高 / 极高 / Ultra**；
- 与 DSH 的模型选择联动（例如 `GPT-6.2 Sol` 旁显示当前档位）；
- 挂载点为 `[data-codex-composer-root]`，不侵入会话逻辑，只做参数传递。

### 6. 菜单栏月亮图标

LSUIElement 应用（无 Dock 图标），常驻菜单栏：

- 显示/隐藏外观设置、素材库、GPT 壁纸与音乐；
- 两个滑块：**背景强度**、**输入框不透明度**（`MenuSlider`）；
- 「登录后在后台运行」「从原生 GPT 图标启用完整插件」开关；
- 系统把图标藏起来时，可用独立设置窗口（`--settings`）兜底。

---

## 安装

### 方式一：npm（推荐，带 SHA-256 校验）

```bash
npx --yes codex-baili-background-plugin-macos@1.1.0
```

运行后会在**当前目录**生成签名好的 `Codex-Background-1.1.0-macos-arm64.zip`，并已完成校验。解压：

```bash
unzip Codex-Background-1.1.0-macos-arm64.zip
mv "Codex Background.app" ~/Applications/
```

### 方式二：直接下载

从 [Releases](https://github.com/surunlang-creator/codex-baili-background-plugins-macos/releases/tag/v1.0.0) 下载 `Codex-baili-backgroud-Plugin-macos-1.0.0-arm64.zip`（178,196,177 字节，SHA-256 `742c8ca0e4e8180f3b55f244f8b0824c441ed1984c00ee4d7822b0b0a9915662`），解压后把 App 放进「应用程序」。

> 若提示「无法验证开发者」：右键 App → 打开，或在「系统设置 → 隐私与安全性」里点「仍要打开」。本包为本地临时签名（ad-hoc），不含开发者证书。

---

## 首次设置

1. 确认已安装 **macOS 13+**、**Node.js 22.3+**，且官方客户端位于 `/Applications/ChatGPT.app`；
2. 双击打开 `Codex 插件.app`，菜单栏出现月亮图标；
3. 在菜单里勾选「**从原生 GPT 图标启用完整插件**」与「**登录后在后台运行**」；
4. 若之前跑过旧版「白璃流光」或「Codex 插件测试后台」，先从各自菜单**退出**；
5. 按 `⌘Q` 完全退出 ChatGPT，再点原生 GPT 图标启动；
6. 首次注入会出现**本机调试接口授权**提示——这是注入壁纸所必需，确认一次后记住（按 `--forget-risk` 可撤销）；
7. 版本变更后如再次弹授权，在月亮菜单确认一次即可。

---

## 日常使用与快捷键

| 快捷键 / 操作 | 作用 |
| --- | --- |
| `⌃⌥B` | 打开/关闭「白璃设置」外观面板 |
| 菜单栏月亮图标 | 背景强度、输入框不透明度、后台运行、素材库、退出 |
| GPT「素材库 → 下次开场动画」 | 选择/导入/删除开场动画 |
| `⌘Q` 退出 ChatGPT | 同时关闭调试端口（注入随之失效） |

内置素材包括淡紫龙娘塔罗、淡紫龙娘拔剑和白璃原版。剑系开场带两句英文花体字幕，三套内置素材均受删除保护；导入的视频仍可右键移到废纸篓。默认开场动画和动态壁纸继续使用淡紫龙娘塔罗系列，壁纸默认不透明度为 19%。输入框选择白色底色并设为 100% 不透明时，输入框区域显示纯白。

---

## 工作原理

```
┌─────────────────────────┐
│  Codex 插件.app          │  Swift（LSUIElement，无 Dock 图标）
│  Codex-Baili-Launcher    │  · CGWindowList 只读定位 GPT 主窗口
│  (main.swift, 1907 行)   │  · 无边框 NSWindow + AVPlayer 绘制动画层
└────────────┬────────────┘
             │ 启动 Node 运行时
┌────────────▼────────────┐
│  runtime/launcher.mjs    │  ① 校验 ChatGPT 版本/签名 → ② 一次性授权
│                          │  ③ 以 127.0.0.1:<随机端口> 启动客户端
│                          │  ④ CDP WebSocket 连接 → ⑤ 注入 integration.mjs
└────────────┬────────────┘
             │ Chrome DevTools Protocol
┌────────────▼────────────┐
│  ChatGPT.app 渲染进程     │  注入 CSS + DOM 改造（输入框壁纸、毛玻璃、设置面板）
└─────────────────────────┘
```

**关键设计**

- **不改客户端本体**：Swift 窗口做动画，DOM 注入做界面，退出即还原；
- **本地回路**：调试端口绑定 `127.0.0.1`，`⌘Q` 后关闭；
- **授权可记忆**：`consent.mjs` 绑定「本机账户 + ChatGPT 版本 + 启动器代码哈希」，换版本需重新确认；
- **大文件走中继**：`media-relay.mjs` 以本地 Unix Socket 流式喂视频，避免一次性塞进渲染进程；
- **8 小时时间轴**：`buildTimeline()` 把 intro + loop×5000 合成为单条资产，播放器全程只播一个文件，接缝不卡。

---

## 目录结构

### App 内部（`Codex 插件.app/Contents`）

```
Info.plist                      # bundle id local.surunlang.codex-plugin-preview
MacOS/Codex-Baili-Launcher      # Swift 启动器
Resources/
├── NativeSource/main.swift     # 启动器源码（GPL-3.0，源自 wynneceles）
├── runtime/                    # Node 运行时（MIT © chenyi380）
│   ├── launcher.mjs            # 主流程：授权 → 启动 → 注入
│   ├── integration.mjs         # 界面注入主体（86 KB / 52 函数）
│   ├── cdp.mjs                 # CDP 连接与 target 选择
│   ├── platform-darwin.mjs     # 窗口/端口/监听者探测
│   ├── consent.mjs             # 授权记忆与撤销
│   ├── media-relay.mjs         # 本地视频流中继
│   ├── scene.mjs / film.mjs    # 场景合成与工作片段
│   ├── wallpaper.mjs / eye-motion.mjs
│   ├── refresh-interface.mjs   # 注入后刷新
│   ├── config.json             # 视觉参数
│   ├── dsh/                    # DeepSeek Harness 滑条适配（React 内置）
│   ├── startup.mp4 (13 MB)     # 开场动画
│   ├── wallpaper.mp4 (5.4 MB)  # 循环壁纸
│   └── handoff.mp4 (1 MB)      # 衔接片段
├── wynneceles/ (147 MB)        # 动画素材（CC BY-NC-ND 4.0）
├── codex.png                   # 图标
└── legacy-launcher.zsh         # 旧版兼容脚本
```

### 仓库

```
npm/              # npm 打包脚本（pack.sh）与 bin
resources/        # 与 App 内 Resources 对应的源码与素材
docs/preview.gif  # 演示动图
build.sh          # 一键构建（swiftc → codesign → ditto → zip）
NOTICE.md         # 第三方声明
```

---

## 配置项

`runtime/config.json`（改完重启 App 生效）：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `title` / `subtitle` / `englishSubtitle` | `Codex` / 欢迎来到专业工作模式 / `YOUR AI CODING COMPANION` | 开屏文字 |
| `durationSeconds` | `16` | 开场时长（秒） |
| `exportWidth` / `exportHeight` / `exportFps` | `3840` / `2160` / `60` | 导出规格 |
| `exportBitrate` | `40000000` | 码率上限 |
| `audioFile` | `assets/startup-audio.m4a` | 开场音轨（缺失则静音） |
| `backgroundStrength` | `0.19` | 壁纸不透明度（0–1） |
| `liveMaxWidth` | `3840` | 实时壁纸最大宽度 |
| `wallpaperFile` / `handoffFile` | `wallpaper.mp4` / `handoff.mp4` | 壁纸与衔接片段 |
| `workEntrySeconds` | `1.5` | 进入工作态延迟 |
| `wallpaperCycle` | `single-periodic` | 循环策略 |
| `panelOpacity` | `0.24` | 面板毛玻璃不透明度 |
| `backgroundFps` | `60` | 壁纸帧率 |
| `reduceMotion` | `false` | 减少动态效果（无障碍） |

---

## 数据与隐私

- **本地状态**：`~/Library/Application Support/Codex-Background/`（授权记录、导入素材索引、锁文件）；
- **日志**：`~/Library/Logs/Codex-Background.log`（由 App 写入，排障用）；
- **不联网**：运行时不请求任何远程服务，不收集使用数据；
- **调试端口**：仅绑定 `127.0.0.1`，用于本机注入；其他本机程序理论上可访问该端口，**不信任本机其他软件时请勿开启**；`⌘Q` 退出客户端即关闭；
- **撤销授权**：`launcher.mjs --forget-risk` 清除记忆（不会关闭已开着的端口）。

---

## 性能设计

| 问题 | 做法 |
| --- | --- |
| 4K 素材 + 60fps 播放吃内存 | 时间轴只保留一个 AVPlayer item；循环靠 seek 回起点，不做多次实例化 |
| 大视频注入渲染进程会卡 | `media-relay.mjs` 用本地 Socket 流式传输，分片播放 |
| 壁纸与界面争抢重绘 | 壁纸层独立窗口绘制（Swift），DOM 只承担遮罩与玻璃合成 |
| 接缝闪黑 | `handoff.mp4` 做转场，`buildTimeline` 预拼接 |

---

## 从源码构建

```bash
# 需要 Xcode 命令行工具（swiftc）与 Node.js 22.3+
./build.sh              # 输出到 dist/
./build.sh /path/out    # 指定输出目录
```

构建流程：`swiftc -target arm64-apple-macos13` 编译启动器 → `codesign --deep --sign -`（ad-hoc 签名）→ `--check-media` 自检素材 → `ditto` 打包 ZIP。

如需发布到 npm：

```bash
npm/pack.sh dist/Codex-Background-1.1.0-macos-arm64.zip ./npm-out
```

---

## 许可与非官方声明

本项目是**独立的非官方 macOS 项目**，与 OpenAI 无隶属关系，不修改官方客户端二进制。

| 部分 | 许可 / 归属 |
| --- | --- |
| 原生启动器 `NativeSource/main.swift` | GPL-3.0，源自 [wynneceles/ai-boot-animations](https://github.com/wynneceles/ai-boot-animations) |
| 运行时 `runtime/` | MIT © 2026 chenyi380（源自 [chenyi380/baili-codex](https://github.com/chenyi380/baili-codex)） |
| 动画素材 `wynneceles/` | CC BY-NC-ND 4.0（**禁止商用、禁止改编**） |
| 音乐 | SINN3R — Awakening — 栾慧（仅 16 秒片段） |
| 音效 | Freesound CC0 |
| 打包库 | mediabunny（MPL-2.0）、React / React DOM / Scheduler（MIT） |

角色形象为网络流传的 GPT 拟人化形象，非本项目原创。完整署名见 [NOTICE.md](NOTICE.md)。

---

## FAQ

**Q：为什么需要 Node.js？**
A：注入与素材中继由 Node 运行时完成，Swift 只负责绘制。

**Q：Intel Mac 能用吗？**
A：不能，仅提供 arm64 构建。

**Q：更新后界面没变？**
A：`⌘Q` 完全退出 ChatGPT 再重开；首次新版本可能需在月亮菜单重新授权。

**Q：怎么完全卸载？**
A：退出 App → 删除 `~/Applications/Codex 插件.app` → 删除 `~/Library/Application Support/Codex-Background/`。

**Q：壁纸会挡操作吗？**
A：不会，动画层是独立窗口且不接收鼠标事件，仅做视觉覆盖；输入框区域由 DOM 遮罩实现，可正常输入。
