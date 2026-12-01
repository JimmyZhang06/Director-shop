# DIRECTOR 小店导演工作台

从单文件 HTML 原型迁移的前端项目。使用原生 JavaScript、Vite 和 Tailwind CSS，依赖和图片随项目构建。工作台包含创意聊天、分镜编辑、成片预览和审核，以及商家记忆、参考拆解、素材库、表现复盘和店铺档案。

## 本地开发

需要 Node.js 20.19+（20.x）或 22.12+，以及 npm。

```bash
npm ci
npm run dev
```

生产构建输出到 `dist/`，可部署到静态文件服务器。

```bash
npm run build
npm run preview
```

## 源码结构

| 路径 | 职责 |
| --- | --- |
| `index.html`、`src/main.js` | 页面入口、加载布局、绑定应用事件 |
| `src/app/` | 页面布局、共享会话状态和阶段切换 |
| `src/features/chat/` | 创意简报、对话和输入框 |
| `src/features/storyboard/` | 分镜编辑、版本记录和指令解析 |
| `src/features/production/` | 成片模拟、审核、播放时间尺、音效和 JSON 导出 |
| `src/features/panels/`、`src/features/voice/` | 工具面板和语音交互 |
| `src/data/`、`src/assets/` | 示例店铺预设和原始图片 |
| `src/styles/`、`src/shared/` | 样式、图标、提示消息和文本转义 |

各功能目录中的 HTML 文件维护静态布局，JavaScript 模块处理动态内容和交互。Tailwind 的扫描范围覆盖 HTML 和 JavaScript 模板。店铺预设集中在 `src/data/presets.js`。

导演指令由本地规则解析，生成与质检为前端模拟，导出内容为 JSON 脚本包。快速听写依赖浏览器语音识别，与原型一样可回退到示例语句。会话状态存于内存，刷新会重新载入默认预设。
