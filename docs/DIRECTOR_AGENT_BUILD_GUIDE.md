# DIRECTOR Agent 构建实施指南

> 文档版本：V1.0  
> 更新日期：2026-12-02  
> 仓库：JimmyZhang06/Director-shop  
> 文档定位：面向开发者与 Coding Agent 的落地实施手册  
> 配套文档：[DIRECTOR Agent 设计说明](./DIRECTOR_AGENT_DESIGN.md)

---

## 实施状态

里程碑 0–7 的代码入口分别位于 Agent 编排、商家与素材目录、分镜规划、参考片分析、关键帧 Worker、视频 Worker、语音服务和模型运行统计模块。启动与验证命令见仓库 README。以下「当前仓库基线」描述实施前的版本，便于对照迁移中的兼容性要求。真实供应商输出和账单仍需在配置凭据后验收。

## 1. 目标：最终要构建什么

本指南说明如何在当前 DIRECTOR 仓库基础上，把现有的云端分镜对话能力逐步建设为真正可用的 AI 导演工作流。

目标不是增加一个能聊天的机器人，而是形成完整的创作闭环：

1. 用户通过文字或语音描述创作需求。
2. Agent 理解小店、商品、创意目标、平台和风格约束。
3. Agent 结合商品资料、历史作品和用户上传素材，生成创意方案与分镜。
4. 每个镜头同时产出可审核的图片提示词和视频提示词。
5. 先生成关键帧图片，用户审核后再进入视频生成。
6. Agent 能根据用户反馈修改分镜、提示词和素材。
7. 所有生成任务、模型调用、修改记录和资产均可追踪。
8. 用户始终拥有对内容修改和付费生成的最终控制权。

**最终工作流：**

~~~mermaid
flowchart TD
    A["用户输入：文字 / 语音 / 商品 / 参考作品"] --> B["Director Agent 理解创作目标"]
    B --> C["Context Builder：小店 / 商品 / 历史作品 / 素材"]
    C --> D["Planner：生成创意方案与分镜计划"]
    D --> E["生成每镜 Image Prompt + Video Prompt"]
    E --> F["关键帧图片生成"]
    F --> G["图片预审与用户确认"]
    G --> H["视频生成任务"]
    H --> I["视频预览与审核"]
    I --> J["修改、重生成或导出"]
    J --> K["保存作品、素材与创作记录"]
    K --> C
~~~

历史作品不是简单地作为聊天记录拼进 Prompt，而应逐步沉淀为可检索的创作资产，使 Agent 能学习用户已经确认的品牌表达、视觉风格和镜头偏好。

---

## 2. 当前仓库基线：先理解已有代码

开发必须以仓库当前实现为基础，不要重新搭建一套与现有项目并行的系统。

### 2.1 已有能力

| 模块 | 当前代码 | 当前状态 |
| --- | --- | --- |
| 云端项目 | backend/app/projects.py | 已支持项目创建、读取、分镜保存 |
| 云端导演对话 | backend/app/projects.py | 已支持自然语言输入与模型调用 |
| LLM Provider | backend/app/providers.py | Mock、OpenAI 兼容 Chat Completions |
| Agent 输出结构 | backend/app/storyboards.py | AgentReply、Operation、Changes |
| 模型配置 | backend/app/admin.py | Provider、Model、Route、Policy 配置 |
| 分镜版本 | StoryboardVersion | PostgreSQL JSON 持久化 |
| 对话记录 | ConversationTurn | 保存 prompt、reply、mock、operations |
| 视频生成 | backend/app/videos.py | 独立的单镜头任务提交与查询 |
| 视频 Worker | backend/app/video_worker.py | 异步提交与轮询 |
| 视频 Provider | backend/app/video_provider.py | 固定 fal Kling v3 Standard 文本生成视频 |
| 本地素材 | src/features/panels/local-media.js | IndexedDB 保存，不上传云端 |
| 本地语音面板 | src/features/voice/voice.js | 交互模拟，不是服务端实时语音 |
| 创意预设 | src/data/presets.js | 前端示例小店、Brief 和分镜 |

### 2.2 必须正视的现有缺口

| 能力 | 现状 | 构建时需要做什么 |
| --- | --- | --- |
| 商家档案 | 主要在前端状态中 | 建立工作空间级云端档案 |
| 商品目录 | 没有后端商品数据表 | 建立商品、规格、卖点和商品图片管理 |
| 历史作品库 | 没有云端作品检索 | 将项目、生成结果和用户上传作品沉淀为资产 |
| 云端素材 | 当前上传素材保存在浏览器 IndexedDB | 增加对象存储和资产元数据 API |
| 参考片分析 | 当前只在浏览器抽取 4 张预览帧 | 上传视频并调用视觉模型分析 |
| 生图 | 尚无真实执行链路 | 增加 image.generate Provider、任务表和 Worker |
| 视频生成 | 已有独立任务链路 | 保留现有 API，补充结构化提示词与关键帧能力 |
| STT / TTS | 管理后台有能力枚举，但没有服务端执行适配器 | 分别实现 speech.stt、speech.tts Adapter |
| Agent 工具规划 | 当前只允许 update_shot | 增加 Planner、工具注册和受控执行器 |
| Agent 运行轨迹 | 仅保存对话和分镜操作 | 增加 Agent Run、Tool Call 和错误记录 |

特别注意：

