# DIRECTOR 后端技术实现方案

> 文档版本：V1.0  
> 日期：2026-12-01  
> 对应架构文档：docs/architecture/01-system-architecture.md  
> 文档状态：实施设计，代码尚待开发

## 1. 技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 前端 | Vite + Vanilla JavaScript + Tailwind | 复用现有创作端 |
| 后端 | Python 3.12 + FastAPI | REST API、SSE、依赖注入 |
| 数据校验 | Pydantic v2 | 请求和响应 Schema |
| ORM | SQLAlchemy 2.x | 数据库访问 |
| 迁移 | Alembic | Schema 版本管理 |
| 数据库 | PostgreSQL 16+ | 用户、项目、任务、审计 |
| 队列 | Redis + Celery | 异步语音和视频任务 |
| 文件存储 | S3 兼容存储（R2 / S3 / OSS） | 图片、音频、视频 |
| 视频处理 | FFmpeg | 合成、转码、抽帧和 QC |
| 邮件 | SMTP 或邮件 API Provider | 验证码、邀请和密码重置 |
| 密码 | Argon2id | 密码哈希 |
| 密钥 | 云 KMS / Secret Manager | Provider API Key 加密 |
| 测试 | Pytest | 单元、接口和集成测试 |
| 部署 | Docker Compose 起步 | API、Worker、DB、Redis |

建议第一版不要拆微服务。API 和 Worker 分开进程部署，业务代码仍在一个 backend 项目中。

## 2. 代码目录建议

在仓库根目录新增 backend：

~~~text
Director-shop/
├── src/                          # 现有 Vite 前端
│   ├── app/
│   ├── features/
│   ├── services/                  # 新增：统一前端 API 客户端
│   └── ...
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── core/
│   │   │   ├── config.py
│   │   │   ├── security.py
│   │   │   ├── permissions.py
│   │   │   ├── encryption.py
│   │   │   ├── logging.py
│   │   │   └── errors.py
│   │   ├── api/
│   │   │   ├── deps.py
│   │   │   └── v1/
│   │   │       ├── router.py
│   │   │       ├── auth.py
│   │   │       ├── users.py
│   │   │       ├── workspaces.py
│   │   │       ├── projects.py
│   │   │       ├── conversations.py
│   │   │       ├── storyboards.py
│   │   │       ├── assets.py
│   │   │       ├── voice.py
│   │   │       ├── generations.py
│   │   │       ├── jobs.py
│   │   │       └── admin/
│   │   │           ├── providers.py
│   │   │           ├── models.py
│   │   │           ├── routes.py
│   │   │           ├── members.py
│   │   │           ├── roles.py
│   │   │           ├── usage.py
│   │   │           ├── email.py
│   │   │           └── audit.py
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── repositories/
│   │   ├── services/
│   │   │   ├── auth/
│   │   │   ├── email/
│   │   │   ├── ai/
│   │   │   ├── voice/
│   │   │   ├── storyboard/
│   │   │   ├── generation/
│   │   │   ├── assets/
│   │   │   ├── usage/
│   │   │   └── audit/
│   │   ├── providers/
│   │   │   ├── base.py
│   │   │   ├── registry.py
│   │   │   ├── llm/
│   │   │   ├── stt/
│   │   │   ├── tts/
│   │   │   ├── image/
│   │   │   └── video/
│   │   ├── workers/
│   │   │   ├── celery_app.py
│   │   │   ├── voice_tasks.py
│   │   │   └── generation_tasks.py
│   │   └── migrations/
│   ├── tests/
│   ├── requirements.txt
│   ├── Dockerfile
│   └── .env.example
├── docs/
│   ├── architecture/
│   └── implementation/
├── docker-compose.yml
└── README.md
~~~

## 3. 环境配置

~~~dotenv
APP_ENV=development
APP_NAME=director-api
APP_SECRET_KEY=replace-with-long-random-secret
APP_BASE_URL=http://localhost:8000
FRONTEND_ORIGIN=http://localhost:5173

