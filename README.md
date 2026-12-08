# Codex Background

给 Apple 芯片 Mac 用的 GPT 外观后台工具。首次设置后，平时只要点击 **GPT 原生图标**，就能加载开场动画、动态壁纸和输入框外观。菜单栏的月亮图标用于调整设置。

## 下载

下载安装包可以使用 npm。运行后，签名好的 ZIP 会保存到当前目录。

```bash
npx --yes codex-baili-background-plugins-macos1.0.0
```

npm 命令负责校验并导出安装包。解压后再按下方步骤安装 App。

## 首次设置

1. 使用 Apple 芯片 Mac，安装 macOS 13 或更新版本、Node.js 22.3 或更新版本，并将官方客户端放在 `/Applications/ChatGPT.app`。
2. 将 **Codex Background.app** 放进个人「应用程序」文件夹，例如 `~/Applications`，然后双击打开。
3. 在设置里启用「从原生 GPT 图标启用完整插件」和「登录后在后台运行」。如果旧版白璃流光或 Codex 插件测试后台正在运行，先从各自菜单退出。
4. 按 `⌘Q` 完全退出 GPT，再点原生 GPT 图标启动。以后在后台已运行时，日常只点 GPT 图标即可。版本变更后如出现授权提示，在月亮菜单确认一次。

## 常用功能

| 想做什么 | 从哪里操作 |
| --- | --- |
| 选择下次开场动画 | GPT「素材库 → 下次开场动画」。可以查看封面、选择或拖入 MP4、MOV、M4V 视频。 |
| 调整壁纸、输入框外观 | 在 GPT 里按 `⌃⌥B` 打开外观设置。 |
| 管理后台和开机运行 | 点 Mac 顶部菜单栏的月亮图标。 |

默认开场动画和动态壁纸使用淡紫龙娘系列，壁纸默认不透明度为 19%。输入框选择白色底色并设为 100% 不透明时，输入框区域显示纯白。

## 本机数据与授权

开场素材和后台配置保存在 `~/Library/Application Support/Codex-Background/`。壁纸和音乐保存在本机客户端的素材数据库中。

安装包采用本地临时签名。完整模式使用官方客户端的本机调试接口，其他本机程序可能访问该接口。按 `⌘Q` 完全退出 GPT 后，调试端口关闭。

## 从源码构建

在 Apple 芯片 Mac 上安装 Xcode 命令行工具，然后运行 `./build.sh`。App 与 ZIP 默认输出到 `dist/`。也可以运行 `./build.sh /路径/输出目录`。

安装包同时包含对应源码。解压后，将 App 的 `Contents/Resources` 复制为构建目录下的 `resources/`，再把 `Contents/Info.plist` 复制到 `resources/Info.plist`。配合 npm 包附带的 `build.sh` 即可重新构建。

## 来源与许可

Codex Background 是独立的非官方 macOS 项目，源自 [baili-codex-macos](https://github.com/surunlang-creator/baili-codex-macos)。代码和素材各自适用随附的许可及署名说明。详见 [第三方声明](NOTICE.md)。