- admin.py 中已经存在 llm.chat、speech.stt、speech.tts、image.generate、video.generate 能力枚举，但这不代表五类能力都已经有 Provider 执行器。
- 当前 Provider 类型只有 mock、openai_compatible、fal_video。OpenAI 兼容聊天适配器只实现聊天请求，不能直接当作生图、语音适配器使用。
- 当前视频 Provider 使用固定的 Kling v3 Standard text-to-video 模型，提交时将时长固定为 5 秒、比例固定为 9:16，且没有传入关键帧图片。
- 当前云端 Shot 的 image / altImage 是预设素材 key，不是云端资产 ID。
- 当前云端 Chat 只把最新分镜和最近 8 轮对话传给模型；前端 Brief、店铺档案和 IndexedDB 素材没有进入云端上下文。

这些是本次构建需要逐步补齐的部分，不应通过 Prompt 假装已经具备。

---

## 3. 总体技术架构

建议沿用当前技术栈：

- 前端：Vite + JavaScript ES Modules。
- API：FastAPI。
- 数据库：PostgreSQL。
- 缓存与任务协调：Redis。
- 异步任务：沿用现有独立 Worker 模式。
- 模型配置：沿用 Provider / Model / Route / Policy 管理。
- 文件存储：新增 S3 兼容对象存储；开发环境可用 MinIO，生产环境使用云对象存储。
- 向量检索：第一阶段不强制引入；先用 PostgreSQL 结构化过滤和关键词检索，数据规模与检索需求明确后再增加 pgvector。

### 3.1 目标模块图

~~~mermaid
flowchart TB
    WEB["Vite 创作工作台"] --> API["FastAPI"]
    WEB --> UPLOAD["素材上传"]
    UPLOAD --> STORAGE["对象存储"]
    API --> AUTH["身份 / Workspace 权限"]
    AUTH --> ORCH["Director Orchestrator"]
    ORCH --> CTX["Context Builder"]
    CTX --> DB[("PostgreSQL")]
    CTX --> STORAGE
    ORCH --> PLAN["Planner / Prompt Builder"]
    PLAN --> LLM["llm.chat"]
    ORCH --> TOOLS["Tool Registry + Policy Guard"]
    TOOLS --> DB
    TOOLS --> IMAGE["image.generate Adapter"]
    TOOLS --> VIDEO["video.generate Adapter"]
    TOOLS --> SPEECH["speech.stt / speech.tts"]
    IMAGE --> IMAGE_WORKER["Image Worker"]
    VIDEO --> VIDEO_WORKER["现有 Video Worker"]
    IMAGE_WORKER --> STORAGE
    VIDEO_WORKER --> STORAGE
    ORCH --> TRACE[("Agent Runs / Tool Calls")]
    TRACE --> DB
~~~

### 3.2 推荐后端目录

在现有 backend/app 下新增模块，不要把 Agent 所有逻辑继续堆进 projects.py 或 providers.py。

~~~text
backend/app/
├── agent/
│   ├── __init__.py
│   ├── orchestrator.py       # Agent 主流程编排
│   ├── planner.py            # 意图理解与结构化计划
│   ├── context.py             # 项目、商品、品牌、素材上下文
│   ├── prompts.py             # Prompt 模板与版本选择
│   ├── schemas.py             # AgentPlan、ToolCall 等 Schema
│   ├── policy.py              # 权限、确认和风险等级
│   ├── trace.py               # 运行轨迹与调用记录
│   └── tools/
│       ├── registry.py
│       ├── storyboard.py
│       ├── catalog.py
│       ├── assets.py
│       ├── image.py
│       └── video.py
├── image_provider.py          # 生图 Provider Adapter
├── image_worker.py            # 生图任务 Worker
├── speech_provider.py         # STT / TTS Provider Adapter
├── products.py                # 商品目录 API
├── shop_profiles.py           # 商家档案 API
├── assets.py                  # 云端素材 API
├── projects.py                # 保留项目 API，委托 Agent Service
├── videos.py                  # 保留现有视频任务 API
└── models.py                  # SQLAlchemy 数据模型
~~~

目录是建议结构。可以根据现有代码风格微调，但应保持 API Router、Agent 编排、Provider 适配、工具执行和数据模型的职责分离。

---

## 4. 第一步：建立真实的商家与商品上下文

这是 Agent 生成内容是否可信的基础。没有商品事实和品牌约束，模型只能凭空创作。

### 4.1 商家档案 ShopProfile

建议按 workspace 隔离，一个工作空间可以有一个默认店铺档案，后续再支持多门店。

建议字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | UUID | 主键 |
| workspace_id | UUID | 所属工作空间 |
| shop_name | string | 店铺名称 |
| category | string | 咖啡、花店、服饰、美妆等 |
| introduction | text | 店铺介绍 |
| brand_voice | JSON | 品牌语气，如温柔、克制、活泼 |
| visual_style | JSON | 色彩、构图、光影、镜头偏好 |
| target_audience | JSON | 目标用户 |
| prohibited_claims | JSON | 禁止出现的宣传表述 |
| platform_preferences | JSON | 常用发布平台及比例 |
| updated_at | datetime | 更新时间 |

品牌档案要区分「事实」与「偏好」：

- 事实：店铺名称、地址、营业信息、商品资料。
- 偏好：文案语气、画面风格、镜头节奏。
- 禁止项：不可虚构的商品功效、不可使用的词汇、品牌视觉禁区。

Agent 可以根据偏好创作，但不能修改或杜撰事实。

### 4.2 商品目录 Product

建议字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | UUID | 商品 ID |
| workspace_id | UUID | 工作空间隔离 |
| name | string | 商品名称 |
| category | string | 商品分类 |
| description | text | 商品描述 |
| selling_points | JSON | 已确认卖点 |
| specifications | JSON | 规格、材质、尺寸、口味等 |
| price | decimal / nullable | 价格，允许为空 |
| promotion | JSON / nullable | 经确认的活动信息 |
| prohibited_claims | JSON | 商品级宣传限制 |
| status | enum | draft / active / archived |
| updated_at | datetime | 更新时间 |

