# DIRECTOR 系统架构设计说明

> 文档版本：V1.0  
> 日期：2026-12-01  
> 适用仓库：JimmyZhang06/Director-shop  
> 文档状态：架构方案，待按阶段实施

## 1. 文档目的

本文定义 DIRECTOR 从当前前端原型升级为可持续迭代的 AI 视频创作平台时的总体架构。重点覆盖：

- AI 服务统一配置：LLM、视频生成、图片生成、语音识别 STT、语音合成 TTS。
- 管理后台：服务商凭据、模型、默认路由、调用测试、用户、角色、权限、用量和审计。
- 用户体系：邮箱注册、邮箱验证、邮箱验证码登录、密码登录、密码重置、会话管理。
- 创作业务：项目、对话、分镜版本、素材、语音任务、视频生成任务、质检和审核。
- 前后端通信：REST API、SSE；实时语音阶段再引入 WebRTC。

本文是设计与实施依据，不代表仓库中这些后端能力已经实现。

## 2. 当前项目现状与改造目标

当前仓库是 Vite + 原生 JavaScript + Tailwind CSS 的前端项目。主要模块包括：

- 聊天：src/features/chat/chat.js
- 导演指令：src/features/storyboard/director.js
- 分镜编辑：src/features/storyboard/editor.js、model.js
- 语音交互：src/features/voice/voice.js
- 视频生产：src/features/production/production.js
- 素材面板：src/features/panels/local-media.js
- 全局前端状态：src/app/state.js

当前聊天指令、语音回复、视频逐镜生成等部分仍以本地逻辑或模拟状态为主；素材库已有浏览器本地存储实现。后续改造应保留现有页面和交互，逐步将数据读写、AI 调用、任务执行和权限判断迁移到后端。

### 2.1 V1 目标

1. 用户可通过邮箱创建账号并登录。
2. 用户只能访问自己所属工作空间及有权限的项目。
3. 平台管理员可在后台配置 AI 服务商、API Key、模型和默认路由。
4. 平台管理员可为角色或工作空间分配可用的 AI 能力。
5. 前端不接触任何第三方 AI API Key。
6. 用户可通过后端 API 调用 LLM、STT、TTS 和视频生成能力。
7. 长耗时任务由 Worker 执行，前端通过 SSE 查看状态。
8. 对话、分镜、素材、任务、用量和审计数据持久化。

### 2.2 V1 暂不处理

- 面向用户的 BYOK（用户自行填写并管理第三方 API Key）。
- 多区域主动灾备。
- 多 Agent 自主协商。
- 实时语音双工通话和语音视频会议。
- 复杂的企业 SSO、SAML、SCIM。
- 自动化财务结算和第三方支付订阅。

## 3. 架构原则

### 3.1 管理面与运行面分离

系统分成两个逻辑平面：

- **管理面 Control Plane**：平台管理员配置服务商、凭据、模型、路由、用户、角色、权限、额度和系统策略。
- **运行面 Runtime Plane**：创作者登录后进行聊天、语音识别、语音合成、素材管理、分镜编辑和视频生成。

管理面写入配置；运行面读取已启用的配置并按权限调用服务。普通用户不能读取密钥，也不能修改平台级服务配置。

### 3.2 模型能力与服务商解耦

业务代码只依赖统一能力接口，例如 chat、speech_to_text、text_to_speech、video_generate，不直接绑定某一家厂商 SDK。

通过 Provider Adapter 适配不同供应商。更换服务商时，优先只修改后台路由配置，不修改前端业务流程。

### 3.3 后端是可信状态源

前端状态只用于交互展示。用户、工作空间、项目、分镜版本、任务状态、权限、用量和账单均以服务端数据为准。

### 3.4 默认最小权限

所有 API 默认拒绝未授权访问。服务调用必须同时满足：

1. 用户身份有效；
2. 用户对工作空间或项目有访问权限；
3. 用户角色具有对应功能权限；
4. 工作空间或角色被允许使用目标 AI 能力；
5. 目标模型和服务路由处于启用状态；
6. 用量或额度策略允许本次调用。

### 3.5 密钥不下发客户端

第三方 API Key、SMTP 密码、对象存储密钥只保存在服务端。前端只拿到服务能力名称、可用模型展示信息和任务结果。