DATABASE_URL=postgresql+psycopg://director:director_dev@postgres:5432/director
REDIS_URL=redis://redis:6379/0
CELERY_BROKER_URL=redis://redis:6379/1
CELERY_RESULT_BACKEND=redis://redis:6379/2

STORAGE_ENDPOINT=
STORAGE_BUCKET=director-assets
STORAGE_ACCESS_KEY=
STORAGE_SECRET_KEY=
STORAGE_REGION=auto

# 本地开发可用 Fernet key；生产环境改为 KMS / Secret Manager
CREDENTIAL_ENCRYPTION_KEY=

EMAIL_PROVIDER=smtp
SMTP_HOST=
SMTP_PORT=587
SMTP_USERNAME=
SMTP_PASSWORD=
EMAIL_FROM=no-reply@example.com

# 不在此文件中放第三方 AI Provider 的真实密钥
# AI Provider 凭据通过后台写入并加密保存
~~~

要求：

- .env 不提交 Git。
- .env.example 只放变量名和无效示例值。
- 生产密钥使用部署平台 Secret Manager。
- 不在日志、异常信息和前端构建变量中暴露密钥。

## 4. 数据库模型设计

### 4.1 用户与工作空间

**users**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | 主键 |
| email | CITEXT / VARCHAR | 唯一邮箱 |
| password_hash | VARCHAR | Argon2id 哈希，可为空（纯验证码账号） |
| display_name | VARCHAR | 显示名称 |
| status | ENUM | pending / active / suspended |
| email_verified_at | TIMESTAMP | 邮箱验证时间 |
| created_at | TIMESTAMP | 创建时间 |
| updated_at | TIMESTAMP | 更新时间 |

**workspaces**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | 主键 |
| name | VARCHAR | 工作空间名称 |
| owner_user_id | UUID | 创建者 |
| status | ENUM | active / suspended |
| created_at | TIMESTAMP | 创建时间 |

**workspace_memberships**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | 主键 |
| workspace_id | UUID | 工作空间 |
| user_id | UUID | 用户 |
| role_id | UUID | 角色 |
| status | ENUM | invited / active / suspended |
| created_at | TIMESTAMP | 创建时间 |

约束：workspace_id + user_id 唯一。所有项目、对话、素材和任务必须通过 workspace_id 或 project_id 归属工作空间。

### 4.2 角色和权限

建议建立：

- roles：角色定义，含 scope（platform / workspace）。
- permissions：权限点定义，例如 project.create、asset.upload、video.generate、admin.provider.manage。
- role_permissions：角色和权限点的多对多关系。
- invitations：邀请邮箱、角色、过期时间和使用状态。
- sessions：会话 ID、用户、设备、过期时间、撤销时间。
- auth_challenges：验证码哈希、用途、过期时间、尝试次数、使用时间。

不要仅依赖前端的角色名称判断权限。后端统一使用 permission code 做鉴权。

### 4.3 AI 服务配置

**provider_connections**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | 主键 |
| name | VARCHAR | 后台名称 |
| provider_type | VARCHAR | openai_compatible / vendor_x 等 |
| capabilities | JSONB | 支持的能力 |
| base_url | TEXT | API Endpoint |
| credential_ciphertext | TEXT | 加密后的密钥 |
| credential_key_version | VARCHAR | 加密密钥版本 |
| extra_config | JSONB | 非敏感参数 |
| enabled | BOOLEAN | 是否启用 |
| health_status | VARCHAR | unknown / healthy / degraded / failed |
| last_tested_at | TIMESTAMP | 最近测试时间 |
| created_by | UUID | 管理员 |
| created_at | TIMESTAMP | 创建时间 |
| updated_at | TIMESTAMP | 更新时间 |

**model_definitions**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | 主键 |
| provider_connection_id | UUID | 所属连接 |
| model_key | VARCHAR | 内部唯一标识 |
| provider_model_id | VARCHAR | 供应商真实模型 ID |
| capability | VARCHAR | llm.chat / speech.stt 等 |
| display_name | VARCHAR | 展示名称 |
| supported_params | JSONB | 支持参数 |
| pricing_config | JSONB | 价格配置 |
| enabled | BOOLEAN | 是否启用 |