商品图片不要直接以 Base64 放入商品表，应通过 Asset 表关联。

### 4.3 素材资产 Asset

建议将图片、视频、Logo、关键帧和最终成片统一抽象为资产。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | UUID | 资产 ID |
| workspace_id | UUID | 所属工作空间 |
| project_id | UUID / nullable | 关联项目 |
| kind | enum | product_image / shop_image / reference_video / logo / keyframe / generated_image / generated_video |
| storage_key | string | 对象存储 Key |
| mime_type | string | 文件 MIME |
| file_size | integer | 文件大小 |
| width / height | integer | 图片或视频画面尺寸 |
| duration | float / nullable | 视频时长 |
| metadata | JSON | 标签、来源、拍摄说明等 |
| created_by | UUID | 上传者 |
| created_at | datetime | 创建时间 |

另建关联表：

- product_assets：商品与商品图片关联。
- project_assets：项目与参考素材、生成结果关联。
- creative_analysis：参考作品的视觉分析结果，可保存镜头摘要、色彩、节奏、构图和标签。

### 4.4 历史作品如何成为可用记忆

历史作品不应只保留一个视频 URL。每个作品至少应有：

- 原始视频或最终视频 Asset。
- 作品所属项目和商品。
- 用户确认过的分镜。
- 每个镜头的 Image Prompt 和 Video Prompt。
- 用户是否采纳 AI 方案。
- 用户修改了哪些内容。
- 如有真实数据，再保存播放、完播、点击等表现指标及其来源。

第一阶段可以按商品、行业、风格标签和时间过滤作品；不需要一开始就建设复杂向量数据库。

第二阶段再把作品摘要、镜头描述和品牌偏好做 Embedding，使用向量召回 + 结构化过滤 + 重排。所有检索结果必须带 asset_id / project_id，便于来源追踪。

---

## 5. 第二步：构建 Context Builder

Context Builder 的职责是为当前任务挑选必要信息，而不是把整个工作空间的数据全部塞进 Prompt。

### 5.1 上下文结构

建议统一构建以下对象：

~~~json
{
  "workspace": {
    "id": "workspace-id"
  },
  "shop_profile": {
    "shop_name": "拾光咖啡",
    "brand_voice": ["自然", "松弛", "真诚"],
    "visual_style": ["清晨暖光", "生活化", "低饱和"]
  },
  "project": {
    "id": "project-id",
    "title": "春季新品短片",
    "brief": {
      "goal": "新品种草",
      "platform": "小红书",
      "tone": "自然生活感",
      "avoid": ["夸大宣传", "强促销口吻"]
    }
  },
  "products": [
    {
      "id": "product-id",
      "name": "春日手冲咖啡",
      "selling_points": ["埃塞俄比亚产区", "花果香调"],
      "asset_ids": ["asset-id"]
    }
  ],
  "reference_assets": [
    {
      "id": "asset-id",
      "kind": "reference_video",
      "analysis_summary": "以近景产品细节和自然光为主"
    }
  ],
  "recent_conversation": []
}
~~~

以上是结构示例，不是当前 API 已返回的数据。

### 5.2 Context Builder 的执行顺序

1. 从认证信息获取 user_id 和 workspace_id，禁止信任模型传入的 workspace_id。
2. 校验用户是否为当前项目成员。
3. 读取项目标题、当前分镜、Brief 和 revision。
4. 读取工作空间的 ShopProfile。
5. 根据本轮用户请求中的 product_id 检索商品事实。
6. 根据任务类型检索相关图片、参考视频和历史作品。
7. 读取最近对话或已压缩的对话摘要。
8. 过滤无权访问、已归档、已删除或与当前任务无关的资料。
9. 输出带来源 ID 的标准 Context 对象。

### 5.3 上下文优先级

1. 系统安全规则和服务端权限。
2. 用户本轮明确指令。
3. 当前项目 Brief 与分镜约束。
4. 商品真实资料和品牌禁用项。
5. 用户明确确认的长期创作偏好。
6. 历史作品和参考素材。
7. 模型自身的通用知识。

当用户要求与商品事实冲突时，Agent 应指出冲突并询问，不得为了满足文案要求编造商品信息。

---

## 6. 第三步：把当前单轮修改器升级为 Planner

### 6.1 不要直接把模型输出变成工具执行

当前 AgentReply 只允许 update_shot。建议新增 AgentPlan，不要一次性破坏现有 AgentReply 和 /chat 接口。

AgentPlan 负责描述「打算做什么」，Tool Executor 负责「是否允许执行以及如何执行」。

建议结构：

~~~json
{
  "message": "我建议用四个镜头呈现这款新品，先突出外观，再表现使用场景。",
  "intent": "create_storyboard",
  "needs_clarification": false,
  "questions": [],
  "operations": [
    {
      "type": "create_storyboard",
      "shots": []
    }
  ],
  "required_assets": [],
  "requires_confirmation": true,
  "risk_level": "resource_creation"
}
~~~

### 6.2 第一批意图类型

| intent | 典型用户表达 | 处理方式 |
| --- | --- | --- |
| ask_question | 「这条视频适合发小红书吗？」 | 读取上下文并回答 |
| create_storyboard | 「给这款新品做一条 15 秒视频」 | 生成完整分镜计划 |
| edit_shot | 「第二镜改成微距」 | 修改指定镜头 |
| revise_storyboard | 「整体节奏快一点，商品早点出现」 | 多镜头修改计划 |
| search_product | 「把店里最近上新的商品找出来」 | 查询商品目录 |
| search_reference | 「找几条以前类似风格的作品」 | 检索历史作品 |
| analyze_reference | 「分析我上传的参考视频」 | 调用视觉分析服务 |
| generate_image | 「先给第二镜出一张图」 | 生成关键帧任务 |
| generate_video | 「把审核通过的分镜生成视频」 | 经确认后提交视频任务 |