## 4. 总体系统架构

~~~mermaid
flowchart TB
  subgraph Client["客户端"]
    Web["DIRECTOR 创作端<br/>Vite / JavaScript"]
    Admin["管理后台<br/>/admin"]
  end

  Edge["HTTPS / Reverse Proxy"]
  API["FastAPI<br/>模块化单体 API"]

  subgraph Runtime["业务模块"]
    Auth["认证与会话"]
    Tenant["工作空间与权限"]
    Chat["对话与 Director Agent"]
    Story["项目与分镜版本"]
    Voice["STT / TTS"]
    Asset["素材管理"]
    Gen["视频生成任务"]
    Usage["用量与审计"]
    AdminSvc["后台管理服务"]
  end

  subgraph Infra["基础设施"]
    PG[("PostgreSQL")]
    Redis[("Redis")]
    Worker["Celery Worker"]
    Storage[("S3 / R2 / OSS")]
    Mail["邮件服务 SMTP / API"]
    FFmpeg["FFmpeg / QC"]
  end

  subgraph Providers["外部 AI 服务"]
    LLM["LLM Provider"]
    STT["STT Provider"]
    TTS["TTS Provider"]
    Video["Video Provider"]
    Image["Image Provider"]
  end

  Web --> Edge
  Admin --> Edge
  Edge --> API
  API --> Auth
  API --> Tenant
  API --> Chat
  API --> Story
  API --> Voice
  API --> Asset
  API --> Gen
  API --> Usage
  API --> AdminSvc
  Auth --> PG
  Tenant --> PG
  Chat --> PG
  Story --> PG
  Voice --> PG
  Asset --> PG
  Gen --> PG
  Usage --> PG
  API --> Redis
  API --> Storage
  API --> Mail
  Redis --> Worker
  Worker --> PG
  Worker --> Storage
  Worker --> LLM
  Worker --> STT
  Worker --> TTS
  Worker --> Video
  Worker --> Image
  Worker --> FFmpeg
  API -. SSE .-> Web
~~~

### 4.1 部署形态

V1 使用模块化单体，不拆成多个微服务：

- 一个 FastAPI 应用，内部按领域模块组织。
- 一个或多个 Celery Worker，执行语音转写、TTS、视频生成、合成和质检。
- PostgreSQL 保存业务数据。
- Redis 用于任务队列、短期缓存、限流和事件协调。
- S3 兼容对象存储保存图片、音频、视频和导出文件。
- 邮件服务负责注册验证、登录验证码和密码重置。

模块化单体可以降低初期部署复杂度，同时保留后续拆分边界。

## 5. 前台与管理后台

### 5.1 创作端

建议保留当前 DIRECTOR 主工作台，并增加独立登录态：

- 登录 / 注册 / 找回密码。
- 项目列表与项目详情。
- 创意对话与 Director Agent。
- 分镜编辑和版本历史。
- 语音录入、识别结果确认、语音播报。
- 图片、视频、音频素材库。
- 视频生成、进度、失败重试、审核和导出。
- 个人资料、会话设备和使用量。

### 5.2 管理后台

管理后台与创作端使用同一后端、不同路由和权限策略。V1 可先在同一 Vite 应用中增加独立 /admin 页面，后续需要时再拆独立前端。

建议菜单：

| 菜单 | 功能 |
|---|---|
| 仪表盘 | 用户数、任务数、成功率、调用量、成本概览 |
| AI 服务商 | 新增、编辑、停用服务商连接；设置 API Endpoint 和凭据 |
| 模型管理 | 模型名称、能力类型、参数、上下文、价格和可用状态 |
| 服务路由 | 设置默认模型、按能力路由、优先级和降级模型 |
| 调用测试 | 测试连通性、模型响应、STT/TTS 测试 |
| 用户管理 | 查询、禁用、解封、重置会话、查看用量 |
| 角色与权限 | 管理角色、功能权限和模型使用范围 |
| 工作空间 | 创建、归属、成员、项目访问策略 |
| 用量与额度 | 请求量、Token、音频时长、视频生成秒数、成本和限额 |
| 审计日志 | 管理员配置变更、登录、密钥轮换和权限变更 |
| 邮件配置 | SMTP/API 邮件服务、发件人、模板和发送测试 |
| 系统设置 | 注册策略、验证码策略、文件限制和安全策略 |