**service_routes**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | 主键 |
| route_key | VARCHAR | director.chat / voice.stt 等 |
| capability | VARCHAR | 能力类型 |
| primary_model_id | UUID | 主模型 |
| fallback_model_ids | JSONB | 备用模型顺序 |
| workspace_id | UUID NULL | 空值代表平台默认 |
| enabled | BOOLEAN | 是否启用 |
| updated_by | UUID | 修改人 |

**role_model_permissions**

保存角色可调用的 capability / model 范围。若需要精确控制，可拆成 role_capability_permissions 和 role_model_permissions 两张表。

### 4.4 创作和用量

- projects：workspace_id、title、status、created_by。
- conversations：workspace_id、project_id、title。
- messages：conversation_id、role、content、metadata、created_at。
- storyboard_versions：project_id、version_no、snapshot_json、created_by、change_summary。
- shots：storyboard_version_id、shot_key、position、duration、prompt、script、camera_motion、asset_id。
- assets：workspace_id、project_id、storage_key、mime_type、size_bytes、duration_ms、rights_status、created_by。
- generation_jobs：workspace_id、project_id、storyboard_version_id、status、progress、provider_task_id、result_asset_id、error_code。
- usage_records：user_id、workspace_id、provider_id、model_id、capability、input_units、output_units、duration_ms、estimated_cost、actual_cost、status。
- audit_logs：actor_id、action、resource_type、resource_id、before_json、after_json、ip、created_at。

分镜版本应保存不可变快照。修改分镜时创建新版本，生成任务必须绑定明确的 storyboard_version_id，避免生成期间分镜被修改造成结果不一致。

## 5. API 设计

统一前缀：/api/v1

### 5.1 认证接口

| Method | Endpoint | 说明 |
|---|---|---|
| POST | /auth/email/send-code | 发送注册 / 登录验证码 |
| POST | /auth/register | 邮箱注册 |
| POST | /auth/login | 邮箱密码登录 |
| POST | /auth/login/code | 邮箱验证码登录 |
| POST | /auth/password/forgot | 发起密码重置 |
| POST | /auth/password/reset | 重置密码 |
| POST | /auth/logout | 退出当前会话 |
| POST | /auth/logout-all | 撤销所有会话 |
| GET | /auth/me | 当前用户和工作空间信息 |

发送验证码示例：

~~~json
{
  "email": "user@example.com",
  "purpose": "register"
}
~~~

注册示例：

~~~json
{
  "email": "user@example.com",
  "code": "123456",
  "password": "user-chosen-password",
  "display_name": "Jimmy"
}
~~~

登录成功建议通过 HttpOnly Cookie 建立服务端会话；前端不需要自行管理长期访问令牌。

### 5.2 管理后台 - Provider 接口

| Method | Endpoint | 说明 |
|---|---|---|
| GET | /admin/providers | Provider 列表 |
| POST | /admin/providers | 新增 Provider Connection |
| GET | /admin/providers/{id} | 获取非敏感配置 |
| PATCH | /admin/providers/{id} | 修改配置 |
| POST | /admin/providers/{id}/test | 测试连接 |
| POST | /admin/providers/{id}/rotate-secret | 轮换密钥 |
| POST | /admin/providers/{id}/disable | 停用连接 |
| GET | /admin/models | 模型列表 |
| POST | /admin/models | 新增模型 |
| PATCH | /admin/models/{id} | 修改模型 |
| GET | /admin/routes | 服务路由列表 |
| PUT | /admin/routes/{route_key} | 更新路由 |

创建 Provider 请求示例：

~~~json
{
  "name": "Primary STT",
  "provider_type": "openai_compatible",
  "capabilities": ["speech.stt"],
  "base_url": "https://provider.example.com/v1",
  "api_key": "secret-input-only-on-write",
  "extra_config": {
    "timeout_seconds": 90
  }
}
~~~