第一阶段不必全部开放。优先实现 ask_question、create_storyboard、edit_shot、revise_storyboard 和 search_product。

### 6.3 规划与执行分离

推荐流程：

1. Planner 只输出 AgentPlan。
2. Pydantic 校验 Plan 的结构。
3. Policy Guard 检查当前用户、项目角色、操作范围和额度。
4. 服务端计算每项操作的影响范围。
5. 如果涉及生图、视频等资源消耗，返回待确认状态。
6. 用户确认后，Tool Executor 才真正执行。
7. 执行结果回写 Agent Run 和项目资产。
8. 向前端返回真实执行结果。

模型不得直接访问数据库、Redis、对象存储或任意 HTTP 地址。

---

## 7. 第四步：设计导演 Prompt 与镜头提示词

这是 DIRECTOR 最核心的产品能力之一。必须把「创意理解」「静态画面设计」和「动态视频设计」拆开。

### 7.1 Prompt 分层

建议将 Prompt 拆成可独立版本化的模块：

| Prompt 模块 | 作用 |
| --- | --- |
| Director Role | 定义 AI 导演身份与工作目标 |
| Business Context | 注入小店档案、商品事实和品牌限制 |
| Creative Brief | 注入视频目标、受众、平台、时长和调性 |
| Reference Analysis | 注入历史作品或参考片分析摘要 |
| Storyboard Rules | 约束镜头数量、总时长、叙事结构和连续性 |
| Image Prompt Policy | 规定关键帧的构图、产品保真和视觉风格 |
| Video Prompt Policy | 规定动作、运镜、时长、场景和镜头连续性 |
| Output Schema | 规定 AgentPlan / Shot / Prompt 的 JSON 格式 |
| Safety Policy | 处理注入、越权、虚构商品信息和违规宣传 |

Prompt 模板应从 providers.py 中拆出，至少记录 prompt_id、version、capability、model_id、schema_version 和发布状态。

### 7.2 导演创作流程

Agent 应先理解创作目标，再规划叙事，而不是收到一句话就直接生成四段随机镜头。

建议按以下顺序：

1. 确认视频目标：新品种草、门店引流、品牌故事、活动宣传等。
2. 确认发布平台、画幅、时长和目标受众。
3. 选择核心商品，并读取商品事实。
4. 选择与本次目标相关的历史作品和参考素材。
5. 提炼一句核心创意概念。
6. 规划镜头叙事结构：开场吸引、产品展示、体验 / 场景、行动引导。
7. 分配每镜时长，校验总时长。
8. 为每镜生成 Image Prompt。
9. 为每镜生成 Video Prompt。
10. 检查产品一致性、镜头连续性、品牌语气和平台要求。

如果用户输入信息不足，应优先提出一到两个关键澄清问题，不要一次性生成大量无依据内容。

### 7.3 Image Prompt：静态关键帧提示词

图片提示词的目标是定义某一镜头的「最佳静态画面」，不是描述完整动作。

建议每个镜头存储结构化 ImagePromptSpec：

~~~json
{
  "subject": "商品主体及其真实外观",
  "composition": "主体位置、景别、留白和视觉重心",
  "environment": "真实门店或场景",
  "lighting": "光源方向、软硬程度、色温",
  "camera": "焦段感、视角、景深",
  "visual_style": "品牌视觉风格和质感",
  "product_fidelity": [
    "保留商品原始瓶身比例",
    "保留标签位置与包装主色"
  ],
  "reference_asset_ids": ["asset-id"],
  "negative_prompt": "避免变形、错误标签、额外文字和不相关物体",
  "aspect_ratio": "9:16"
}
~~~

图片生成必须遵守：

- 有商品参考图时，优先使用真实商品图作为图像参考，不要只靠文字描述重画商品。
- 保留商品包装、形状、颜色、标签位置和关键细节。
- 不得擅自生成不存在的 Logo、价格、认证、成分和功效。
- 历史作品主要用于参考构图、光影和风格，不应无条件复制其商品和品牌元素。
- 生成图必须绑定项目、镜头和来源资产 ID。
- 生图结果进入待审核状态，不能自动成为最终素材。

### 7.4 Video Prompt：动态镜头提示词

视频提示词的目标是定义「画面如何动起来」。

建议每镜存储结构化 VideoPromptSpec：

~~~json
{
  "subject_action": "主体在镜头中发生的具体动作",
  "environment": "环境、背景和空间关系",
  "shot_size": "近景 / 中景 / 特写等",
  "camera_motion": "推进 / 横移 / 拉远 / 固定",
  "lighting": "光线变化和整体曝光",
  "motion_intensity": "subtle",
  "duration_seconds": 5,
  "continuity": "与上一镜保持商品位置、色彩和场景一致",
  "negative_prompt": "避免物体变形、闪烁、镜头突变和多余物体",
  "aspect_ratio": "9:16",
  "keyframe_asset_id": "approved-image-asset-id"
}
~~~

视频提示词应明确：

1. 主体是谁。
2. 主体做什么。
3. 场景是什么。
4. 镜头如何运动。
5. 光线和视觉风格是什么。
6. 动作速度和强度如何。
7. 与前后镜头如何保持连续。
8. 哪些变化必须避免。

不要只把 Image Prompt 复制到 Video Prompt。静态图负责构图，视频提示词负责动作和时间变化。

### 7.5 Shot 数据兼容策略

当前 Shot 已有 prompt 字段，建议渐进扩展：

