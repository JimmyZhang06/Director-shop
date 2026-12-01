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

## V1 后端首阶段

使用 Docker Compose 启动 PostgreSQL、Redis、Mailpit 和 FastAPI。首次启动自动应用 Alembic 迁移。

```bash
sed "s/^APP_SECRET_KEY=$/APP_SECRET_KEY=$(openssl rand -hex 32)/" backend/.env.example > backend/.env
docker compose -p director-platform up -d --build
npm ci
npm run dev
```

首次生成密钥后保留 `backend/.env`，以便现有会话和验证码在服务重启后继续有效。在工作台右上角打开「登录」，注册后从本地 Mailpit（http://localhost:8025）取验证码，用注册时设置的密码完成验证。登录后可查看所属工作空间并撤销当前或所有设备的会话。

- 工作台为 http://localhost:5173，Vite 将同源 `/api` 请求代理到 FastAPI。
- API 文档为 http://localhost:8000/docs；浏览器写操作须从 `FRONTEND_ORIGIN` 发起，使用 API 工具测试时也需传同值的 `Origin`。
- 工作空间创建、读取、成员增改移除由 `/api/v1/workspaces` 提供；成员管理目前通过 API 操作。
- 本地基础设施配置使用 Mailpit 捕获邮件。真实邮件需配置 SMTP 主机、端口、发件人和所需认证信息。生产环境需配置 HTTPS、同源反代、正式数据库和 Redis，并启用 SMTP STARTTLS。

### 验收命令

```bash
npm run build
docker compose -p director-platform exec -T api alembic check
python backend/tests/auth_smoke.py
```

集成脚本通过 Vite 代理执行真实 API 请求，并从 Mailpit 读取注册及密码重置邮件。覆盖邮箱验证与验证码复用拒绝、Cookie 会话、退出和重置后全会话撤销、跨工作空间访问拒绝、只读成员权限和写请求来源校验。脚本会在开发数据库创建独立测试账号。

目前已联调账号入口与工作空间列表。原型的本地创作流程仍可试用。

## AI 管理后台

在 `backend/.env` 增加独立的 Fernet 密钥并保留它，以便服务重启后继续读取已保存的服务商凭据。可用以下命令生成密钥，再将输出设置为 `CREDENTIAL_ENCRYPTION_KEY`。

```bash
python -c 'import base64, secrets; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())'
docker compose -p director-platform up -d --build
docker compose -p director-platform exec api python -m app.manage admin@example.com platform_super_admin
```

先在工作台完成注册与邮箱验证，再由部署人员使用上面的命令授予平台角色。将邮箱替换为实际账号。`platform_operator` 授予只读运营权限，`none` 撤销平台角色。

登录后从账号菜单进入 `/admin`。管理员可配置服务商、模型、主备路由和角色日额度，查看近期审计记录，以及向当前账号发送 SMTP 测试邮件。服务商连接测试支持显式标记的 Mock，以及 OpenAI 兼容接口的 `GET /models`。真实连接只接受 `AI_PROVIDER_ORIGINS` 中经部署人员批准的 HTTPS 来源，默认仅为 `https://api.openai.com`。服务商密钥在数据库中加密保存，API 只返回固定掩码。SMTP 配置通过环境变量管理。

在专用开发数据环境中运行 `python backend/tests/admin_smoke.py`，覆盖平台角色、凭据加密与掩码、主备路由、停用、Mailpit 发信及审计。脚本会创建测试账号与 AI 配置，并写入全局对话路由。

## 云端项目、对话与分镜版本

在工作台登录后，从账号菜单打开「云端项目」。选择工作空间，将当前分镜保存为新项目，或打开已有项目。手动调整后用「保存当前分镜」提交新版本。刷新页面后可从项目列表重新打开，查看最近 30 个分镜版本和 50 轮对话。每次写入都检查项目版本，避免覆盖其他会话的更新。

在后台为 `llm.chat` 指定主模型，并为项目用户的角色设置每日额度。额度以 UTC 日、用户和工作空间计量；成功或失败的上游调用均计入该轮额度，已录入的同一请求标识重试会返回现有结果。开发环境可用 Mock 对话模型和指令「把第 2 镜改为 5 秒」。OpenAI 兼容模型需支持 JSON 对象输出和 `POST /chat/completions`。后端验证结构化修改后才会写入分镜版本。

云端分镜目前支持内置预设图。语音、视频队列、SSE、第三方用量与成本报表和云素材上传仍待接入。原型的本地创作入口可继续使用。

验收使用 `npm run build`、`docker compose -p director-platform exec -T api alembic check` 和 `python backend/tests/admin_smoke.py`。集成脚本还验证项目隔离、只读权限、版本冲突、Mock 修改、请求重试和额度上限。