成功响应不能回传 api_key：

~~~json
{
  "id": "provider-uuid",
  "name": "Primary STT",
  "provider_type": "openai_compatible",
  "capabilities": ["speech.stt"],
  "base_url": "https://provider.example.com/v1",
  "credential_masked": "************abcd",
  "enabled": true,
  "health_status": "unknown"
}
~~~

### 5.3 管理后台 - 用户和权限接口

| Method | Endpoint | 说明 |
|---|---|---|
| GET | /admin/users | 用户列表与筛选 |
| GET | /admin/users/{id} | 用户详情 |
| PATCH | /admin/users/{id}/status | 禁用 / 解封 |
| POST | /admin/users/{id}/revoke-sessions | 撤销会话 |
| GET | /admin/roles | 角色列表 |
| POST | /admin/roles | 创建自定义角色 |
| PUT | /admin/roles/{id}/permissions | 更新权限 |
| GET | /admin/permissions | 权限字典 |
| GET | /admin/workspaces | 工作空间列表 |
| PATCH | /admin/workspaces/{id}/members/{user_id} | 调整成员角色 |

### 5.4 语音接口

| Method | Endpoint | 说明 |
|---|---|---|
| POST | /voice/transcriptions | 上传音频并创建 STT 任务 |
| GET | /voice/transcriptions/{id} | 获取识别结果 |
| POST | /voice/speech | 创建 TTS 任务 |
| GET | /voice/speech/{id} | 查询 TTS 状态 |
| GET | /voice/speech/{id}/audio | 获取音频播放地址或流 |

STT 推荐采用 multipart/form-data。文件大于设定阈值时，先申请对象存储上传地址，再提交 asset_id 给后端识别。

STT 响应示例：

~~~json
{
  "id": "transcription-uuid",
  "status": "completed",
  "text": "帮我把第二镜延长到五秒。",
  "language": "zh",
  "duration_ms": 3200
}
~~~

TTS 请求示例：

~~~json
{
  "text": "我已经调整了第二镜的时长和运镜。",
  "voice": "default",
  "format": "mp3"
}
~~~

TTS 响应示例：

~~~json
{
  "id": "speech-uuid",
  "status": "completed",
  "audio_url": "https://signed-storage-url.example/audio.mp3",
  "duration_ms": 4100
}
~~~

### 5.5 对话、分镜和生成接口

| Method | Endpoint | 说明 |
|---|---|---|
| POST | /projects | 创建项目 |
| GET | /projects | 当前用户可访问项目 |
| GET | /projects/{id} | 项目详情 |
| POST | /projects/{id}/conversations | 创建对话 |
| POST | /conversations/{id}/turns | 发送用户消息 |
| GET | /conversations/{id}/messages | 获取消息 |
| GET | /projects/{id}/storyboards | 分镜版本列表 |
| GET | /storyboards/{version_id} | 分镜快照 |
| POST | /storyboards/{version_id}/revisions | 创建新分镜版本 |
| POST | /generations | 创建视频生成任务 |
| GET | /jobs/{job_id} | 查询任务 |
| GET | /jobs/{job_id}/events | SSE 订阅任务事件 |
| POST | /jobs/{job_id}/cancel | 取消任务 |
| POST | /jobs/{job_id}/retry | 重试失败任务 |

## 6. Provider Adapter 实现

### 6.1 统一接口

业务层不直接调用供应商 SDK。所有供应商通过 Adapter 统一封装：

~~~python
from typing import Protocol, Any

class LLMProvider(Protocol):
    async def chat(self, messages: list[dict], **kwargs) -> dict:
        ...

class STTProvider(Protocol):
    async def transcribe(self, audio: bytes, filename: str, **kwargs) -> dict:
        ...

class TTSProvider(Protocol):
    async def synthesize(self, text: str, voice: str, **kwargs) -> bytes:
        ...

class VideoProvider(Protocol):
    async def submit(self, prompt: str, config: dict) -> dict:
        ...

    async def get_status(self, provider_task_id: str) -> dict:
        ...

    async def cancel(self, provider_task_id: str) -> None:
        ...