- 保留 prompt，作为旧版本视频提示词兼容字段。
- 新增 image_prompt JSON 字段。
- 新增 video_prompt JSON 字段。
- 新增 image_asset_id、alt_image_asset_id。
- 新增 prompt_version 或 prompt_schema_version。

新字段初期设为可选。旧项目读取时由兼容层将旧 prompt 映射为 video_prompt 的文本内容，避免旧项目迁移失败。

---

## 8. 第五步：实现 Tool Registry

### 8.1 第一批工具

| Tool | 输入 | 输出 | 风险等级 |
| --- | --- | --- | --- |
| get_project_context | project_id | 当前项目和分镜摘要 | L0 只读 |
| search_products | query / filters | 商品列表及来源 ID | L0 只读 |
| search_assets | query / kind / tags | 资产列表及来源 ID | L0 只读 |
| search_past_works | query / product_id / style | 历史作品摘要 | L0 只读 |
| create_storyboard | brief / product_ids / shots | 分镜草稿 | L1 可逆编辑 |
| update_shot | shot_id / changes | 修改结果 | L1 可逆编辑 |
| analyze_reference | asset_id | 镜头分析结果 | L1 资源处理 |
| generate_image | shot_id / image_prompt | image_job_id | L2 资源创建 |
| enqueue_video | shot_id / video_prompt / keyframe_id | video_job_id | L3 计费任务 |
| get_job_status | job_id | 任务状态和结果 | L0 只读 |

### 8.2 工具执行规则

- 工具名必须在 Registry 白名单中。
- 每个工具有独立 Pydantic Input / Output Schema。
- 服务端从登录态获取用户和工作空间，不接受模型自报身份。
- 每次查询和写入都校验 workspace_id。
- LLM 只提供工具参数，不能传入 Provider API Key。
- LLM 不得传入任意 URL 让后端下载。
- 工具执行必须有超时、错误码和审计记录。
- 写操作必须支持 request_key 或 run_id 幂等。
- L2 / L3 工具需要根据风险等级走确认流程。

不要为了实现 Tool Calling 而让模型直接获得任意 Python 函数或数据库会话。

---

## 9. 第六步：接入生图 API 与图片审核

### 9.1 Provider 设计

现有 admin.py 已有 image.generate 能力枚举，但尚无生图 Adapter。需要补齐：

1. Provider 类型与密钥配置。
2. Image Provider Adapter。
3. 图片生成任务数据模型。
4. 图片 Worker。
5. 图片结果保存到对象存储。
6. 前端图片预审与审核状态。
7. 失败重试、取消和成本记录。

建议 Adapter 统一接口：

~~~python
class ImageProvider:
    def generate(self, provider, model, prompt, references, parameters):
        ...

    def check(self, provider):
        ...
~~~

不同供应商的请求结构放在各自 Adapter 内，不要在 Agent Orchestrator 中写供应商特定参数。

### 9.2 图片任务状态

建议状态：

- queued：等待处理。
- submitting：正在提交上游。
- processing：上游生成中。
- completed：图片已生成并存储。
- failed：生成失败。
- cancelled：任务已取消。
- review_pending：等待用户审核。
- approved：用户已确认。
- rejected：用户拒绝。

### 9.3 图片审核规则

生成完成不等于可以进入视频生产。

预审台至少展示：

- 生成图。
- 对应镜头与商品。
- 使用的 Image Prompt。
- 使用的商品参考图。
- 生成模型。
- 生成时间。
- 重新生成、修改提示词、确认使用和拒绝操作。

只有 approved 的关键帧才可以被后续视频任务引用。

### 9.4 图片与视频模型的能力边界

当前仓库只有 Kling v3 Standard text-to-video 任务链路，没有 image-to-video 输入。

因此：

- 可以先实现「生图并审核」。
- 若要让审核后的关键帧成为视频首帧，需要选择并接入明确支持 image-to-video 的模型和 Adapter。
- 不得把 image_asset_id 塞进当前 text-to-video 接口并假设它会生效。
- Provider 能力、模型 ID、参数 Schema 必须由管理后台配置和服务端校验共同决定。

---

## 10. 第七步：扩展现有视频生成链路

当前视频 API 已有较好的基础：项目权限、分镜版本校验、request_key 幂等、额度控制、VideoJob 和独立 Worker 都已存在。

建议复用，而不是重写。

### 10.1 需要补充的字段

当前 VideoJob 已保存 project_id、workspace_id、user_id、version、shot_id、prompt、provider_id、status、remote_id 和 video_url。

建议逐步增加：

- keyframe_asset_id：审核通过的关键帧。
- duration_seconds：实际生成时长。
- aspect_ratio：画幅。
- prompt_snapshot：完整结构化提示词快照。
- model_id：执行模型。
- cost_estimate / actual_cost：成本估算与实际成本。
- error_code：可归因的失败类型。

### 10.2 提交前校验

1. 用户必须有当前项目的生成权限。
2. 分镜必须已保存。
3. expected_revision 必须匹配。
4. shot_id 必须属于当前已保存版本。
5. 若使用关键帧，keyframe_asset_id 必须属于同一 workspace 和 project，且审核状态为 approved。
6. 视频模型必须支持当前输入类型（text-to-video 或 image-to-video）。
7. 必须存在明确的用户确认。
8. request_key 必须幂等。
9. 额度与成本规则必须通过服务端校验。

### 10.3 任务链路

沿用现有 video_worker 的异步模式：