管理后台中的 API Key 输入框只允许写入或替换密钥；读取时只显示掩码，例如 sk-****abcd。不得提供查看明文密钥的接口。

## 6. AI 服务配置与路由

### 6.1 服务能力分类

统一抽象以下能力：

| capability | 用途 | 主要输入 | 主要输出 |
|---|---|---|---|
| llm.chat | 对话、意图理解、脚本和分镜 | messages、tools、参数 | 文本或结构化 JSON |
| image.generate | 图片生成 | prompt、尺寸、参考图 | 图片文件 |
| video.generate | 视频生成 | prompt、参考图、时长、比例 | 视频任务和文件 |
| speech.stt | 语音识别 | 音频文件或音频流 | 文本、时间戳 |
| speech.tts | 语音合成 | 文本、音色、语速 | 音频文件或音频流 |
| embedding | 可选，后续知识检索 | 文本 | 向量 |

### 6.2 配置层级

建议采用以下配置层级：

1. **Provider Connection**：供应商连接，包括供应商、Endpoint、认证方式、密钥引用、超时和区域。
2. **Model Definition**：具体模型，包括供应商模型 ID、能力、参数范围、价格和启用状态。
3. **Service Route**：业务能力路由，例如 director.chat、voice.stt、voice.tts、video.generate。
4. **Access Policy**：哪些角色或工作空间可使用哪些能力和模型。
5. **Quota Policy**：调用次数、Token、音频时长、视频生成时长和预算限制。

逻辑路由示例：

- director.chat → LLM A / Model X
- voice.stt → STT Provider B / Model Y
- voice.tts → TTS Provider C / Model Z
- video.generate → Video Provider D / Model Q

前端只请求业务能力，不传递供应商 API Key，也不决定实际调用哪个凭据。

### 6.3 服务路由规则

路由解析顺序：

1. 识别请求的 capability。
2. 校验用户、工作空间和角色权限。
3. 查找工作空间覆盖配置；无覆盖时使用平台默认路由。
4. 选择启用且健康的主模型。
5. 按配置尝试备用模型；仅在兼容且允许降级时执行。
6. 记录 provider、model、request_id、耗时、用量和结果状态。
7. 失败时返回统一错误码，不泄漏供应商密钥或内部异常。

V1 默认只允许平台管理员配置平台级 Provider Connection。工作空间可配置“是否允许使用”和额度，不直接接触密钥。个人 BYOK 暂不纳入 V1。

### 6.4 服务商配置字段

- display_name：后台展示名称。
- provider_type：供应商类型。
- capability：支持的能力。
- base_url：API Endpoint。
- credential：加密保存的认证信息。
- enabled：是否启用。
- timeout_seconds：请求超时。
- region：服务区域。
- extra_config：非敏感参数。
- health_status：最近一次健康检查状态。
- last_tested_at：最近测试时间。

认证信息需加密保存；生产环境优先使用云 KMS / Secret Manager，数据库仅存密文或密钥引用。

## 7. 用户、邮箱登录与权限体系

### 7.1 认证方式

V1 支持：

- 邮箱注册 + 邮箱验证码验证。
- 邮箱 + 密码登录。
- 邮箱 + 一次性验证码登录（可配置启用）。
- 忘记密码 / 重置密码。
- 退出当前会话 / 退出全部设备。
- 管理员邀请用户。

建议使用 Argon2id 保存密码哈希。邮箱验证码必须哈希存储，设置有效期、尝试次数、发送频率和 IP 限流。

### 7.2 角色设计

采用 RBAC（Role-Based Access Control），并结合工作空间数据隔离。

| 角色 | 作用范围 | 典型权限 |
|---|---|---|
| platform_super_admin | 全平台 | 管理服务商、模型、全平台用户、角色、系统设置 |
| platform_operator | 全平台受限 | 查看运营数据、处理用户问题，不可读取密钥 |
| workspace_owner | 所属工作空间 | 管理成员、项目、额度和工作空间配置 |
| workspace_admin | 所属工作空间 | 管理成员和项目，不可修改平台服务商 |
| creator | 所属工作空间 | 创建项目、聊天、编辑分镜、生成视频 |
| editor | 被授权项目 | 编辑分镜和素材，不可管理成员 |
| viewer | 被授权项目 | 只读查看和下载被允许的资产 |

