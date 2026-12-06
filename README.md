# DIRECTOR｜小店导演工作台

![Vite 7](https://img.shields.io/badge/Vite-7-646CFF?logo=vite&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ES%20Modules-F7DF1E?logo=javascript&logoColor=black)
![Tailwind CSS 3](https://img.shields.io/badge/Tailwind%20CSS-3-06B6D4?logo=tailwindcss&logoColor=white)
![Chart.js 4](https://img.shields.io/badge/Chart.js-4-FF6384?logo=chart.js&logoColor=white)
![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/API-FastAPI-009688?logo=fastapi&logoColor=white)
![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Redis 7](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)
![Docker Compose](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)

DIRECTOR 是面向小店经营者的短视频创作工作台。用户可以从创意简报开始，围绕镜头、口播、时长、景别、运镜和画面素材完成分镜编辑，并将项目保存到云端工作空间。

当前仓库包含两类能力：

- **浏览器端创作原型**：预设店铺、导演对话演示、分镜编辑、素材工具、时间线预览和 JSON 脚本包导出。
- **云端项目与生成服务**：账号和工作空间、分镜版本持久化、Mock / OpenAI 兼容的分镜对话，以及基于 fal Queue 的 Kling 单镜头视频生成。

> **当前交付：** 云端工作台支持商家与商品上下文、导演分镜规划、参考片分析、关键帧审核、单镜视频和语音。接入真实模型前需配置对应服务商、路由与角色额度。整片合成和账单对账见[功能状态与边界](#功能状态与边界)。

---

## 目录

- [功能状态与边界](#功能状态与边界)
- [导演 Agent 设计](#导演-agent-设计)
- [导演 Agent 构建指南](#导演-agent-构建指南)
- [页面截图](#页面截图)
- [技术架构](#技术架构)
- [快速开始](#快速开始)
- [云端项目体验](#云端项目体验)
- [商家档案与商品目录](#商家档案与商品目录)
- [导演分镜规划](#导演分镜规划)
- [AI 服务配置](#ai-服务配置)
- [云端视频生成](#云端视频生成)
- [数据结构与字段约束](#数据结构与字段约束)
- [账号、角色与额度](#账号角色与额度)
- [API 概览](#api-概览)
- [环境变量](#环境变量)
- [验证与测试](#验证与测试)
- [目录结构](#目录结构)

## 功能状态与边界

| 模块 | 当前实现 | 数据位置 / 说明 |
| --- | --- | --- |
| 创作工作台 | 创意简报、导演聊天界面、镜头卡片、分镜编辑、口播修改、镜头排序与删除 | 浏览器端 |
| 本地导演对话 | 使用前端规则解析部分修改指令，例如镜头时长、运镜和口播调整；不是 LLM 调用 | 浏览器内存 |
| 云端 AI 导演 | 支持兼容聊天与独立规划流程。可引用商家、商品和参考片，预览分镜差异后确认 | FastAPI + PostgreSQL |
| 云端项目 | 工作空间隔离、项目简报、分镜版本、对话与方案记录 | PostgreSQL |
| 商家与商品 | 店铺事实、品牌偏好、商品资料和商品图片 | PostgreSQL + 私有 S3 兼容存储 |
| 参考片分析 | 上传 MP4、服务端抽帧、视觉模型分析、按名称或标签检索风格 | FFmpeg + 私有 S3 兼容存储 |
| 图片和视频 | 关键帧生成与审核，支持文生视频和使用已审核关键帧的图生视频 | fal Queue + Worker |
| 语音交互 | 云端项目支持录音、可编辑转写、发送文字和按需合成语音 | OpenAI 兼容 STT/TTS |
| 本地创作 | 本地素材、浏览器听写、预览与脚本包导出 | IndexedDB 和浏览器状态 |
| AI 管理后台 | 模型配置、能力路由、角色日额度、调用指标和审计 | FastAPI + PostgreSQL |

### 后续产品方向

- 多镜头整片合成、字幕渲染和成片 MP4 导出。
- 全双工实时语音、SSE 推送及多模态向量检索。
- 供应商账单对账和商业级视觉质量评测。

## 导演 Agent 设计

Milestone 0 的云端聊天由 [Agent Service](backend/app/agent/orchestrator.py) 编排。Mock 或 OpenAI 兼容模型返回现有 JSON 格式，服务端转换为内部 `AgentPlan`，校验镜头字段、权限和项目版本后再保存。Prompt 版本为 `director-storyboard-v1`，服务日志按请求 ID 记录版本、模型和结果。导演规划可以引用经过审核的数据来源，资源生成继续通过独立的用户确认流程提交。

详细设计、当前输入输出契约、执行时序、权限边界、工具接入规划和评测路线见：

- [DIRECTOR Agent 设计说明](docs/DIRECTOR_AGENT_DESIGN.md)

## 导演 Agent 构建指南

如果需要在现有仓库基础上继续实现导演 Agent，请先阅读：

- [DIRECTOR Agent 设计说明](docs/DIRECTOR_AGENT_DESIGN.md)：说明当前实现、目标架构、能力边界和设计原则。
- [DIRECTOR Agent 构建实施指南](docs/DIRECTOR_AGENT_BUILD_GUIDE.md)：说明从现有代码出发的模块拆分、数据模型、Context Builder、Planner、Prompt、工具执行、生图 / 视频 / 语音接入顺序及验收标准。

构建指南将已实现能力与待开发规划分开标注，并提供分阶段实施要求，可作为后续 Coding Agent 的开发任务依据。

## 页面截图

以下截图由 Chromium 在 1366 × 768 桌面视口拍摄。创作页面使用示例店铺，涉及登录的页面使用模拟 API 数据。

### 创意对话

在聊天中查看创意简报、镜头卡片，并进入分镜编辑。云端项目的 AI 对话与本地预设演示模式不同，具体见[功能状态与边界](#功能状态与边界)。

![创作工作台中的创意简报与镜头卡片](docs/screenshots/workspace.jpg)

### 分镜编辑

按镜头调整口播、时长、景别、运镜、转场和光线，并通过版本选择器查看历史分镜。

![分镜编辑器中的镜头列表、画面预览与参数表单](docs/screenshots/storyboard.jpg)

### 云端项目

从首页点击「历史记录」，进入独立的 `/history` 页面按工作空间查看云端项目。可新建项目，或打开已有项目继续创作。

### AI 镜头生成

从已保存的分镜选择一个镜头，确认后提交任务，并在同一窗口查看生成记录。

![工作台中的视频生成确认与任务记录窗口](docs/screenshots/video-generation.jpg)

### AI 管理后台

管理服务商、模型、能力路由和额度，测试当前支持的服务商连接并查看凭据掩码。

![AI 管理后台的服务商列表与连接测试入口](docs/screenshots/admin.jpg)

## 技术架构

当前采用轻量前端 + FastAPI 模块化后端 + PostgreSQL / Redis + 独立视频 Worker 的结构。

~~~mermaid
flowchart TD
    Browser["浏览器：Vite 工作台 / 管理后台"] -->|同源 /api/v1| API["FastAPI"]
    Browser <--> Local["浏览器状态 / IndexedDB 本地素材"]
    API --> DB[("PostgreSQL")]
    API --> Redis[("Redis：限流 / 项目对话锁")]
    API --> Mail["SMTP / 开发环境 Mailpit"]
    API --> LLM["Mock / OpenAI 兼容聊天模型"]
    API --> Jobs[("video_jobs")]
    Worker["video-worker"] --> Jobs
    Worker --> Fal["fal Queue · Kling v3 Standard"]
    Fal --> Worker
~~~

### 主要技术组件

| 层级 | 技术 | 用途 |
| --- | --- | --- |
| 前端构建 | Vite 7、JavaScript ES Modules | 开发服务器与生产构建 |
| 样式 | Tailwind CSS 3、PostCSS、Autoprefixer | 工作台样式 |
| 图表与图标 | Chart.js 4、Lucide | 留存曲线与界面图标 |
| API | Python 3.12、FastAPI、Uvicorn | 认证、项目、管理和视频任务接口 |
| 数据访问 | SQLAlchemy 2、Alembic、psycopg 3 | ORM 与数据库迁移 |
| 持久化 | PostgreSQL 16 | 用户、工作空间、AI 配置、项目和生成任务 |
| 缓存 / 协调 | Redis 7 | 请求限流与项目聊天锁 |
| 邮件 | SMTP；本地使用 Mailpit | 邮箱验证、密码重置和测试邮件 |
| AI 对话 | Mock、OpenAI 兼容 Chat Completions | 云端分镜修改 |
| AI 视频 | fal Queue、Kling v3 Standard | 单镜头视频生成 |
| 本地素材 | IndexedDB、File API、Canvas | 浏览器内保存素材和抽取视频预览帧 |

## 快速开始

### 环境要求

- Node.js 20.19+（20.x）或 22.12+。
- npm。
- Python 3（用于首次生成环境配置）。
- Docker Engine 与 Docker Compose v2。

### 1. 生成本地环境配置

首次在仓库根目录运行。若 backend/.env 已存在，以下命令不会覆盖已有配置或密钥。

~~~bash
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
~~~

### 2. 启动后端依赖与服务

~~~bash
docker compose -p director-platform up -d --build
~~~

Compose 会启动：

- postgres：PostgreSQL 16。
- redis：Redis 7。
- mail：Mailpit 开发邮件服务。
- api：FastAPI；启动前执行 alembic upgrade head。
- video-worker：消费视频任务并轮询 fal Queue。

### 3. 启动前端

在仓库根目录另开终端：

~~~bash
npm ci
npm run dev
~~~

Vite 将浏览器的同源 /api 请求代理到 FastAPI。

| 入口 | 默认地址 |
| --- | --- |
| 创作工作台 | [http://localhost:5173](http://localhost:5173) |
| 登录 | [http://localhost:5173/login](http://localhost:5173/login) |
| 我的账号 | [http://localhost:5173/account](http://localhost:5173/account) |
| AI 管理后台 | [http://localhost:5173/admin](http://localhost:5173/admin) |
| OpenAPI 交互文档 | [http://localhost:8000/docs](http://localhost:8000/docs) |
| 开发邮件收件箱 | [http://localhost:8025](http://localhost:8025) |
| API 健康检查 | [http://localhost:8000/api/v1/health](http://localhost:8000/api/v1/health) |

## 云端项目体验

### 1. 注册与登录

1. 打开工作台，注册邮箱和密码。
2. 在 Mailpit（默认 http://localhost:8025）中找到验证邮件。
3. 输入 6 位验证码完成邮箱验证，再使用注册时设置的密码登录。
4. 首次验证成功会自动创建「我的工作空间」。

密码长度要求为 12–128 个字符。验证码有效期为 5 分钟，最多允许 5 次验证尝试。

### 2. 创建和保存云端项目

1. 在首页打开「历史记录」。
2. 有多个工作空间时，选择要使用的空间。
3. 展开「新建项目」，输入项目名称后开始创作。
4. 编辑分镜后点击「保存当前分镜」提交新版本。
5. 重新打开项目，可查看最近 30 个分镜版本和 50 轮对话记录。

当前云端项目的预设类型为 cafe、florist、boutique。云端分镜的图片字段使用仓库内置素材 key；浏览器上传的自定义图片不能直接保存为云端分镜图片，请先切换为内置预设画面。

### 3. 配置管理员账号

先使用普通账号完成邮箱验证。由部署人员在 API 容器中授予平台管理员角色，将示例邮箱替换为实际账号：

~~~bash
docker compose -p director-platform exec api \
  python -m app.manage admin@example.com platform_super_admin
~~~

可用平台角色：

- platform_super_admin：管理后台读写权限。
- platform_operator：管理后台只读权限。
- none：撤销平台角色。

## 商家档案与商品目录

在快捷工具中打开「商家记忆」（`/#/tools/memory`）。所有者和工作空间管理员可编辑商家档案，创作者也可以维护商品、上传商品图片，并在保存商品时将多张图片关联到商品。只读成员可以查看同一工作空间的资料。

对象由 S3 兼容存储托管，PostgreSQL 保存素材类型、大小、归属和存储键。素材内容通过会话鉴权的 API 读取。开发 Compose 使用 SeaweedFS，连接参数见 `backend/.env.example`。已有开发环境需补齐其中的对象存储变量。生产环境使用私有存储桶和受限凭据，并关闭自动建桶。

目录接口包括 `GET/PUT /workspaces/{id}/shop-profile`、`GET/POST /workspaces/{id}/products`、`GET/PUT /workspaces/{id}/products/{product_id}` 和 `GET/POST /workspaces/{id}/assets`。素材上传使用文件原始请求体，类型和名称通过查询参数传入。

## 导演分镜规划

在云端项目保存分镜后，打开「导演分镜规划」。可保存创意简报，选择最多四个已启用的商品，再提交创作指令。规划上下文包括商家档案、所选商品事实、已保存分镜和最近四轮项目对话。空价格、规格和活动等字段不会传给模型。可选已分析参考片，作为风格参考传入。

规划服务可以提出澄清问题、修改已有镜头或生成完整分镜方案。工作台显示版本差异，确认后才写入分镜。若项目版本已经变化，必须重新规划。每次规划使用现有 `llm.chat` 路由和额度，记录 Prompt 版本、所用模型、引用商品、运行状态与执行结果。Mock 支持以选定商品生成示例方案及修改单镜时长。新版规划使用独立的 `/projects/{id}/agent/runs` API，原聊天入口仍可用。

## AI 服务配置

管理后台从 `/admin` 进入。通过侧栏切换服务商、允许来源、模型、能力路由、角色额度、邮件、视频用量、模型调用和近期审计。服务商和模型从各自列表进入新增或编辑页。

### Provider 配置字段

| 字段 | 含义 |
| --- | --- |
| name | 服务商显示名称 |
| kind | 适配器类型 |
| base_url | 服务商 HTTPS API 地址 |
| api_key | API Key；写入后加密保存，读取时只返回掩码 |
| timeout_seconds | 请求超时，范围 1–30 秒 |
| enabled | 是否启用 |

当前支持的 Provider 类型：

| kind | 用途 | 当前状态 |
| --- | --- | --- |
| mock | 流程验收 | 聊天、规划、参考片分析、固定语音转写 |
| openai_compatible | OpenAI 兼容 API | 聊天、视觉分析、语音转写和合成 |
| fal_video | fal Queue 媒体服务 | FLUX 关键帧、Kling 视频 |

### Model 配置字段

| 字段 | 含义 |
| --- | --- |
| provider_id | 关联 Provider |
| label | 后台显示名称 |
| model_id | 服务商侧模型 ID |
| capability | 模型能力类型 |
| parameters | JSON 格式模型参数 |
| enabled | 是否启用 |

当前后台定义的能力类型：

| capability | 当前执行状态 | 说明 |
| --- | --- | --- |
| llm.chat | 已接入 | 兼容聊天与结构化规划 |
| vision.analyze | 已接入 | 分析参考片抽样帧，需支持图片输入的聊天模型 |
| image.generate | 已接入 | fal FLUX Kontext 文生图与参考图生成 |
| video.generate | 已接入 | fal Kling v3 Standard 文生视频和图生视频 |
| speech.stt | 已接入 | OpenAI 兼容 `/audio/transcriptions` |
| speech.tts | 已接入 | OpenAI 兼容 `/audio/speech` |

### OpenAI 兼容聊天模型

1. 新建 Provider，kind 选择 openai_compatible。
2. 填写服务商 HTTPS 地址和 API Key，例如 https://api.openai.com/v1。
3. 新建 Model，capability 选择 llm.chat，model_id 填服务商提供的模型 ID。
4. 在「能力路由」中为 llm.chat 配置默认模型，可选配置备用模型。
5. 在「角色额度」中为需要使用云端对话的工作空间角色配置正数 daily_limit。

连接测试调用 `GET {base_url}/models`。聊天和视觉分析调用 `POST {base_url}/chat/completions`，要求模型返回 JSON 对象。聊天参数支持 `temperature` 和 `max_tokens`。原聊天入口只允许更新已有镜头，完整分镜方案需使用「导演分镜规划」并由用户确认。

`AI_PROVIDER_ORIGINS` 用于限制可访问的服务商 HTTPS 来源，默认仅允许 `https://api.openai.com`。接入 DeepSeek 时，在服务器环境变量中添加 `https://api.deepseek.com`，重启 API 和 Worker，然后在服务商页使用该地址和 OpenAI 兼容适配器。白名单按来源填写，多个来源用英文逗号分隔。服务商密钥使用 `CREDENTIAL_ENCRYPTION_KEY` 对应的 Fernet 密钥加密保存。

平台管理员可在 `/admin/email` 保存 SMTP 发件配置并发送测试邮件到当前账号。选择「QQ 邮箱」后使用 `smtp.qq.com:465` 的 SSL/TLS，填写 QQ 邮箱地址和在 QQ 邮箱生成的 SMTP 授权码即可。Resend 和其他已批准的主机使用 STARTTLS（587 或 2587）。允许的 SMTP 主机由 `SMTP_ALLOWED_HOSTS` 控制，授权码使用 `CREDENTIAL_ENCRYPTION_KEY` 加密保存。后台尚无配置时，继续读取部署时设置的 `SMTP_HOST`、`SMTP_PORT`、`SMTP_USERNAME`、`SMTP_PASSWORD` 和 `EMAIL_FROM`。

个人 Outlook.com 发件人在同一页面通过 Microsoft Graph 授权。先在 Microsoft Entra 注册支持个人 Microsoft 账号的应用，使用后台显示的地址注册 Web 重定向 URI，再将应用程序（客户端）ID 和客户端密钥值填入「Outlook 发信」。点击「连接 Outlook」，在微软页面授权委派的 `Mail.Send`、`User.Read` 及 `offline_access`。连接成功后，验证码和测试邮件使用 Outlook 发信。断开连接后恢复之前的 SMTP 配置。

## 云端视频生成

打开云端项目并保存分镜后，进入「看成片 → AI 镜头生成与记录」。选择一个镜头和生成类型，阅读确认项后提交。Worker 在后台提交任务并查询状态，窗口可以关闭后重新打开。

### 配置模型

在 `/admin` 创建「fal · 图片与视频」服务商，地址为 `https://queue.fal.run`，密钥由服务端加密保存。按所需能力创建以下模型，再配置路由与非零角色日额度。

| 能力 | 模型 ID | 输入 |
| --- | --- | --- |
| `image.generate` | `fal-ai/flux-pro/kontext/text-to-image` | 文字提示词 |
| `image.generate` | `fal-ai/flux-pro/kontext` | 文字与可选流程中的商品参考图 |
| `video.generate` | `fal-ai/kling-video/v3/standard/text-to-video` | 文字提示词，可选画幅 |
| `video.generate` | `fal-ai/kling-video/v3/standard/image-to-video` | 当前项目、镜头与分镜版本的已审核关键帧 |

同一能力可将两种输入模式分别设为主备模型，后端按输入类型匹配模型。图片按 9:16 生成。视频支持 3–15 秒，图生视频继承关键帧画幅。生成结果会尝试归档到私有桶，视频归档失败时可通过供应商结果地址查看。生成方案里的图片与视频提示词可以分开调整。旧项目会使用原画面提示词作为回退。

### 参考片与语音

已保存的参考片分析可在导演分镜规划中手动引用。分析接口使用独立的 `vision.analyze` 路由和额度，支持最长 120 秒的参考片，服务端抽取最多四帧。

为 `speech.stt` 和 `speech.tts` 分别配置兼容模型、路由和额度。TTS 模型参数可设置 `voice`，默认 `alloy`。云端语音面板支持录音、确认或编辑转写，再复用云端导演聊天。用户主动请求播报时才调用 TTS。应用不保存源录音。

可复用现有 `https://api.deepseek.com` 的 OpenAI 兼容服务商。选择「语音识别」或「语音合成」后，后台会填好本项目的配置 ID `deepseek-asr` 或 `deepseek-tts`。转写使用 DeepSeek `/v1/tools/asr`，合成使用 `/v1/tools/tts` 并返回 WAV。合成默认音色为 `stella`，可在模型参数填写 `{"voice":"tide"}`。分别设置两项能力的路由和对应工作空间角色的每日额度。

### 运行指标

管理后台可按能力和模型查看当天调用次数、成功率、平均耗时及供应商上报的 Token。fal 图片模型可选配置 `estimated_usd_per_image`，视频模型可选配置 `estimated_usd_per_second`。这些是已完成任务的预估费用，实际账单以供应商为准。

### 额度与幂等

- 每次成功入队占用 1 次视频额度。
- 额度按 UTC 日、用户和工作空间统计。
- 失败任务保留额度占用，不自动退回。
- 同一用户、同一项目、同一 request_key 的重复提交会返回已有任务，避免重复排队。
- 提交前校验已保存的分镜版本；若版本已变化，需要先重新打开或保存项目。
- workspace_owner、workspace_admin、creator 可以在有正数额度时提交；editor 和 viewer 只能查看视频记录。
- 停用 Provider 或撤销额度会阻止新任务；已提交到供应商的任务仍由 Worker 查询和更新。

视频任务的额度是平台任务次数，不等同于 fal 实际账单。供应商的实际计费、结果托管和可访问期限以 [fal Kling v3 API](https://fal.ai/models/fal-ai/kling-video/v3/standard/text-to-video/api) 为准。

## 数据结构与字段约束

### 云端分镜字段

当前每个镜头使用以下字段：

| 字段 | 类型 / 约束 | 说明 |
| --- | --- | --- |
| id | 字符串，1–48 位 | 镜头唯一 ID，仅允许字母、数字、下划线和连字符 |
| role | 字符串，最多 160 字符 | 镜头叙事角色 |
| duration | 整数，2–8 | 镜头时长（秒） |
| shotSize | 字符串，最多 160 字符 | 景别 |
| cameraMotion | 固定枚举 | 温柔定格、慢慢推进、柔和横移、轻轻拉远 |
| transition | 字符串，最多 160 字符 | 转场方式 |
| lighting | 字符串，最多 160 字符 | 光线描述 |
| script | 字符串，最多 1500 字符 | 口播 / 脚本 |
| prompt | 字符串，最多 2500 字符 | 镜头画面提示词 |
| image | 固定枚举 | cafe、florist、limestone、bottle、droplet、skin |
| altImage | 固定枚举 | 候选画面素材 key，与 image 使用相同枚举 |
| image_prompt / video_prompt | 可选字符串 | 关键帧与动态视频提示词，兼容旧分镜 |

分镜约束：

- 单个项目至少 1 镜、最多 16 镜。
- 单镜时长为 2–8 秒。
- 全部分镜总时长不得超过 120 秒。
- 镜头 ID 不可重复。
- 分镜结构使用严格字段校验，未知字段会被拒绝。

示例：

~~~json
{
  "id": "s1",
  "role": "开场吸引",
  "duration": 4,
  "shotSize": "近景特写",
  "cameraMotion": "慢慢推进",
  "transition": "软切",
  "lighting": "清晨窗边斜射暖光",
  "script": "推开门，让清晨第一缕阳光和咖啡香一起落下来。",
  "prompt": "Morning sunlight streaming through cafe window onto a ceramic coffee cup.",
  "image": "cafe",
  "altImage": "florist"
}
~~~

### 当前主要数据库实体

| 表 | 用途 |
| --- | --- |
| users | 用户、密码摘要、邮箱验证状态和平台角色 |
| email_challenges | 邮箱验证 / 密码重置验证码摘要、过期时间和尝试次数 |
| sessions | Cookie 会话令牌摘要与过期时间 |
| workspaces | 工作空间 |
| workspace_memberships | 工作空间成员及角色 |
| ai_providers | 服务商配置与加密凭据 |
| ai_models | 模型 ID、能力、参数和启用状态 |
| ai_routes | 能力对应的主模型和备用模型 |
| ai_access_policies | 能力、工作空间角色和日额度 |
| audit_logs | 管理操作审计记录 |
| projects | 云端项目及当前分镜版本号 |
| storyboard_versions | 按版本追加保存的分镜快照 |
| conversation_turns | 项目对话、模型回复和结构化操作 |
| chat_usage | 用户在工作空间中的每日聊天请求计数 |
| video_jobs | 视频任务、镜头、模型 Provider、状态和结果 URL |

**当前后端尚无** products、store_profiles、past_creatives、product_assets、向量知识库或图片生成结果等数据表。商家记忆和素材库页面不能据此理解为已具备云端商品知识库。

## 账号、角色与额度

### 工作空间角色

| 角色 | 创建项目 | 编辑 / 保存分镜 | 云端 AI 对话 | 提交视频任务 | 查看项目 |
| --- | --- | --- | --- | --- | --- |
| workspace_owner | 是 | 是 | 是 | 是 | 是 |
| workspace_admin | 是 | 是 | 是 | 是 | 是 |
| creator | 是 | 是 | 是 | 是 | 是 |
| editor | 否 | 是 | 否 | 否 | 是 |
| viewer | 否 | 否 | 否 | 否 | 是 |

工作空间所有者和管理员可以管理成员。工作空间管理员不能修改所有者或管理其他管理员角色；管理员角色的管理由所有者负责。

### 平台角色

| 角色 | 权限 |
| --- | --- |
| platform_super_admin | 管理后台读写，包括服务商、模型、路由、额度和邮件测试 |
| platform_operator | 管理后台只读查看 |
| none | 无平台管理后台权限 |

### 安全机制

- 密码使用 Argon2id 哈希。
- 邮箱验证码为 6 位数字，有效期 5 分钟，最多允许 5 次尝试。
- 登录会话使用 HttpOnly Cookie，默认有效期 7 天；非开发环境启用 Secure。
- 支持当前会话退出和账号所有会话撤销。
- 注册、登录、验证码和管理测试接口使用 Redis 限流。
- 写请求校验 Origin 是否与 FRONTEND_ORIGIN 一致。
- 服务商 API Key 使用 Fernet 加密，接口只返回掩码。
- OpenAI 兼容服务商必须使用 HTTPS，并通过 AI_PROVIDER_ORIGINS 来源白名单校验。
- 项目、分镜、对话和视频记录按工作空间成员权限访问。

## API 概览

API 前缀为 /api/v1。完整请求与响应结构可在启动服务后通过 /docs 查看。

| 方法 | Endpoint | 作用 |
| --- | --- | --- |
| GET | /health | 检查数据库和 Redis |
| POST | /auth/register | 注册并发送验证邮件 |
| POST | /auth/verify | 验证邮箱 |
| POST | /auth/login | 登录并创建 Cookie 会话 |
| POST | /auth/forgot-password | 发起密码重置 |
| POST | /auth/reset-password | 重置密码并撤销现有会话 |
| GET / PUT | /auth/me | 获取当前账号资料 / 更新显示名称 |
| POST | /auth/logout | 退出当前会话 |
| POST | /auth/logout-all | 撤销账号全部会话 |
| GET / POST | /workspaces | 列出 / 创建工作空间 |
| GET | /workspaces/{workspace_id}/usage | 查看本人在工作空间的当日额度 |
| GET | /workspaces/{workspace_id}/members | 查看成员（需管理权限） |
| PUT | /workspaces/{workspace_id}/members | 添加或更新成员 |
| DELETE | /workspaces/{workspace_id}/members/{user_id} | 移除成员 |
| GET / POST | /workspaces/{workspace_id}/projects | 列出 / 创建云端项目 |
| GET | /projects/{project_id} | 读取项目、分镜版本和对话历史 |
| PUT | /projects/{project_id}/storyboard | 保存分镜新版本 |
| POST | /projects/{project_id}/chat | 调用 llm.chat 修改分镜 |
| GET / POST | /projects/{project_id}/videos | 查询 / 提交视频任务 |
| GET | /admin/providers、/admin/models | 查询服务商和模型 |
| POST | /admin/providers、/admin/models | 新建服务商和模型 |
| PUT | /admin/providers/{provider_id}、/admin/models/{model_id} | 更新服务商和模型 |
| GET | /admin/routes | 查询能力路由 |
| PUT | /admin/routes/{capability} | 配置能力主模型和备用模型 |
| GET | /admin/policies | 查询角色日额度 |
| PUT | /admin/policies/{capability}/{role} | 配置指定能力和角色的日额度 |
| GET | /admin/audit | 查看审计记录 |
| GET | /admin/email | 查看邮件配置 |
| PUT | /admin/email | 保存平台 SMTP 配置 |
| POST | /admin/email/test | 发送测试邮件 |
| GET | /admin/video-usage | 查看当日视频任务状态统计 |

写接口的字段约束、错误码和鉴权要求以 FastAPI OpenAPI 文档为准。

## 环境变量

配置文件模板：backend/.env.example。

| 变量 | 用途 | 默认 / 要求 |
| --- | --- | --- |
| APP_ENV | 运行环境 | 本地为 development；部署建议 production |
| APP_SECRET_KEY | 会话与验证码 HMAC 摘要密钥 | 至少 32 字节 |
| CREDENTIAL_ENCRYPTION_KEY | 服务商 API Key 的 Fernet 加密密钥 | 使用 Fernet 生成的 Base64 URL-safe 密钥 |
| FRONTEND_ORIGIN | 允许写请求的前端来源 | http://localhost:5173 |
| DATABASE_URL | PostgreSQL 连接地址 | Compose 在容器内注入 |
| REDIS_URL | Redis 连接地址 | Compose 在容器内注入 |
| SMTP_HOST | SMTP 主机 | 本地 Compose 为 mail |
| SMTP_PORT | SMTP 端口 | 本地为 1025 |
| SMTP_USERNAME / SMTP_PASSWORD | SMTP 认证 | 按邮件服务商要求配置 |
| SMTP_STARTTLS | 是否启用 STARTTLS | 本地 Mailpit 为 false；非开发环境必须启用 |
| SMTP_ALLOWED_HOSTS | 管理后台可配置的 SMTP 主机 | 默认 smtp.qq.com,smtp.resend.com，多个主机用英文逗号分隔 |
| EMAIL_FROM | 邮件发件人 | 本地为 director@example.com |
| AI_PROVIDER_ORIGINS | OpenAI 兼容 Provider 的 HTTPS 来源白名单 | 默认 https://api.openai.com，多个来源用逗号分隔 |

生产部署应使用独立的数据库和 Redis 凭据、正式 SMTP 服务、HTTPS 反向代理及持久化密钥。不要将 .env、API Key 或 Fernet 密钥提交到 Git。

## 验证与测试

前端浏览器回归使用构建产物和模拟 API，可独立于后端运行。执行 `npm ci` 后，设置 `PLAYWRIGHT_CORE_PATH` 和 `CHROME_PATH` 指向已安装的 Playwright Core 和 Chromium；也可以在本地安装 `playwright-core` 并运行 `npx playwright-core install chromium`。接着执行 `npm run test:browser`。

`DIRECTOR_REFERENCE_FIXTURE` 可指定一个浏览器可播放的短视频，用于验证参考片上传、抽帧和选帧。设置 `DIRECTOR_VERIFY_SCREENSHOTS` 可保存 320、390、1023 和 1024 px 的参考片页面截图。

在本地开发服务启动后执行：

~~~bash
npm run build
docker compose -p director-platform exec -T api alembic check
python3 backend/tests/auth_smoke.py
python3 backend/tests/admin_smoke.py
~~~

测试脚本说明：

| 文件 | 覆盖范围 | 运行要求 |
| --- | --- | --- |
| backend/tests/auth_smoke.py | 邮箱验证、登录、密码重置、会话撤销、工作空间隔离和成员权限 | 本地 Vite、API、Mailpit 均运行 |
| backend/tests/admin_smoke.py | 平台管理员 / 运营角色、Provider 密钥加密、主备路由、额度、云端项目、分镜版本和 Mock 对话 | 本地 Docker Compose 开发环境；会创建测试账号并写入测试配置 |
| backend/tests/catalog_smoke.py | 商家档案、商品、私有素材、上传校验和跨空间拒绝 | API 容器内运行，使用独立测试数据库和可用的 S3 兼容存储 |
| backend/tests/planner_smoke.py | 项目简报、商品上下文、计划预览、确认、取消、版本保护和执行轨迹 | API 容器内运行，使用独立测试数据库 |
| backend/tests/agent_smoke.py | 旧接口格式、模糊指令、无效操作、幂等重放与工作空间隔离 | 已迁移的独立测试数据库，在 API 容器运行 |
| backend/tests/reference_smoke.py | 实际抽帧、私有视频读取、Mock 分析和额度 | 专用数据库与 S3 兼容存储 |
| backend/tests/image_smoke.py | 关键帧任务、商品图、审核和视频资格 | 专用数据库与 S3 兼容存储 |
| backend/tests/speech_smoke.py | 音频规范化、转写、合成协议与额度 | 专用数据库，模拟供应商响应 |
| backend/tests/agent_eval.py | 58 个确定性导演契约案例 | API 容器，无外部调用 |
| backend/tests/video_smoke.py | 视频接口权限、额度、幂等、Worker 状态流转和 fal HTTP 请求协议 | 在 API 容器运行，测试数据库独立于正常 Worker |

Agent 专项测试可在临时数据库中运行。将 `DATABASE_URL` 指向已创建且与开发数据隔离的测试库。

~~~bash
docker compose -p director-platform exec -T -e DATABASE_URL api \
  sh -c 'alembic upgrade head && python -' < backend/tests/agent_smoke.py
~~~

视频专项测试通过 Mock HTTP 响应验证 fal 请求协议，不需要真实 fal API Key，也不会产生真实视频生成费用。它会写入视频模型路由和角色额度，必须使用独立测试数据库。

## 目录结构

~~~text
.
├── backend/
│   ├── app/
│   │   ├── auth.py              # 邮箱验证、登录、会话
│   │   ├── workspaces.py        # 工作空间与成员管理
│   │   ├── projects.py          # 云端项目、分镜与聊天 API
│   │   ├── project_store.py     # 项目访问权限与版本读写
│   │   ├── agent/              # 云端对话编排、内部计划与版本化 Prompt
│   │   ├── storyboards.py       # 分镜 Schema 与结构化操作校验
│   │   ├── providers.py         # Provider 加密、LLM 适配器和路由
│   │   ├── admin.py             # AI 管理后台 API
│   │   ├── videos.py            # 视频任务 API
│   │   ├── video_provider.py    # fal Queue 适配器
│   │   ├── video_worker.py      # 异步任务 Worker
│   │   ├── models.py            # SQLAlchemy 数据模型
│   │   └── security.py          # 会话、权限和 Redis 限流
│   ├── migrations/              # Alembic 迁移
│   ├── tests/                   # 认证、管理和视频 Smoke Tests
│   ├── requirements.txt
│   └── Dockerfile
├── src/
│   ├── app/                     # 工作台布局、状态与页面切换
│   ├── features/
│   │   ├── auth/                # 账号入口
│   │   ├── admin/               # AI 管理后台
│   │   ├── chat/                # 导演对话
│   │   ├── projects/            # 云端项目
│   │   ├── storyboard/          # 分镜模型、导演指令与编辑器
│   │   ├── production/          # 本地预览、时间线、视频任务和导出
│   │   ├── panels/              # 商家记忆、参考片、素材和复盘工具
│   │   └── voice/               # 语音交互演示
│   ├── services/                # 前端 API 客户端
│   ├── data/                    # 内置素材与店铺预设
│   ├── assets/                  # 示例视觉素材
│   ├── styles/                  # 主样式与天光主题
│   └── main.js                  # 前端入口
├── docs/
│   ├── DIRECTOR_AGENT_DESIGN.md # 导演 Agent 当前实现与演进设计
│   └── screenshots/             # README 页面截图
├── public/                      # 图标等静态资源
├── docker-compose.yml
├── package.json
├── vite.config.js
└── README.md
~~~

---

**项目状态：** 当前仓库已经具备可体验的创作前端、云端项目 / 分镜管理、云端 LLM 分镜修改和 fal 单镜头视频生成链路；完整的商品知识库、历史作品学习、生图与关键帧审核、整片视频生产仍需后续开发。