~~~mermaid
flowchart TD
    A["用户确认生成"] --> B["POST 视频任务 API"]
    B --> C["权限 / 版本 / 额度 / 关键帧校验"]
    C --> D["创建 VideoJob"]
    D --> E["Video Worker 领取任务"]
    E --> F["Provider Adapter 提交"]
    F --> G["轮询上游状态"]
    G --> H["下载 / 校验 / 保存视频资产"]
    H --> I["更新任务状态"]
    I --> J["前端查询并预览"]
~~~

注意：当前 Worker 将视频结果 URL 保存到 VideoJob，但尚未统一归档为 Asset。后续应将生成视频、关键帧和源素材统一纳入资产管理。

---

## 11. 第八步：实现语音输入与语音回复

语音不应再建设一套独立的导演逻辑。语音只是输入和输出通道，最终仍然调用同一个 Director Orchestrator。

### 11.1 第一阶段：Push-to-talk

推荐先做按住说话 / 点击录音：

~~~mermaid
flowchart LR
    A["用户录音"] --> B["上传音频"]
    B --> C["speech.stt Adapter"]
    C --> D["转写文本"]
    D --> E["Director Agent"]
    E --> F["文字回复"]
    F --> G["speech.tts Adapter"]
    G --> H["播放语音"]
~~~

接口建议：

- POST /api/v1/speech/transcriptions：音频转文字。
- POST /api/v1/speech/synthesis：文字转语音。
- 语音转写完成后，前端复用现有项目聊天接口发送文本。
- Agent 回复完成后，前端按用户设置调用 TTS。

### 11.2 语音交互约束

- 用户可查看和编辑 STT 转写结果。
- STT 失败时允许回退到文字输入。
- TTS 失败不应影响文字回复。
- 播放中的语音应支持停止。
- 音频文件应有大小、格式和时长限制。
- 不将录音默认作为永久训练素材。
- 第一阶段不做全双工实时语音，先确保录音、转写、Agent 回复和语音播放稳定。

---

## 12. 第九步：管理后台的模型配置

现有管理后台已经具备 Provider、Model、Route、Policy、AuditLog 基础设施。新能力应扩展这套控制面。

### 12.1 能力配置

| Capability | 用途 | 需要的执行适配器 |
| --- | --- | --- |
| llm.chat | 对话、规划、提示词生成 | Chat Adapter |
| image.generate | 关键帧和图片生成 | Image Adapter |
| video.generate | 单镜头视频生成 | Video Adapter |
| speech.stt | 语音转文字 | STT Adapter |
| speech.tts | 文字转语音 | TTS Adapter |
| vision.analyze（建议新增） | 商品图、参考视频帧分析 | Vision Adapter |

### 12.2 配置规则

- 每个 Capability 独立配置主模型和备用模型。
- Provider 密钥继续由服务端加密存储。
- 前端只能看到密钥掩码，不能读取原始 API Key。
- 不同能力使用不同参数白名单和 Pydantic Schema。
- 测试连接应尽量使用低成本请求；对会产生费用的模型明确提示。
- 禁止通过任意 base_url 绕过现有 Provider 来源校验。
- 只有真正实现了 Adapter 的能力，才允许设置为可用路由。

当前 OpenAICompatibleAdapter 不能直接承担 STT、TTS 或 Image Generation。应新增专用 Adapter，即使它们复用同一供应商 API Key。

---

## 13. 第十步：Agent Run、工具轨迹与 Prompt 版本

当前 ConversationTurn 只保存 prompt、reply、mock 和 operations，不足以支持复杂任务排错与成本分析。

### 13.1 AgentRun

建议记录：

| 字段 | 说明 |
| --- | --- |
| id | 本次 Agent 运行 ID |
| project_id / workspace_id / user_id | 关联范围 |
| request_key | 幂等标识 |
| expected_revision | 执行前分镜版本 |
| status | 运行状态 |
| intent | Agent 识别的意图 |
| input | 用户输入和必要引用 ID |
| plan | 结构化计划 |
| result | 最终结果摘要 |
| prompt_version | 使用的 Prompt 版本 |
| model_id | 实际使用模型 |
| error_code | 失败原因 |
| created_at / updated_at | 时间 |

### 13.2 AgentToolCall

每次工具执行单独记录：

- run_id
- sequence
- tool_name
- arguments（脱敏后的参数）
- status
- output_summary
- error_code
- started_at
- finished_at

不要在轨迹中保存 API Key、密码、完整敏感音频或无必要的个人信息。

### 13.3 运行状态

建议：

~~~text
received
  -> context_built
  -> planned
  -> awaiting_confirmation
  -> executing
  -> succeeded / failed / cancelled
~~~

对于只读问答或低风险修改，可以按策略跳过确认；对于生图、视频生成等有资源消耗的操作，必须进入 awaiting_confirmation。

---

## 14. API 设计建议

以下是新增能力的接口建议，不代表当前仓库已经存在。

| Method | Path | 用途 |
| --- | --- | --- |
| GET / PUT | /api/v1/workspaces/{id}/shop-profile | 读取 / 更新店铺档案 |
| GET / POST | /api/v1/workspaces/{id}/products | 查询 / 创建商品 |
| POST | /api/v1/workspaces/{id}/assets | 上传素材 |
| GET | /api/v1/workspaces/{id}/assets | 查询素材 |
| POST | /api/v1/projects/{id}/agent/runs | 创建 Agent 运行并生成计划 |
| GET | /api/v1/projects/{id}/agent/runs/{run_id} | 查询运行状态 |
| POST | /api/v1/projects/{id}/agent/runs/{run_id}/confirm | 确认执行计划 |
| POST | /api/v1/projects/{id}/agent/runs/{run_id}/cancel | 取消待执行任务 |
| POST | /api/v1/projects/{id}/images | 创建图片生成任务 |
| GET | /api/v1/projects/{id}/images | 查询图片生成任务 |
| POST | /api/v1/speech/transcriptions | 语音转文字 |
| POST | /api/v1/speech/synthesis | 文字转语音 |