权限判断不能只检查前端隐藏菜单；每个后端 API 都必须执行权限检查。

### 7.3 权限维度

至少区分：

- 功能权限：是否能创建项目、上传素材、生成视频、使用语音等。
- 数据权限：能访问哪些 workspace、project 和 asset。
- 模型权限：能否使用某一 capability 或指定模型。
- 额度权限：每日 / 每月次数、Token、音频分钟数、视频秒数和费用上限。
- 管理权限：是否能邀请用户、调整角色、禁用成员。

### 7.4 邮箱登录安全

- 验证码建议 5–10 分钟有效，单次使用。
- 对邮箱、IP、设备设置发送频率和验证失败限制。
- 不向客户端返回账号是否存在等可用于枚举用户的信息。
- 登录会话采用 Secure、HttpOnly、SameSite Cookie。
- 使用 Cookie 时，对写操作实施 CSRF 防护。
- 管理员账号强制 MFA 是后续上线要求；V1 至少限制管理员邀请和登录审计。

## 8. 核心业务流程

### 8.1 邮箱注册与登录

~~~mermaid
sequenceDiagram
  participant U as User
  participant FE as Frontend
  participant API as FastAPI
  participant DB as PostgreSQL
  participant Mail as Email Provider

  U->>FE: 输入邮箱
  FE->>API: POST /auth/email/send-code
  API->>DB: 保存验证码哈希与过期时间
  API->>Mail: 发送验证邮件
  Mail-->>U: 收到验证码
  U->>FE: 输入验证码与密码
  FE->>API: POST /auth/register
  API->>DB: 校验验证码、创建用户和工作空间
  API-->>FE: 创建成功并建立会话
~~~

### 8.2 STT 语音识别

V1 使用“录音文件上传 + 后端识别”的方式：

1. 浏览器通过 MediaRecorder 采集音频。
2. 前端将音频提交给 DIRECTOR 后端。
3. 后端校验文件类型、大小、用户权限和额度。
4. 后端根据 voice.stt 路由选择服务商。
5. Worker 或 API 服务调用 STT Provider。
6. 返回识别文本，写入对话记录。
7. 用户确认识别文本后，进入普通聊天链路。

### 8.3 TTS 语音合成

1. Director Agent 生成回复文本。
2. 前端或后端请求 TTS 任务。
3. 后端检查用户是否有 TTS 权限和剩余额度。
4. 后端选择 voice.tts 路由及音色。
5. TTS Provider 返回音频流或音频文件。
6. 音频文件保存到对象存储，短期播放 URL 返回前端。
7. 记录字符数、音频时长、模型和成本。

### 8.4 视频生成

1. 用户确认分镜版本和预算。
2. 后端创建 generation_job，记录不可变的 storyboard_version_id。
3. 任务进入 Redis / Celery 队列。
4. Worker 逐镜调用 Video Provider。
5. 保存每镜结果、供应商任务 ID 和错误信息。
6. FFmpeg 合成视频并运行 QC。
7. 后端更新任务状态。
8. 前端通过 SSE 收到进度和最终结果。

## 9. 数据与租户隔离

V1 建议引入 Workspace 作为数据隔离边界。用户可以属于一个或多个工作空间；项目、对话、素材、生成任务都归属于工作空间。

关键规则：

- 所有业务数据表都应有 workspace_id，或通过 project_id 关联到 workspace。
- 查询必须在服务端注入当前用户可访问的 workspace 范围。
- 不允许仅凭客户端传入的 project_id 访问项目。
- 管理员跨工作空间访问必须有明确的管理权限，并写入审计日志。
- 文件下载使用短时效签名 URL，不暴露对象存储 Bucket 权限。

## 10. 关键数据实体