~~~

每种 Provider Adapter 负责：

1. 将统一参数转换成供应商参数。
2. 注入服务端解密后的凭据。
3. 发起请求并处理超时。
4. 将供应商响应映射成统一结构。
5. 对供应商错误分类。
6. 不在异常或日志中输出密钥。

### 6.2 Provider Registry

服务调用统一经过以下流程：

~~~mermaid
flowchart TD
  A["业务请求：voice.stt"] --> B["权限校验"]
  B --> C["解析 Workspace 路由"]
  C --> D["读取已启用 Model"]
  D --> E["解密服务端凭据"]
  E --> F["Provider Registry"]
  F --> G["STT Adapter"]
  G --> H["供应商 API"]
  H --> I["统一响应与用量记录"]
~~~

建议由 AIServiceRouter 负责解析路由，由 ProviderRegistry 根据 provider_type 返回对应 Adapter。

### 6.3 配置变更生效

- Provider、模型和路由更新后写入数据库。
- 运行时使用短 TTL 缓存；更新时主动失效。
- 正在运行的任务保存当时使用的 provider_id、model_id 和配置版本。
- 任务开始后，不因后台路由变更而中途切换模型。
- 密钥轮换后，新任务使用新密钥；已提交的供应商任务继续使用其 task_id 查询。

## 7. 语音识别 STT 实现

### 7.1 前端录音

使用 MediaRecorder 采集音频：

~~~javascript
const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
const recorder = new MediaRecorder(stream);
const chunks = [];

recorder.ondataavailable = event => {
  if (event.data.size > 0) chunks.push(event.data);
};

recorder.onstop = async () => {
  const audioBlob = new Blob(chunks, { type: recorder.mimeType });
  const form = new FormData();
  form.append("file", audioBlob, "recording.webm");

  const response = await fetch("/api/v1/voice/transcriptions", {
    method: "POST",
    body: form,
    credentials: "include"
  });

  const result = await response.json();
  // 将 result.text 放入聊天输入框，等待用户确认后发送
};
~~~

注意：

- 浏览器录音必须在 HTTPS 或 localhost 环境下运行。
- 根据浏览器支持情况选择 MIME type。
- 录音结束后停止 MediaStream tracks。
- 前端不把音频直接发送到第三方 STT 服务。
- 上传前检查时长和大小；后端再次校验，不能只依赖前端。

### 7.2 后端处理

短音频可由 API 服务直接调用 STT；为统一重试、审计和时长控制，建议 V1 仍创建 voice job，由 Worker 执行。

处理步骤：

1. 校验当前用户和 workspace 权限。
2. 校验音频格式、文件大小、时长。
3. 创建 asset 和 transcription job。
4. 按 voice.stt 路由选择模型。
5. Worker 调用 STT Adapter。
6. 保存 text、language、duration_ms 和 provider usage。
7. 更新任务状态并通知前端。

## 8. TTS 实现

TTS 由后端接收文本，检查权限与额度，再按 voice.tts 路由调用服务商。

建议支持：

- voice：音色 ID。
- format：mp3 / wav / ogg，按 Provider 能力配置。
- speed：语速，限制在模型支持范围。
- language：语言提示。
- response_mode：file / stream。

V1 先实现 file 模式：生成音频后写入私有对象存储，返回短期签名 URL。后续需要低延迟播放时再实现 stream 模式。

## 9. Director Agent 与结构化分镜

LLM 的输出不能直接作为前端 HTML，也不能让模型直接写数据库。

建议 Agent 输出结构化操作计划：

~~~json
{
  "intent": "revise_storyboard",
  "message": "我已调整第二镜。",
  "operations": [
    {
      "op": "update_shot",
      "shot_id": "s2",
      "changes": {
        "duration": 5,
        "camera_motion": "slow_push",
        "script": "让咖啡的香气，在这一刻慢慢展开。"
      }
    }
  ],
  "requires_confirmation": false
}
~~~