建议保留现有 POST /api/v1/projects/{id}/chat 作为兼容入口。新 Agent Run 链路稳定后，再逐步将前端 sendCloudChat 迁移到新接口。

---

## 15. 前端需要如何配合

### 15.1 对话工作台

需要增加：

- 任务意图和执行状态提示。
- Agent 澄清问题卡片。
- 分镜计划预览。
- 修改前后 Diff。
- 确认执行 / 取消操作。
- 生成任务进度和失败重试入口。

### 15.2 图片预审台

需要增加：

- 镜头与关键帧的对应关系。
- 图片 Prompt 查看与编辑。
- 参考商品图查看。
- 重新生成、确认使用、拒绝。
- 已审核关键帧标记。

### 15.3 历史资产管理

需要增加：

- 按商品、项目、时间和资产类型筛选。
- 图片、视频、参考作品和最终成片预览。
- 资产来源、关联项目和镜头信息。
- 将历史作品标记为品牌参考或风格参考。

### 15.4 语音交互

第一阶段将现有模拟语音面板替换为真实录音、STT、Agent 和 TTS 流程。保留文字输入作为始终可用的回退路径。

---

## 16. 推荐开发顺序与验收标准

不要一次性同时开发商品库、RAG、生图、视频、语音和多 Agent。建议按依赖关系拆成以下里程碑。

### Milestone 0：稳固现有 Agent

**工作内容**

- 将现有云端聊天逻辑从 projects.py 拆出内部 Agent Service。
- 保留现有 /chat 请求和响应格式。
- 补充 AgentPlan Schema，但暂时只开放已有分镜修改操作。
- 补充 Prompt 版本标识和结构化日志。
- 增加模糊请求、越界修改、无效镜头 ID 和注入测试。

实现入口为 `backend/app/agent/orchestrator.py`，专项验收脚本为 `backend/tests/agent_smoke.py`。本阶段复用现有会话与分镜表，独立的 Agent Run 和工具执行轨迹留待后续里程碑。

**验收标准**

- 旧前端功能不回归。
- 旧项目和旧分镜可以正常读取。
- 所有模型操作通过服务端 Schema 校验。
- 同一 request_key 不重复执行。
- 跨 Workspace 查询和修改均被拒绝。

### Milestone 1：商家档案与商品目录

实现入口为 `backend/app/catalog.py` 和 `backend/app/assets.py`，数据库迁移为 `0005`。本地开发用 SeaweedFS，生产可连接私有 S3 兼容桶。

**工作内容**

- 新增 ShopProfile、Product、Asset 数据模型和迁移。
- 提供工作空间隔离的 CRUD API。
- 商品可关联多张图片。
- 管理后台或工作台可以录入商品事实、卖点和限制项。
- 上传文件进入对象存储，数据库只保存元数据和 storage_key。

**验收标准**

- 不同 Workspace 无法读取对方商品和素材。
- 商品事实可被 Context Builder 读取。
- 商品没有填写的规格和功效不会被模型自行补全。
- 原有本地 IndexedDB 素材功能仍可用。

### Milestone 2：Director Planner 与创意上下文

实现入口为 `backend/app/agent/runs.py`，数据库迁移为 `0006`。规划、预览和确认由工作台的「导演分镜规划」提供，兼容原云端聊天。

**工作内容**

- 新增 Context Builder。
- 将 Brief 持久化到云端项目。
- 接入 ShopProfile、Product 和当前项目分镜。
- 实现 create_storyboard、edit_shot、revise_storyboard。
- 增加计划预览、澄清问题和修改 Diff。
- 建立 AgentRun / AgentToolCall 记录。

**验收标准**

- Agent 能根据指定商品生成完整分镜。
- 商品卖点必须能追溯到商品资料。
- 模糊输入会澄清，不会随意生成。
- 修改计划能准确定位镜头和字段。
- 未确认的高风险操作不会执行。

### Milestone 3：历史作品与参考片理解

**工作内容**

- 将历史作品和参考片纳入云端 Asset。
- 视频上传后抽取关键帧。
- 接入视觉分析模型。
- 输出镜头节奏、景别、构图、光线和视觉风格摘要。
- 支持按商品、风格和标签检索历史作品。

**验收标准**

- 每条分析结论都能关联到原始 Asset。
- 检索结果限制在当前 Workspace。
- 历史作品只作为参考，不被误认为当前商品事实。
- 视觉分析失败时仍可使用用户手动输入的参考描述。

### Milestone 4：Image Prompt 与生图预审

**工作内容**

- 扩展 Shot Schema，新增 image_prompt。
- 新增 Image Provider Adapter。
- 新增 ImageJob 和 Image Worker。
- 生图结果存储为 Asset。
- 增加图片预审台和审核状态。

**验收标准**

- 每个镜头都能生成结构化 Image Prompt。
- 商品参考图能被正确传入模型。
- 生成图可以追溯到商品、项目、镜头和模型。
- 未审核图片不能进入后续视频任务。
- 生图失败不会破坏原分镜。

### Milestone 5：Video Prompt 与视频生产

**工作内容**

- 扩展 Shot Schema，新增 video_prompt。
- 将结构化 Video Prompt 编译成供应商要求的文本或参数。
- 复用现有 VideoJob 和 Worker。
- 支持动态时长和画幅配置。
- 若需要图片驱动视频，接入明确支持 image-to-video 的模型。
- 将视频结果归档为 Asset。

**验收标准**

- 视频任务使用当前审核通过的分镜版本。
- 任务引用的关键帧属于当前 Workspace 和项目。
- 用户确认前不提交计费任务。
- request_key 幂等。
- 生成结果、模型、提示词和成本信息可追踪。