| 实体 | 说明 |
|---|---|
| users | 用户账号、邮箱、密码哈希、状态 |
| workspaces | 工作空间 |
| workspace_memberships | 用户与工作空间关系、角色 |
| roles / permissions | 角色和功能权限 |
| invitations | 工作空间邀请 |
| auth_challenges | 邮箱验证码和密码重置挑战 |
| sessions | 登录会话和设备信息 |
| provider_connections | AI / 邮件供应商连接 |
| model_definitions | 模型能力和参数定义 |
| service_routes | 业务能力到模型的路由 |
| role_model_permissions | 角色可使用的能力 / 模型 |
| projects | 创作项目 |
| conversations / messages | 对话和消息 |
| storyboard_versions / shots | 分镜版本和镜头 |
| assets | 图片、视频、音频文件元数据 |
| generation_jobs | 视频生成任务 |
| usage_records | 调用量和成本记录 |
| audit_logs | 管理和安全审计 |

## 11. 安全、可靠性与可观测性

### 11.1 密钥安全

- API Key 和 SMTP 密码只在服务端接收、加密和使用。
- 数据库不保存明文密钥。
- 日志中对 Authorization、API Key、Cookie、验证码、密码进行脱敏。
- 管理员读取配置时只返回掩码。
- 支持密钥轮换、停用和连接测试。
- 不允许普通用户调用管理接口或查看 Provider Connection。

### 11.2 任务可靠性

- 任务使用唯一 job_id 和幂等键，避免重复扣费和重复生成。
- Worker 任务必须支持超时、重试、取消和失败归档。
- 供应商回调必须验证签名；轮询任务必须有最大次数和退避策略。
- 任务状态以数据库为准，Redis 只用于调度和短期协调。
- SSE 断线后支持通过 job 查询接口恢复状态。

### 11.3 可观测性

每次模型调用至少记录：

- request_id、user_id、workspace_id、project_id。
- capability、provider_id、model_id。
- 开始时间、结束时间、耗时。
- 输入输出用量（Token、字符、音频秒数、视频秒数）。
- 估算成本、供应商请求 ID。
- 成功 / 失败状态、错误分类和重试次数。

默认不记录完整原始音频、完整提示词或敏感用户内容；如需调试留存，应提供明确的数据保留策略和权限控制。

## 12. 主要非功能要求

| 维度 | V1 要求 |
|---|---|
| 安全 | 密钥服务端托管、RBAC、租户隔离、审计 |
| 可用性 | API 与 Worker 独立运行，任务可恢复 |
| 扩展性 | Provider Adapter 可增加供应商 |
| 可维护性 | 模块化单体、统一错误结构、数据库迁移 |
| 可观测性 | 请求 ID、结构化日志、调用记录 |
| 成本控制 | 调用前额度校验、调用后实际用量记账 |
| 数据安全 | 对象存储私有桶、签名 URL、备份 |
| 体验 | 聊天流式输出、任务 SSE、刷新后恢复状态 |

## 13. 建议实施顺序

1. 认证、邮箱服务、用户和工作空间。
2. 管理后台骨架、Provider Connection、模型和服务路由。
3. RBAC、模型权限、用量记录和审计日志。
4. REST API 客户端封装，前端登录和项目持久化。
5. LLM 对话和结构化分镜修改。
6. STT 文件上传识别、TTS 语音合成。
7. 视频生成 Worker、对象存储、FFmpeg 和 QC。
8. SSE 任务进度、历史资产和管理后台统计。
9. 实时语音 WebRTC（后续版本）。

## 14. 关键架构决策

| 决策 | V1 选择 | 原因 |
|---|---|---|
| 后端形态 | FastAPI 模块化单体 | 初期开发和部署成本低 |
| 数据库 | PostgreSQL | 关系数据、事务和审计适配度高 |
| 任务队列 | Redis + Celery | 视频、语音任务异步执行 |
| 通信 | REST + SSE | 覆盖普通请求和服务端进度推送 |
| 实时语音 | 暂缓 WebRTC | 先完成稳定的录音上传和 TTS |
| 认证 | 邮箱验证码 + 密码 | 注册、登录和找回密码路径完整 |
| 权限 | RBAC + Workspace 数据隔离 | 兼顾角色和数据边界 |
| 密钥 | KMS / Secret Manager + 加密字段 | 避免密钥泄露 |
| 前端 | 保留 Vite 原生 JS | 降低对现有原型的改造成本 |

---