后端执行流程：

1. 校验 JSON Schema。
2. 校验 shot_id 是否属于当前项目。
3. 校验字段是否在允许修改范围。
4. 校验时长、画幅、预算等业务约束。
5. 创建新 storyboard version。
6. 保存 assistant message 和 operations。
7. 返回新版本 ID 和变更摘要。

对会产生费用或不可逆影响的操作（例如启动视频生成、删除资产、覆盖重要文件），必须由用户明确确认。

## 10. 视频任务与 Worker

### 10.1 任务状态

~~~text
queued
  -> validating
  -> generating_shots
  -> composing
  -> quality_check
  -> awaiting_review
  -> approved

异常状态：
failed / canceled
~~~

每个镜头单独保存状态：

- queued
- submitted
- processing
- completed
- failed
- canceled

### 10.2 Worker 责任

- 读取 generation_job 和不可变分镜快照。
- 按镜头调用 Video Adapter。
- 记录供应商 task_id。
- 轮询或接收回调。
- 下载结果到对象存储。
- 调用 FFmpeg 合成。
- 运行黑帧、时长、分辨率、音轨等基础 QC。
- 更新数据库任务状态。
- 写入 usage_records。
- 发布 SSE 可消费的事件。

### 10.3 幂等与重试

创建任务时生成 idempotency_key。相同用户在有效窗口内使用相同 key 重复提交，不应创建重复任务。

供应商请求超时不能直接认定任务失败：先查询供应商任务状态，确认未提交成功后再重试，避免重复扣费。

## 11. SSE 事件协议

Endpoint：GET /api/v1/jobs/{job_id}/events

建议事件：

~~~text
event: job.status
data: {"job_id":"...","status":"generating_shots","progress":20}

event: shot.progress
data: {"job_id":"...","shot_id":"s2","status":"processing","progress":50}

event: job.completed
data: {"job_id":"...","status":"awaiting_review","result_asset_id":"..."}

event: job.failed
data: {"job_id":"...","status":"failed","error_code":"PROVIDER_TIMEOUT"}
~~~

要求：

- 每条事件带 job_id、event_id 和 created_at。
- 客户端重连后通过 Last-Event-ID 或查询任务接口恢复。
- SSE 只传状态和必要展示信息，不传密钥和敏感供应商响应。
- 浏览器 EventSource 默认不方便附加自定义 Authorization Header；本项目优先采用同站 HttpOnly Cookie。跨域部署时需要明确 CORS、凭据和 CSRF 策略。

## 12. 邮箱认证与邮件服务

### 12.1 邮件模板

至少实现：

- 注册邮箱验证。
- 登录验证码。
- 密码重置。
- 工作空间邀请。
- 安全通知（新设备登录、管理员权限变更）。

### 12.2 验证码安全

- 使用密码学安全随机数生成验证码。
- 数据库存储验证码哈希，不存明文。
- 默认 5 分钟过期，一次性使用。
- 同一邮箱发送冷却时间建议 60 秒。
- 每邮箱、IP、设备设置小时和日发送上限。
- 连续错误达到阈值后暂时锁定挑战。
- 对外统一响应，避免通过接口枚举注册用户。

### 12.3 会话

推荐服务端 Session + Cookie：

- Cookie：HttpOnly、Secure、SameSite=Lax。
- 数据库保存 session_id 哈希、user_id、expires_at、revoked_at、device_info。
- 退出登录时撤销当前 Session。
- 修改密码、账号被禁用或管理员执行安全操作时可撤销全部 Session。
- 管理员账号应增加 MFA。

## 13. 管理后台实现清单

### 13.1 AI 服务管理

Provider Connection 表单：

- 名称。
- 服务商类型。
- 能力类型（LLM / STT / TTS / Video / Image）。
- Base URL。
- API Key（仅写入）。
- Timeout。
- 额外参数。
- 启用 / 停用。

操作：

- 新增连接。
- 编辑连接。
- 测试连接。
- 更新密钥。
- 停用连接。
- 查看健康状态和最近错误。

