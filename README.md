# reddit-native-translator

用于 Reddit 网页版（新版 Shreddit & Old Reddit）的增强翻译用户脚本。直接调用从官方 Android 客户端（`com.reddit.frontpage` 2026.50.0）提取的移动端 GraphQL 翻译接口（`gql-fed.reddit.com`），无需登录、无需第三方 API Key 或自建代理。

---

## 功能特性

- **官方移动端接口直连**：自动通过 `www.reddit.com/auth/v2/oauth/access-token/loid` 获取 24 小时匿名 OAuth Token，批量调用官方 `TranslationsPosts`（帖子标题 + 正文）与 `TranslationsComments`（评论）GraphQL Persisted Query。
- **双模式触发**：
  - **悬停翻译**：鼠标悬停于帖子或评论即刻触发，支持自定义触发延迟与 `Alt` / `Ctrl` / `Shift` 修饰键防误触，滚动页面不误触发。
  - **自动翻译**：滚动停稳后自动批量翻译视野内的外语帖子与评论，支持限制为仅在帖子详情页生效；亦可在设置中开启轻量行内「译」按钮。
- **贴合 Reddit 原生排版的多视图与外观**：
  - 默认启用「双语对照」+「原生融入」外观：无左侧竖条（不与 Reddit 评论折叠引导线冲突），直接复用 Shreddit 原生 CSS 语义变量与字号层级；当帖子同时包含标题与底部正文/图注时，标题译文与正文译文会分别就地渲染在对应原文下方，避免把图注塞到图片上方。
  - 每条译文顶栏自带柔和中性分段控件 `译文 / 对照 / 原文`，可单独切换视图，并支持为帖子与评论分别设定默认模式。
  - 内置三套 Reddit 风格外观：**原生融入**（默认）、**柔和卡片**、**引用线框**，支持「紧凑控制栏」模式；设置弹窗采用 Reddit 风格左标题右关闭、胶囊标签页与 RPL 交互蓝开关。
  - 自动适配 Reddit 亮色 / 深灰 / 纯黑主题与 Old Reddit 经典页面。
  - 悬停译文顶栏浮现轻量圆形工具按钮：一键复制译文（`Shift + 点击` 连同原文双语复制）、重新翻译、快捷打开设置。
- **安全 Markdown 渲染 & Shadow DOM 适配**：
  - 官方接口返回 Markdown 格式译文，脚本采用零 `innerHTML` 的纯 DOM 渲染器呈现段落、标题、加粗、引用、列表、代码块、剧透折叠（`>!...!>`）及安全链接（过滤 `javascript:` 等非安全协议）。
  - 完整继承 Shreddit Web Component 的 `slot` 属性，避免译文卡片被 Shadow DOM 隐藏。
- **缓存与性能控制**：
  - 内置最多 1000 条、有效期 3 天的本地持久化 LRU 译文缓存（紧凑数组序列化 + 空闲落盘 + 多标签页配置实时同步）。
  - 并发翻译自动按批合并为单次 GraphQL 请求；遇 `429` 限流时自动指数退避暂停并重试。
  - 提供「全动画（默认）/ 中等 / 无动画」三档合成层动效，自动遵循系统「减少动态效果」。

---

## 安装

1. 安装用户脚本管理器：[Tampermonkey](https://www.tampermonkey.net/)（Chrome / Edge 需在扩展详情页开启「允许用户脚本」）。
2. 一键安装脚本：[reddit-mobile-translate.user.js](https://raw.githubusercontent.com/Noctyn/reddit-native-translator/main/reddit-mobile-translate.user.js)（或在 Tampermonkey 管理面板导入仓库根目录的 `reddit-mobile-translate.user.js`）。
3. 访问 `https://www.reddit.com/` 或 `https://old.reddit.com/` 即可使用。

> **注意**：官方 `gql-fed.reddit.com` 接口会校验移动端 `User-Agent`，请使用支持 `GM_xmlhttpRequest` 覆写 `User-Agent` 的脚本管理器（推荐 Chrome / Edge / Firefox 版 Tampermonkey）。

---

## 配置与快捷键

点击脚本管理器扩展菜单中的「⚙️ 翻译设置」，或按快捷键 `Alt + Shift + T` 打开设置面板（支持实时预览、多标签页同步，窄屏自动切换为底部抽屉）：

| 快捷键 | 功能 |
| :--- | :--- |
| `Alt + Shift + T` | 打开 / 关闭设置面板 |
| `Alt + Shift + A` | 开关自动翻译 |
| `Alt + Shift + G` | 批量翻译当前屏幕内所有帖子与评论 |
| `Alt + Shift + F` | 强制翻译鼠标所在的帖子或评论（忽略同语种跳过） |
| `Alt + Shift + R` | 还原本页全部译文 |
| `Alt + Shift + M` | 循环切换动效档位（无动画 / 中等 / 全动画） |

---

## 开发与构建

源码按模块拆分为 ES Module 与独立 CSS 放在 `src/` 下，通过 `esbuild` 打包为未压缩可读的单文件用户脚本 `reddit-mobile-translate.user.js`：

```text
src/
  meta.txt           # UserScript 元数据头（版本号从 package.json 同步）
  constants.js       # 官方移动端接口常量、选择器、默认配置与选项表
  config.js          # 配置读写、校验与旧版兼容迁移
  dom.js             # Trusted Types 安全 DOM/SVG 图标、剪贴板与防抖工具
  markdown.js        # 零 innerHTML 安全 Markdown 渲染器
  theme.js           # Reddit 主题检测、强调色对比度计算与动效档位
  toast.js           # 胶囊 Toast 通知
  cache.js           # 持久化 LRU 缓存与并发去重
  api.js             # 官方 LOID Token、gql-fed Persisted Query 与批量合并队列
  reddit.js          # Shreddit & Old Reddit 节点解析与语种识别
  render.js          # 译文卡片渲染、合成层动画、长译文折叠与可选行内按钮
  queue.js           # 翻译管线、自动翻译队列与 429 指数退避
  panel.js           # 原生风格弹窗设置面板（含实时预览）与扩展菜单命令
  index.js           # 悬停触发、快捷键、MutationObserver 与 SPA 路由入口
  styles/            # box.css / loading.css / panel.css / motion.css
scripts/build.mjs    # esbuild 打包脚本
tests/core.test.mjs  # Node 内置单元测试与构建产物 VM 冒烟测试
```

```bash
npm install
npm run build   # 生成 reddit-mobile-translate.user.js
npm run watch   # 开发监听自动重新构建
npm test        # 运行核心模块与构建产物单元测试
npm run check   # 构建 + 语法检查 + 单元测试
```
