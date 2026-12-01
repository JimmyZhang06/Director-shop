# DIRECTOR · 小店导演工作台

![Vite 7](https://img.shields.io/badge/Vite-7-646CFF?logo=vite&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ES%20Modules-F7DF1E?logo=javascript&logoColor=black)
![Tailwind CSS 3](https://img.shields.io/badge/Tailwind%20CSS-3-06B6D4?logo=tailwindcss&logoColor=white)
![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/API-FastAPI-009688?logo=fastapi&logoColor=white)
![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Redis 7](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)
![Docker Compose](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)

DIRECTOR 是面向小店经营者的短视频创作工作台。通过导演对话整理创意、编辑镜头与口播，并将分镜和对话保存到工作空间，方便团队继续修改与回看。

## 功能概览

| 模块 | 当前能力 |
| --- | --- |
| 创作工作台 | 创意简报、分镜编辑、浏览器听写、模拟成片预览与审核、JSON 脚本包导出 |
| 云端项目 | 工作空间内创建和读取项目、保存分镜版本、恢复对话历史。云端分镜支持内置预设图 |
| AI 导演 | 支持 Mock 和 OpenAI 兼容对话模型。后端校验结构化镜头修改并保存新版本 |
| 账号与权限 | 邮箱验证、密码登录与重置、Cookie 会话撤销、工作空间隔离及成员权限 |
| AI 管理后台 | 服务商与模型配置、加密保存凭据、连接测试、主备路由、角色日额度及审计 |

素材工具支持浏览器本地存储。云端语音服务、视频生成队列、SSE 进度推送、云素材上传和成本报表待接入。

## 页面截图

以下截图来自本地开发环境，使用示例店铺、测试账号和 Mock 模型。

### 创意对话

在聊天中查看创意简报，预览镜头卡片，并进入分镜编辑。

![创作工作台中的导演对话、创意简报与镜头卡片](docs/screenshots/workspace.jpg)

### 分镜编辑

按镜头调整口播、时长、运镜和转场，并通过版本选择器查看历史分镜。

![分镜编辑器中的镜头列表、画面预览与参数表单](docs/screenshots/storyboard.jpg)

### 云端项目

从账号菜单打开云端项目，在工作空间内创建项目、打开已有项目或保存当前分镜。

![工作台中的云端项目对话框](docs/screenshots/cloud-projects.jpg)

### AI 管理后台

管理服务商、模型和能力路由，测试连接并查看凭据掩码。

![AI 管理后台的服务商列表与连接测试入口](docs/screenshots/admin.jpg)

## 快速开始

需要 Node.js 20.19 或更新的 20.x 版本，或者 Node.js 22.12 及以上版本，并安装 npm、Docker Compose v2 和 Python 3。

首次在仓库根目录运行以下命令。配置文件存在时会保留其中的密钥。

```bash
if [ ! -f backend/.env ]; then
  python3 - <<'PY'
import base64
import secrets
from pathlib import Path

template = Path("backend/.env.example").read_text()
app_secret = secrets.token_hex(32)
encryption_key = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode()
config = template.replace("APP_SECRET_KEY=\n", f"APP_SECRET_KEY={app_secret}\n")
config = config.replace("CREDENTIAL_ENCRYPTION_KEY=\n", f"CREDENTIAL_ENCRYPTION_KEY={encryption_key}\n")
with Path("backend/.env").open("x") as env:
    env.write(config)
PY
fi

docker compose -p director-platform up -d --build
npm ci
npm run dev
```

Compose 启动 PostgreSQL、Redis、Mailpit 和 FastAPI，并在 API 启动前应用 Alembic 迁移。Vite 将浏览器的同源 `/api` 请求代理到 FastAPI。

| 入口 | 默认地址 |
| --- | --- |
| 创作工作台 | [localhost:5173](http://localhost:5173) |
| AI 管理后台 | [localhost:5173/admin](http://localhost:5173/admin) |
| OpenAPI 交互文档 | [localhost:8000/docs](http://localhost:8000/docs) |
| 开发邮件收件箱 | [localhost:8025](http://localhost:8025) |

### 体验云端创作

1. 在工作台注册，从 Mailpit 取验证码，用注册时设置的密码完成验证，再登录。
2. 从账号菜单进入「云端项目」，选择工作空间，将当前分镜保存为新项目。手动编辑后，点击「保存当前分镜」提交新版本。
3. 由部署人员为已验证账号授予管理员角色，再登录 `/admin` 配置服务商和模型。将命令中的邮箱替换为实际账号。

   ```bash
   docker compose -p director-platform exec api \
     python -m app.manage admin@example.com platform_super_admin
   ```

4. 为 `llm.chat` 设置主模型，并为创作账号的工作空间角色配置非零每日额度。选用 Mock 模型即可在项目聊天中测试「把第 2 镜改为 5 秒」。
5. 刷新后重新打开项目，可查看最近 30 个分镜版本和 50 轮对话。写入时会检查项目版本，避免覆盖其他会话的更新。

`platform_operator` 提供只读运营权限，`none` 用于撤销平台角色。工作空间成员管理通过 `/api/v1/workspaces` 下的接口操作。

## 技术实现路径

开发环境中，Vite 代理同源 API 请求，FastAPI 按模块处理账号、项目和管理操作。Alembic 管理 PostgreSQL 表结构，Redis 提供请求限流和项目对话锁。

```mermaid
flowchart LR
    UI["Vite 工作台与管理后台"] -->|同源 /api/v1| API["FastAPI"]
    API -->|会话、权限、项目与配置| DB[("PostgreSQL")]
    API -->|限流与对话锁| Redis[("Redis")]
    API -->|邮件验证码| SMTP["SMTP / 开发环境 Mailpit"]
    API -->|模型路由| Adapter["Mock / OpenAI 兼容适配器"]
```

| 场景 | 实现路径 |
| --- | --- |
| 账号认证 | [账号弹窗](src/features/auth/account.js) → [认证客户端](src/services/auth-api.js) → [认证路由](backend/app/auth.py)。后端使用 Argon2id 验证密码，通过 HttpOnly Cookie 识别会话，并在数据库保存会话令牌摘要 |
| 项目与分镜 | [云端项目入口](src/features/projects/cloud.js) → [项目客户端](src/services/project-api.js) → [项目路由](backend/app/projects.py)。后端校验工作空间成员权限和预期版本，通过 PostgreSQL 追加分镜快照 |
| AI 对话 | [聊天入口](src/features/chat/chat.js) → `POST /api/v1/projects/{project_id}/chat` → [能力路由和模型适配器](backend/app/providers.py) → [结构化分镜校验](backend/app/storyboards.py)。后端先检查角色额度，再调用模型，最后写入对话及有变化的分镜版本 |
| 服务商管理 | [管理页面](src/features/admin/admin.js) → [管理 API](backend/app/admin.py)。后端检查平台角色，把服务商密钥加密保存，并记录配置变更与测试操作 |

[统一 API 客户端](src/services/api-client.js)负责同源 Cookie、请求超时和错误处理。[数据模型](backend/app/models.py)与[数据库迁移](backend/migrations/versions/)定义持久化结构。

## 配置与部署

| 配置项 | 用途 |
| --- | --- |
| `APP_SECRET_KEY` | 用于计算会话令牌和邮箱验证码的 HMAC 摘要，至少 32 字节 |
| `CREDENTIAL_ENCRYPTION_KEY` | 用于加密服务商 API Key 的 Fernet 密钥 |
| `FRONTEND_ORIGIN` | 允许发起写请求的前端来源，默认 `http://localhost:5173` |
| `DATABASE_URL`、`REDIS_URL` | PostgreSQL 和 Redis 连接，开发默认值由 Compose 注入 |
| `AI_PROVIDER_ORIGINS` | 以逗号分隔的服务商 HTTPS 来源白名单 |
| `SMTP_HOST`、`SMTP_PORT`、`SMTP_STARTTLS`、`EMAIL_FROM` | SMTP 连接与发件配置，可按需补充 `SMTP_USERNAME` 和 `SMTP_PASSWORD` |

OpenAI 兼容服务使用 `GET /models` 测试连接。对话模型需支持 `POST /chat/completions` 和 JSON 对象输出。角色额度以 UTC 日、用户和工作空间计量，成功或失败的上游调用均计入额度。已入库的同一请求重试会返回已有结果。

运行 `npm run build` 生成 `dist/`。部署时将 `APP_ENV` 设为 `production` 并使用 HTTPS，首页与 `/admin` 由前端入口处理，`/api` 同源反向代理至 FastAPI。服务端使用正式 PostgreSQL、Redis 和启用 STARTTLS 的 SMTP，并持久化管理会话与凭据加密密钥。直接调试写 API 时，`Origin` 请求头须与 `FRONTEND_ORIGIN` 一致。

## 验证

在开发服务运行时执行以下命令。

```bash
npm run build
docker compose -p director-platform exec -T api alembic check
python3 backend/tests/auth_smoke.py
python3 backend/tests/admin_smoke.py
```

认证脚本覆盖邮箱验证、会话撤销和工作空间隔离。完整集成脚本还覆盖管理权限、凭据加密、主备路由、分镜版本冲突、Mock 分镜修改、请求重试及额度上限。集成脚本会创建测试账号，完整脚本还会写入全局对话路由和角色额度，请在专用开发数据库运行。

## 目录结构

| 路径 | 职责 |
| --- | --- |
| `src/app/` | 工作台布局、会话状态及阶段切换 |
| `src/features/` | 账号、管理后台、云端项目、聊天、分镜、语音及生产预览 |
| `src/services/` | 前端 API 客户端与业务接口 |
| `src/data/`、`src/assets/` | 店铺与分镜预设、图片资源 |
| `src/styles/`、`src/shared/` | 样式和共用界面工具 |
| `backend/app/` | FastAPI 路由、数据库模型、权限与 AI 适配器 |
| `backend/migrations/` | Alembic 数据库迁移 |
| `backend/tests/` | 认证和全链路集成测试 |
| `docker-compose.yml` | 本地 API、数据库、Redis 和邮件服务编排 |
