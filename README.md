# TinyMD

TinyMD 是一个面向 Android 手机的轻量级 Markdown 工作区，适合随手记录、阅读文档、整理笔记和快速导出内容。

当前成品版本：`1.2.9`

[下载 TinyMD 1.2.9（Android 10+，ARM64）](https://github.com/TTZW1001/TinyMD/releases/download/v1.2.9/TinyMD-1.2.9.apk)

为兼容旧版覆盖安装，这一版沿用仓库内的 Android 调试签名。该密钥公开，请从本仓库的 Releases 下载并核对发布页列出的 SHA-256。升级前建议导出重要文档。

## 功能特点

- 导入本地 `.md` 文档
- 最近文件列表 / 窗口两种浏览方式
- 阅读模式与源码编辑模式切换
- 按分类筛选和搜索，长按文档可更改分类、重命名或删除
- 导出为 `.md` 或 PDF
- 浅色 / 夜间 / Sepia 三种主题
- 适配 Android 10+、ARM64 设备

## 界面说明

- `最近`
  - 查看最近打开或创建的 Markdown 文档
  - 支持搜索、列表模式、窗口模式
- `编辑`
  - 提供正文 / 源码切换
  - 支持常用 Markdown 快捷插入、撤销、重做和查找替换
- `阅读`
  - 以清爽排版查看 Markdown 文档
  - 支持标题、列表、引用、代码块、表格、链接、分割线等样式
- `设置`
  - 切换主题模式
  - 查看当前版本更新日志

## 分类与保存

- 点击「全部分类」再选「新建分类」创建分类。在分类中导入或新建文档时会自动归类。
- 长按分类可以改名或删除。删除分类后，其文档移到「未分类」。
- 源码模式点击「工具」展开工具栏，可横向滑动。查找替换按字面匹配，区分大小写。切换文档会清空撤销历史。
- 停止输入约 650 毫秒后自动保存，离开源码编辑页或切到后台时立即发起保存。若保存失败，点击顶部提示重试。
- 导入的文件保存在应用内，原件保持不变。需要外部副本时，可选择分享或导出到文件夹。
- 首次从 1.1 升级时会将正文从索引移到独立文件。索引格式有变化，请先导出重要文档，避免直接降级。

## 默认内置文档

首次打开应用时，内置一份：

- `TinyMD使用指南.md`

这份文档会介绍软件用途、基本操作，以及常见 Markdown 样式展示。

## 技术栈

- React Native
- Expo
- TypeScript
- Android 原生工程（已生成）

## 本地运行

安装依赖：

```bash
npm install
```

启动开发环境：

```bash
npm start
```

运行 Android 调试：

```bash
npm run android
```

## 发布前检查

```bash
npx tsc --noEmit
node --test tests/workspace.test.cjs
```

## 打包 Release APK

项目根目录提供了一键打包脚本：

- `build-release.bat`
- `build-release.ps1`

双击 `build-release.bat`，或执行：

```bash
npm run release:apk
```

打包完成后，APK 会出现在：

- `android/app/build/outputs/apk/release/app-release.apk`
- `release-apk/TinyMD-1.2.9-release.apk`

## 项目结构

```text
TinyMD/
├─ src/                  # 组件、主题、类型、默认文档
├─ android/              # Android 原生工程
├─ App.tsx               # 应用主入口
├─ app.json              # Expo 配置
├─ icon.png              # 应用图标
├─ build-release.bat     # 一键打包脚本
└─ build-release.ps1     # Release 打包脚本
```

## 适用场景

- 手机上快速阅读 Markdown
- 随手记笔记或草稿
- 管理轻量文档和清单
- 导出分享给他人