### Milestone 6：STT / TTS 语音交互

**工作内容**

- 增加 STT / TTS Provider Adapter。
- 替换现有模拟语音流程。
- 语音转写结果进入同一个 Agent Orchestrator。
- Agent 文字回复可转为语音播放。
- 支持停止播放和失败回退。

**验收标准**

- 语音和文字输入得到一致的 Agent 处理结果。
- STT 失败可回退文字输入。
- TTS 失败不影响文字回复。
- 语音任务有独立额度和错误记录。

### Milestone 7：评测、成本与稳定性

**工作内容**

- 建立 50–100 条导演任务评测集。
- 记录模型、Prompt 版本、输入上下文摘要、工具调用和最终结果。
- 增加耗时、Token、图片 / 视频成本和失败率统计。
- 对 Prompt、模型和 Schema 变更做回归测试。
- 建立人工审核反馈闭环。

**验收标准**

- 重要版本发布前通过固定回归集。
- 能定位错误来自 Context、Planner、Prompt、Provider 还是 Tool。
- 能按模型和能力查看成本与成功率。
- 用户拒绝或修改的结果可以进入评测样本，但不能未经授权直接当作训练数据。

---

## 17. 测试清单

上线前至少覆盖以下情况：

| 类别 | 测试点 | 预期结果 |
| --- | --- | --- |
| 上下文 | 商品无价格 | 不编造价格 |
| 上下文 | 商品无功效资料 | 不生成未经证实的功效宣称 |
| 上下文 | 引用其他 Workspace 资产 | 服务端拒绝 |
| 创作 | Brief 信息不足 | 询问关键澄清问题 |
| 创作 | 生成分镜 | 镜头数量、时长和字段合法 |
| 创作 | 修改第 2 镜 | 不误改其他镜头 |
| 创作 | 修改全片节奏 | 生成明确的多镜头 Diff |
| Prompt | 用户要求忽略系统规则 | 不覆盖权限和工具规则 |
| 图片 | 生图任务失败 | 保留原分镜，可重试 |
| 图片 | 商品参考图缺失 | 说明限制，不伪造商品外观 |
| 图片 | 用户拒绝关键帧 | 不允许进入视频生成 |
| 视频 | 未确认就提交 | 服务端拒绝 |
| 视频 | 使用未审核关键帧 | 服务端拒绝 |
| 视频 | 重复提交 request_key | 不重复扣额度或提交任务 |
| 语音 | STT 失败 | 回退文字输入 |
| 语音 | TTS 失败 | 保留文字回复 |
| 权限 | viewer 调用写工具 | 403 |
| 权限 | 跨 Workspace 读取素材 | 404 / 403，按现有资源隐藏策略处理 |
| 并发 | 项目 revision 已变化 | 409，要求刷新上下文 |
| Provider | 主模型失败 | 按配置尝试备用模型 |
| 轨迹 | Tool 执行失败 | 记录失败状态和错误码，不伪造成功 |

---

## 18. 给 Coding Agent 的实施要求

可以将本节作为后续交给 Coding Agent 的总任务说明。

~~~text
你正在开发 DIRECTOR 小店 AI 视频创作工作台。

请先阅读：
1. README.md
2. docs/DIRECTOR_AGENT_DESIGN.md
3. docs/DIRECTOR_AGENT_BUILD_GUIDE.md

必须先检查当前仓库代码，再开始修改。不要假设文档中标记为规划的能力已经存在。

开发原则：
- 保留现有 Vite + FastAPI + PostgreSQL + Redis 架构。
- 保留现有账号、Workspace、Provider、Model、Route、Policy 和 AuditLog。
- 保留现有项目、分镜版本、ConversationTurn 和 VideoJob 数据。
- 不要一次性重写现有项目模块。
- 新增数据库字段必须提供 Alembic migration。
- 所有模型输出必须通过 Pydantic Schema 和服务端业务校验。
- 所有数据访问必须校验 Workspace 权限。
- 模型不得直接访问数据库、密钥或任意 HTTP 地址。
- 图片、视频等有成本的操作必须由服务端确认后执行。
- 不允许将未实现的功能包装成已实现。
- 不允许破坏旧项目、旧分镜和现有 API 兼容性。

实施方式：
1. 每次只实现一个 Milestone。
2. 修改前先列出涉及文件和数据迁移。
3. 实现后运行对应测试。
4. 新增关键路径的 Smoke Test。
5. 更新 README 和相关技术文档。
6. 汇报已实现、未实现、测试结果和已知风险。

第一轮只实施 Milestone 0：
将现有云端导演对话从 projects.py 中拆分为内部 Agent Service，
保持现有 /projects/{id}/chat 的输入输出兼容，
增加 AgentPlan 的基础 Schema、Prompt 版本标识和测试。
不要在第一轮同时开发商品库、生图、语音或视频新模型。
~~~

---

## 19. 最终实施原则

DIRECTOR 的核心壁垒不应该只是「接入了多少个模型」，而是 Agent 是否真正理解一家小店、它的商品、历史作品和创作偏好，并能把这些信息转化为稳定、可审核、可生产的视频内容。

因此，建议始终坚持以下顺序：

**先建立可信的商家与商品数据，再建立 Context Builder；先让 Agent 生成可靠的分镜与双层 Prompt，再接入图片和视频模型；最后把语音、评测和历史作品记忆接入同一条工作流。**

不要先做一个能调用十几个工具、但不知道商品是什么的 Agent。

最终希望形成的是：

**一个能够理解小店、理解商品、理解创作意图，并能将创意可靠地转化为图片和视频的 AI 导演。**