### 13.2 模型管理

模型字段：

- 展示名称。
- 内部 Model Key。
- 供应商 Model ID。
- Capability。
- 支持参数。
- 价格配置。
- 是否启用。

### 13.3 路由管理

后台可设置：

- 每种 capability 的默认模型。
- 备用模型和优先级。
- 是否允许自动降级。
- 超时和重试策略。
- 工作空间是否允许覆盖平台默认路由。

### 13.4 用户与权限

后台可执行：

- 搜索用户、查看状态和注册时间。
- 禁用、解封账号。
- 撤销用户会话。
- 邀请工作空间成员。
- 分配角色。
- 配置角色可用功能和模型能力。
- 设置用量额度。

所有高风险操作必须写入 audit_logs。

## 14. 前端改造方式

新增统一 API 层，避免每个功能文件直接写 fetch。

建议目录：

~~~text
src/services/
├── api-client.js
├── auth-api.js
├── project-api.js
├── conversation-api.js
├── storyboard-api.js
├── asset-api.js
├── voice-api.js
├── generation-api.js
└── admin-api.js
~~~

API Client 负责：

- base URL。
- credentials: include。
- 统一错误处理。
- 401 登录过期处理。
- request_id 传递。
- 上传进度。
- SSE 订阅封装。

现有模块改造映射：

| 当前文件 | 改造 |
|---|---|
| src/app/state.js | 从服务端加载当前用户、工作空间、项目 |
| src/features/chat/chat.js | 调用 conversation-api，不再本地模拟 Agent 结果 |
| src/features/storyboard/director.js | Demo 保留为离线 fallback；线上调用后端 Agent |
| src/features/storyboard/model.js | 由后端版本接口提供权威数据 |
| src/features/voice/voice.js | MediaRecorder + voice-api + TTS 播放 |
| src/features/production/production.js | 调用 generation-api，订阅 job SSE |
| src/features/panels/local-media.js | 保留本地预览能力，增加云端上传和资产索引 |

注意：前端可做乐观更新，但保存成功与否、版本号、任务状态和权限必须以服务端响应为准。

## 15. 本地开发与 Docker Compose

建议本地服务：

~~~yaml
services:
  postgres:
    image: postgres:16
    environment:
      POSTGRES_DB: director
      POSTGRES_USER: director
      POSTGRES_PASSWORD: director_dev
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data

  redis:
    image: redis:7
    ports:
      - "6379:6379"

  api:
    build: ./backend
    command: uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
    env_file:
      - ./backend/.env
    ports:
      - "8000:8000"
    depends_on:
      - postgres
      - redis

  worker:
    build: ./backend
    command: celery -A app.workers.celery_app worker --loglevel=INFO
    env_file:
      - ./backend/.env
    depends_on:
      - postgres
      - redis

volumes:
  pgdata:
~~~

此 Compose 仅用于本地开发起步。生产环境应使用强密码、私有网络、TLS、持久化备份、健康检查和独立 Secret Manager；不要将开发密码用于生产。

## 16. 测试策略与验收标准

### 16.1 认证

- 未验证邮箱不能进入受限创作功能。
- 验证码过期、重复使用、错误次数超限均被拒绝。
- 密码只以 Argon2id 哈希存储。
- 被禁用用户不能创建新会话。
- 退出后旧 Session 不能继续访问。

### 16.2 权限

- 普通用户不能访问 /admin。
- Workspace A 用户不能读取 Workspace B 项目。
- 无 video.generate 权限的用户不能创建视频任务。
- 无 speech.tts 权限的用户不能调用 TTS。
- 前端伪造 workspace_id 或 project_id 不能越权。
- 管理员配置变更必须产生审计记录。

### 16.3 Provider

- 新增 Provider 后 API Key 不会在响应中明文出现。
- 测试连接成功和失败都返回统一状态。
- 停用 Provider 后不能创建新调用。
- 路由更新后新任务使用新配置。
- 供应商错误不会泄漏密钥和完整请求头。

### 16.4 语音

- 支持格式、超大文件、超长音频均有明确校验。
- STT 失败可重试，不重复记账。
- TTS 音频可播放，签名 URL 过期后不可访问。
- 用户没有对应权限时，后端拒绝调用。

### 16.5 生成任务

- 相同幂等键不会创建重复任务。
- Worker 重启后任务可恢复或进入可解释的失败状态。
- SSE 断开后可通过 GET /jobs/{id} 恢复状态。
- 失败任务可重试，取消任务不会继续提交后续镜头。
- 生成任务绑定固定分镜版本。

## 17. 分阶段开发计划

### Sprint 1：后端骨架和认证

- 创建 backend。
- FastAPI、SQLAlchemy、Alembic。
- PostgreSQL、Redis、Docker Compose。
- users、workspaces、memberships、sessions。
- 邮件验证码、注册、登录、登出。
- 前端登录页和 API Client。

验收：注册、登录、刷新页面、退出和工作空间隔离可用。

### Sprint 2：管理后台与 AI 服务配置

- 管理员角色和权限。
- Provider Connection CRUD。
- 密钥加密、掩码展示、连接测试。
- Model Definition。
- Service Route。
- 邮件服务配置。
- Audit Log。

验收：管理员能在后台配置 LLM、STT、TTS、Video 服务；前端拿不到任何第三方密钥。

### Sprint 3：LLM 与分镜

- Provider Registry。
- LLM Adapter。
- Director Agent。
- 结构化操作 Schema。
- 对话持久化。
- 分镜版本化。
- SSE 流式回复。

验收：用户能通过自然语言创建和修改分镜，刷新后数据不丢失。

### Sprint 4：STT / TTS

- MediaRecorder。
- 音频上传。
- STT Adapter 和 Worker。
- TTS Adapter。
- 对象存储和签名 URL。
- 用量记录和权限限制。

验收：用户语音输入转成文字并进入聊天；AI 回复可以播放语音。

### Sprint 5：视频生产

- Video Adapter。
- generation_jobs。
- Celery Worker。
- 逐镜生成。
- FFmpeg 合成。
- QC。
- SSE 进度和失败重试。

验收：用户能从分镜发起真实视频生成，查看逐镜状态、预览成片和审核。

### Sprint 6：产品化

- 历史资产管理。
- 工作空间成员管理。
- 用量和成本看板。
- 管理审计。
- 任务取消、恢复和重试完善。
- 管理员 MFA。
- 生产部署和监控。

## 18. 开发约束

1. 前端不得保存第三方 AI API Key。
2. 所有 AI 服务调用必须通过 Provider Adapter。
3. 所有模型调用必须经过权限、额度和路由校验。
4. 所有长任务必须异步执行。
5. 所有生成任务绑定不可变分镜版本。
6. 所有高风险管理动作必须写审计日志。
7. 所有业务查询必须校验 workspace / project 访问范围。
8. 所有密钥和验证码必须脱敏，不进入普通日志。
9. Provider API 错误需映射为统一错误码。
10. 任何前端状态都不能作为权限、费用和任务完成的可信依据。

## 19. V1 首批开发任务拆分

| 优先级 | 任务 | 交付物 |
|---|---|---|
| P0 | FastAPI 项目骨架 | 可启动 API |
| P0 | PostgreSQL + Alembic | 首批数据表 |
| P0 | 邮箱验证与登录 | Auth API |
| P0 | Workspace RBAC | 服务端鉴权 |
| P0 | Provider Connection | 后台可配置 API |
| P0 | Secret Encryption | 密钥安全存储 |
| P0 | Model + Route | 模型路由能力 |
| P1 | LLM Adapter | 真实聊天 |
| P1 | STT Adapter | 语音转文字 |
| P1 | TTS Adapter | 文字转语音 |
| P1 | Usage + Audit | 调用和操作记录 |
| P2 | Video Adapter + Worker | 真实视频生成 |
| P2 | SSE | 生成进度同步 |
| P2 | Asset Storage | 云端素材管理 |

---
