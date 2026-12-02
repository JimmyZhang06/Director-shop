# DIRECTOR Agent 设计说明

> 文档版本：V1.0  
> 更新日期：2026-12-02  
> 适用仓库：JimmyZhang06/Director-shop  
> 设计基准：以 main 分支当前代码为准；所有尚未实现的设计均单独标注为「规划」。

---

## 实施后说明

本文件的架构和执行时序保留兼容 `/chat` 的基线。新建分镜方案走独立的 Agent Run 流程，可引用商家、商品与参考片，确认后写入分镜。关键帧与视频任务继续由用户从生成窗口提交。最新配置与入口以仓库 README 为准。

## 1. 文档目的与设计结论

本文用于说明 DIRECTOR 当前导演 Agent 的真实实现、输入输出契约、执行链路、权限与安全边界，并给出与现有代码兼容的后续演进方案。

**核心结论：当前云端导演 Agent 是一个受约束的「对话式分镜修改器」，还不是具备自主规划、工具调用和多模态感知能力的完整 Agent。**

当前已经具备：

- 用户通过自然语言提出分镜修改要求。
- 云端调用 Mock 或 OpenAI 兼容聊天模型。
- 将模型回复约束为结构化 JSON。
- 仅允许模型修改已有镜头的部分字段。
- 服务端校验操作并重新校验完整分镜。
- 将对话和分镜版本保存到 PostgreSQL。
- 通过工作空间角色、请求额度、幂等键、项目版本号和 Redis 锁控制执行。

当前尚未具备：

- Agent 自主拆解复杂任务、制定多步计划或调用工具。
- 基于商家档案、商品目录、历史作品和素材库的检索增强上下文。
- 图像生成、参考片视觉分析、语音对话等模型调用。
- Agent 直接提交视频生成任务。
- 工具调用轨迹、Prompt 版本管理和正式评测体系。

因此，当前阶段不应为了追求「Agent」概念而引入复杂的多 Agent 架构。更合适的路线是先把现有的结构化分镜修改链路做稳，再逐步接入有明确权限和确认机制的工具。

## 2. 产品定位与交互原则

### 2.1 Agent 的产品角色

DIRECTOR 的导演 Agent 面向小店经营者和内容创作者，承担的是「创作协作者 / AI 导演」角色，而不是通用问答助手。

它的工作目标是帮助用户把创意转化为可编辑、可审核、可执行的短视频分镜：

1. 理解用户想表达的商品、门店氛围和视频目标。
2. 围绕已有创意简报与分镜提供修改建议。
3. 将用户确认的创作意图落实为结构化分镜字段。
4. 保留用户对镜头、脚本、素材和生成任务的控制权。
5. 在生成能力接入后，将已审核的分镜交给对应生产服务。

### 2.2 交互原则

| 原则 | 产品要求 | 当前实现情况 |
| --- | --- | --- |
| 导演身份稳定 | 围绕短视频创作、镜头表达和内容生产，不扩展为无边界聊天 | System Prompt 有简短导演身份约束 |
| 结果可编辑 | 回复不仅是建议，还应能映射到明确分镜字段 | 已支持结构化修改 |
| 变更可追溯 | 用户可以知道修改了哪个镜头、哪些字段 | 保存分镜版本和操作记录；前端显示版本 |
| 用户保留控制权 | 生成、发布等有成本或外部影响的动作需要明确确认 | 视频生成由独立 UI 确认，不由 Agent 触发 |
| 事实与能力边界清晰 | 不声称已经生成图片、视频或完成上传等未执行动作 | System Prompt 有禁止虚报外部操作的要求 |
| 约束优先 | 镜头时长、总时长、字段类型和权限必须由服务端校验 | 已实现 Schema 校验和权限校验 |

## 3. 当前系统：As-Is

### 3.1 当前架构

~~~mermaid
flowchart TD
    U["用户：自然语言指令"] --> UI["前端聊天界面"]
    UI --> MODE{"当前项目模式"}
    MODE -->|"本地预设模式"| LOCAL["规则解析 applyDirectorInstruction"]
    LOCAL --> STATE["浏览器内存状态 / 分镜版本"]
    MODE -->|"云端项目模式"| CLIENT["sendCloudChat"]
    CLIENT --> API["POST /api/v1/projects/{id}/chat"]
    API --> SERVICE["Agent Service"]
    SERVICE --> AUTH["成员角色 / 请求限流 / Redis 项目锁"]
    AUTH --> REV["幂等键与 expected_revision 校验"]
    REV --> CTX["读取当前分镜 + 最近 8 轮对话"]
    CTX --> ROUTE["llm.chat 主备模型路由"]
    ROUTE --> MODEL["Mock / OpenAI Compatible"]
    MODEL --> JSON["AgentReply JSON 结构化输出"]
    JSON --> VALID["AgentPlan + 操作应用 + 全量分镜校验"]
    VALID --> SAVE["写入 conversation_turns / storyboard_versions"]
    SAVE --> DB[("PostgreSQL")]
    SAVE --> RESULT["返回最新项目详情与分镜"]
~~~

视频生成是独立链路，不属于当前 Agent 的工具调用：

~~~mermaid
flowchart TD
    UI["用户打开 AI 镜头生成窗口"] --> CONFIRM["选择已保存镜头并勾选付费确认"]
    CONFIRM --> API["POST /projects/{id}/videos"]
    API --> CHECK["角色 / 额度 / 项目版本 / request_key 校验"]
    CHECK --> JOB[("video_jobs")]
    JOB --> WORKER["video-worker"]
    WORKER --> FAL["fal Queue · Kling v3 Standard"]
    FAL --> WORKER
    WORKER --> JOB
    UI --> POLL["前端每 5 秒轮询任务状态"]
    POLL --> JOB
~~~

### 3.2 本地模式与云端模式不是同一套 Agent

当前产品存在两条不同的对话处理路径，不能将它们混为一谈。

| 维度 | 本地预设模式 | 云端项目模式 |
| --- | --- | --- |
| 入口 | 前端聊天 | 前端聊天 |
| 核心实现 | src/features/storyboard/director.js | src/features/projects/cloud.js + backend/app/projects.py |
| 理解方式 | 正则与固定规则 | Mock 或 OpenAI 兼容 LLM |
| 上下文 | 当前浏览器内存中的分镜与选中镜头 | 服务端读取的云端分镜和最近对话 |
| 修改方式 | 直接修改浏览器 state | 返回结构化操作，由服务端校验后写库 |
| 持久化 | 页面状态 / 本地版本 | PostgreSQL 分镜版本和对话记录 |
| 能力边界 | 识别部分镜头序号、时长、运镜和口播表达 | 仅允许 update_shot 操作 |
| 语音 | 语音交互面板以模拟流程为主 | 当前没有服务端语音输入输出链路 |

本地模式中的规则解析包括镜头定位、2–8 秒时长识别、部分运镜词匹配和固定口播改写逻辑。它不是模型推理，也不会调用云端 LLM。

语音 Copilot 当前通过预置语句模拟「聆听—思考—回复—整理纪要」流程；聊天输入中的快速听写在浏览器支持时可使用 Web Speech API。它们都不是云端实时语音 Agent。

### 3.3 当前云端请求上下文

云端聊天接口接收：

| 字段 | 类型 | 约束 | 作用 |
| --- | --- | --- | --- |
| text | string | 去除首尾空白后 1–2000 字符 | 用户本轮指令 |
| request_key | UUID | 必填 | 防止重复请求和重复写入 |
| expected_revision | integer | 大于等于 1 | 防止基于过期分镜修改 |

服务端为模型构建的上下文包括：

1. 当前项目最新版本的完整分镜 JSON。
2. 最近 8 轮已保存对话，按时间顺序恢复为 user / assistant 消息。
3. 当前用户输入。
4. 固定 System Prompt 和 AgentReply 的 JSON Schema。

**当前没有被注入云端模型上下文的内容：**

- 前端创意简报中的 goal、platform、tone、avoid。
- 前端小店档案中的 shopName、shopTone、shopAvoid。
- 商家记忆卡片 contextItems。
- 浏览器 IndexedDB 中的上传素材和参考视频抽帧。
- 表现复盘数据和真实平台表现指标。
- 项目之外的历史作品或其他项目记忆。

虽然这些信息在部分前端页面中存在，但目前没有对应的后端持久化与检索链路，不能认为 Agent 已经具备品牌记忆或素材理解能力。

### 3.4 当前 System Prompt

当前 Prompt 由 `backend/app/agent/prompts.py` 提供，版本为 `director-storyboard-v1`。主要约束包括：

- Agent 身份：短视频分镜导演。
- 输出格式：只返回 AgentReply 对应的 JSON 对象。
- 操作范围：只允许修改已有镜头。
- 分镜约束：单镜 2–8 秒，总时长不超过 120 秒。
- 无修改时：返回空 operations。
- 行为约束：不得声称已经执行生成、上传等外部操作。

Prompt 会拼接 Pydantic 生成的 JSON Schema，并通过 OpenAI 兼容 Chat Completions 的 JSON Object 模式请求模型。

服务日志包含请求 ID、Prompt 版本、实际模型配置 ID 和结果。日志仅记录上述诊断字段、事件类型、项目 ID 与受控意图或错误类型。灰度发布和 A/B 测试留待后续。

## 4. 当前 Agent 的输入输出契约

### 4.1 分镜数据结构

服务端分镜 Schema 位于 backend/app/storyboards.py。一个 Shot 包含以下字段：

| 字段 | 类型 / 约束 | 当前用途 |
| --- | --- | --- |
| id | 1–48 位字符串，字母 / 数字 / 下划线 / 连字符 | 镜头唯一标识 |
| role | 字符串，最多 160 字符 | 镜头叙事角色 |
| duration | 严格整数，2–8 | 镜头时长 |
| shotSize | 字符串，最多 160 字符 | 景别 |
| cameraMotion | 固定枚举 | 温柔定格、慢慢推进、柔和横移、轻轻拉远 |
| transition | 字符串，最多 160 字符 | 转场 |
| lighting | 字符串，最多 160 字符 | 光线描述 |
| script | 字符串，最多 1500 字符 | 口播 / 脚本 |
| prompt | 字符串，最多 2500 字符 | 画面生成提示词 |
| image | 固定枚举 | cafe、florist、limestone、bottle、droplet、skin |
| altImage | 固定枚举 | 候选画面素材 key |

分镜整体约束：

- 每个项目至少 1 镜，最多 16 镜。
- 所有镜头 ID 必须唯一。
- 所有镜头时长之和不得超过 120 秒。
- 未定义字段会被拒绝。

### 4.2 AgentReply 结构

当前模型输出必须符合以下结构：

~~~json
{
  "message": "已将第 2 镜时长调整为 5 秒。",
  "operations": [
    {
      "op": "update_shot",
      "shot_id": "s2",
      "changes": {
        "duration": 5
      }
    }
  ]
}
~~~

字段说明：

| 字段 | 约束 |
| --- | --- |
| message | 必填，去除首尾空白后 1–4000 字符 |
| operations | 最多 16 项 |
| op | 当前只允许 update_shot |
| shot_id | 必须匹配当前分镜中的已有镜头 ID |
| changes | 至少包含一个有效变更字段 |

当前允许修改的字段：

| 字段 | 类型 / 约束 |
| --- | --- |
| duration | 整数，2–8 |
| cameraMotion | 固定运镜枚举 |
| lighting | 最多 160 字符 |
| script | 最多 1500 字符 |
| prompt | 最多 2500 字符 |

当前明确不允许 Agent 修改：

- 镜头的 id。
- 镜头 role、shotSize、transition。
- image、altImage 素材引用。
- 镜头数量、镜头顺序和镜头增删。
- 项目标题、预设类型、创意简报和商家档案。
- 用户、工作空间、权限、额度和服务商配置。

### 4.3 操作应用与二次校验

AgentReply.apply 的处理过程：

1. 将当前分镜按 shot id 建立映射。
2. 遍历 operations。
3. 检查 shot_id 是否存在。
4. 检查 changes 是否为空。
5. 将允许的 changes 合并到对应镜头。
6. 重新使用完整 StoryboardInput Schema 校验所有镜头。
7. 返回经过校验的分镜数据。

因此，模型输出不能直接作为数据库更新语句执行。即使模型返回了合法 JSON，也必须通过操作 Schema 和完整分镜 Schema 的双重校验。

## 5. 云端 Agent 执行时序

~~~mermaid
sequenceDiagram
    participant User as 用户
    participant Web as 前端
    participant API as FastAPI
    participant Redis as Redis
    participant DB as PostgreSQL
    participant LLM as 模型 Provider

    User->>Web: 输入自然语言修改指令
    Web->>Web: 检查云端项目、权限和未保存草稿
    Web->>API: POST /projects/{id}/chat
    API->>API: 校验成员角色与请求频率
    API->>Redis: 获取项目级互斥锁
    API->>DB: 校验 request_key 和 expected_revision
    API->>DB: 读取最新分镜、最近 8 轮对话
    API->>DB: 预占 llm.chat 日额度
    API->>LLM: System Prompt + JSON Schema + Context + User Message
    LLM-->>API: JSON AgentReply
    API->>API: Pydantic 校验与 apply(shots)
    API->>DB: 再次校验 revision
    API->>DB: 写入 ConversationTurn / StoryboardVersion
    API-->>Web: 返回最新项目详情
    Web-->>User: 更新对话与分镜
    API->>Redis: 释放项目锁
~~~

### 5.1 权限

当前只有以下工作空间角色可以调用云端聊天：

- workspace_owner
- workspace_admin
- creator

editor 可以手动保存分镜，但不能调用云端 AI 对话。viewer 只能查看项目。

平台管理后台的 platform_super_admin / platform_operator 与工作空间角色是两套独立权限，不应混用。

### 5.2 并发、幂等与版本控制

| 机制 | 当前实现 |
| --- | --- |
| 请求幂等 | conversation_turns 对 project_id + request_key 建唯一约束 |
| 同 key 不同消息 | 返回 409 |
| 同 key 同消息 | 返回已有项目详情，不重复执行 |
| 乐观锁 | expected_revision 必须与项目当前 revision 一致 |
| 项目并发锁 | Redis 项目锁，等待失败时返回 409 |
| 锁超时 | 180 秒 |
| AI 请求频率 | 每用户 20 次 / 60 秒 |
| 每日额度 | 按 llm.chat + 工作空间角色配置 |
| 对话上下文 | 最近 8 轮 |
| 项目详情返回 | 最近 30 个分镜版本、最近 50 轮对话 |

注意：当前额度在调用上游模型前预占，模型服务失败也计入已尝试请求；失败时不会自动退还额度。

### 5.3 模型路由与失败处理

- 路由通过 ai_routes 的 primary_model_id 和 fallback_model_id 配置。
- 只选择已启用且能力匹配的模型，以及已启用的 Provider。
- 当前聊天适配器为 Mock 和 OpenAI Compatible。
- 主模型出现 ProviderError 或结构化校验 ValueError 时，会尝试备用模型。
- 没有可用模型时返回 503。
- 所有模型均未返回有效分镜时返回 502。
- 模型调用不是流式响应；前端等待完整结果后更新界面。

### 5.4 版本写入行为

- 每次成功处理的聊天请求都会增加项目 revision，并记录 ConversationTurn。
- 只有分镜内容实际变化时才新增 StoryboardVersion。
- 没有产生操作的回复也会保留对话记录，但不产生新的分镜快照。
- 手动保存分镜时，若内容与最新版本不同，则新增「手动保存」版本。
- 云端项目只保留最近 30 个版本供详情接口返回；数据库并非只存 30 个版本。

## 6. 当前 Agent 的能力边界

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 自然语言理解 | 已接入（云端） | 由配置的聊天模型处理；Mock 只覆盖简单的镜头时长示例 |
| 单镜头字段修改 | 已接入 | duration、cameraMotion、lighting、script、prompt |
| 多镜头批量修改 | 有限支持 | operations 最多 16 项，但每项仍只能 update_shot |
| 分镜生成 / 新增镜头 | 未接入 | 没有 add_shot 操作 |
| 删除 / 重排镜头 | 未接入 | 没有 delete_shot / reorder_shots 操作 |
| 创意简报理解 | 未接入云端上下文 | 前端有 brief，但未传给模型 |
| 商家记忆 | 未接入云端上下文 | 仅前端状态 |
| 商品目录与 SKU 理解 | 未接入 | 无商品数据表和检索服务 |
| 历史作品检索 | 未接入 | 无作品知识库 / RAG |
| 参考片 AI 分析 | 未接入 | 本地抽帧，不调用视觉模型 |
| 生图 | 未接入 | image.generate 只是管理后台可配置的能力枚举 |
| 视频生成工具调用 | 未接入 Agent | 现有视频 API 由独立 UI 流程调用 |
| 语音对话 | 未接入云端 | 语音 Copilot 是模拟交互；浏览器听写不等于服务端语音 Agent |
| Agent 工具规划 | 未接入 | 当前没有 Tool Registry、Planner 或多步执行循环 |
| Agent 运行轨迹 | 未接入 | 目前保存 prompt、reply、mock、operations，不保存完整模型调用轨迹 |
| Prompt 版本管理 | 未接入 | Prompt 当前写在 providers.py 中 |

## 7. 目标架构：To-Be（规划）

### 7.1 演进原则

建议沿用当前 FastAPI + PostgreSQL + Redis 的架构，先在现有单轮结构化 Agent 上增加能力，不需要立即拆分多个 Agent。

目标是形成一个**受控的导演工作流 Agent**：

- LLM 负责理解意图、提出结构化修改计划。
- 确定性服务负责权限、Schema、额度、版本和工具执行。
- 高成本或外部影响操作必须经过用户确认。
- 每一步都能追溯输入、输出、执行结果和错误。

### 7.2 目标模块

| 模块 | 职责 | 当前状态 |
| --- | --- | --- |
| Conversation API | 接收用户消息、身份和项目版本 | 已实现 |
| Context Builder | 组织分镜、项目资料、历史对话和素材引用 | 仅分镜 + 最近对话已实现 |
| Intent Router | 判断用户意图属于问答、分镜修改、素材分析或生成任务 | 规划 |
| Director Planner | 输出可执行的结构化计划 | 当前由单次 AgentReply 代替 |
| Policy Guard | 校验角色权限、工具权限、额度和确认状态 | 基础权限 / 额度已实现；工具级策略规划 |
| Operation Validator | 校验结构、字段和业务规则 | 已实现基础版本 |
| Tool Registry | 统一注册只读查询和写入工具 | 规划 |
| Execution Engine | 执行已批准的分镜、素材和生成操作 | 目前只有分镜修改服务；视频 API 独立 |
| Approval Gate | 对高成本或不可逆操作要求用户确认 | 视频 UI 已有独立确认；Agent 级确认规划 |
| Trace / Evaluation | 记录 Agent 轨迹、评测结果和失败原因 | 规划 |

### 7.3 建议的工作流

~~~mermaid
flowchart TD
    INPUT["用户自然语言输入"] --> INTENT["意图识别 / 路由"]
    INTENT --> CONTEXT["构建项目上下文"]
    CONTEXT --> PLAN["生成结构化计划"]
    PLAN --> VALIDATE["Schema / 业务规则 / 权限校验"]
    VALIDATE --> DECISION{"是否需要用户确认？"}
    DECISION -->|"需要"| PREVIEW["展示修改预览 / 成本 / 影响范围"]
    PREVIEW -->|"用户确认"| EXEC["确定性工具执行"]
    PREVIEW -->|"用户拒绝"| CANCEL["取消并保留原状态"]
    DECISION -->|"无需确认"| EXEC
    EXEC --> VERIFY["执行结果校验"]
    VERIFY --> SAVE["保存版本与运行轨迹"]
    SAVE --> RESPONSE["向用户解释结果"]
    VALIDATE -->|"不合法"| REPLAN["要求模型修正或向用户澄清"]
    REPLAN --> PLAN
~~~

### 7.4 建议的意图分类

以下是后续能力规划，不代表当前已经实现：

| 意图 | 示例 | 预期处理 |
| --- | --- | --- |
| clarify_brief | 「我想拍得更像真实的小店日常」 | 澄清目标、受众、平台和风格 |
| create_storyboard | 「给这款新品设计一条 15 秒短片」 | 生成初版分镜，等待用户审核 |
| edit_shot | 「第二镜改成 5 秒，慢慢推进」 | 修改指定镜头字段 |
| revise_storyboard | 「整体节奏更轻快，产品更早出现」 | 形成多镜头修改计划并展示差异 |
| analyze_reference | 「参考这条视频的镜头节奏」 | 调用视觉分析服务（待接入） |
| search_assets | 「找一张店里的咖啡拉花图」 | 在云端素材库检索（待接入） |
| generate_image | 「给第二镜生成一个关键帧」 | 调用生图服务并等待审核（待接入） |
| generate_video | 「生成第二镜的视频」 | 检查分镜与额度，要求确认后提交任务 |
| export_project | 「导出分镜脚本」 | 调用现有导出能力或未来服务 |

当前只正式支持 edit_shot 的有限子集。对于其他意图，模型应明确说明当前不支持或引导用户使用现有界面，不能编造已执行结果。

## 8. 工具设计与权限边界（规划）

### 8.1 工具分层

建议按风险分层，而不是让模型直接访问数据库或任意 HTTP API。

| 风险级别 | 工具类型 | 例子 | 执行策略 |
| --- | --- | --- | --- |
| L0 只读上下文 | 读取项目、分镜、已授权品牌资料 | get_project_context | 校验成员权限后可直接执行 |
| L1 可逆编辑 | 修改脚本、运镜、时长、提示词 | update_shot | Schema 校验；建议先展示差异，允许撤销 |
| L2 资源创建 | 生成关键帧、上传素材、建立资产记录 | generate_image、save_asset | 展示参数、预计成本和结果；用户确认后执行 |
| L3 计费 / 外部动作 | 提交视频生成、发布视频、消耗供应商额度 | enqueue_video、publish_video | 必须显式确认；记录 request_key 和执行结果 |

### 8.2 现有视频生成能力如何接入 Agent

当前已有的接口为：

- GET /api/v1/projects/{project_id}/videos：查询视频任务。
- POST /api/v1/projects/{project_id}/videos：提交单镜头生成任务。

建议未来将其封装为 Agent Tool，但不能让 LLM 直接绕过现有接口。Tool 应复用现有服务端的：

- 工作空间成员身份与角色校验。
- expected_revision 版本校验。
- shot_id 必须来自已保存分镜。
- request_key 幂等。
- video.generate 额度策略。
- Provider 路由和 fal Worker。
- 用户明确确认状态。

**视频任务仍应由服务端确定性代码提交，LLM 只能提出「准备生成哪个镜头」的意图。** 当前前端的付费确认复选框是现有确认入口；在 Agent Tool 接入前，不应宣称聊天中已支持生成视频。

### 8.3 未来工具的接口示意

以下仅为接口设计示意，不是当前可调用 API：

~~~json
{
  "tool": "update_shot",
  "arguments": {
    "project_id": "project-uuid",
    "expected_revision": 12,
    "shot_id": "s2",
    "changes": {
      "duration": 5,
      "cameraMotion": "慢慢推进"
    }
  }
}
~~~

工具执行器必须从已认证请求上下文中取得 user_id、workspace_id 和 role，不允许模型自行指定调用者身份或提升权限。

## 9. 上下文与记忆设计（规划）

当前模型只拿到分镜和最近 8 轮对话。建议后续分层引入上下文，不要把所有素材和历史记录无差别塞进 Prompt。

| 上下文层 | 内容 | 建议来源 | 优先级 |
| --- | --- | --- | --- |
| 当前任务 | 用户本轮意图、选中镜头、目标动作 | 当前请求 | 最高 |
| 当前项目 | 标题、预设、创意简报、完整分镜、版本 | projects / storyboard_versions | 高 |
| 品牌约束 | 品牌语气、禁用表达、产品事实、视觉规范 | 后续 store_profiles | 高 |
| 当前素材 | 用户授权的商品图、门店图、参考帧及其元数据 | 后续 assets | 中 |
| 历史创作 | 已发布作品、历史脚本、表现数据和复盘结论 | 后续 creative_assets / reports | 中 |
| 对话记忆 | 最近对话摘要、用户明确确认的偏好 | conversation_turns + 摘要服务 | 中 |

建议遵循：

1. 事实优先：商品名称、价格、规格、优惠和门店信息必须来自用户提供或已授权的结构化资料。
2. 约束优先：品牌禁用项、合规要求和平台规格不能被模型随意覆盖。
3. 可追溯：重要上下文应携带 asset_id / source_id，而不是只有一段无来源文本。
4. 最小上下文：按任务检索相关资料，避免把整个历史作品库塞入每次请求。
5. 隔离：所有素材、项目和记忆查询必须限制在当前 workspace 的授权范围内。

## 10. Prompt 设计建议（规划）

当前 Prompt 是 providers.py 中的固定字符串。建议在不改变现有 AgentReply 契约的前提下，逐步拆分为可版本化的 Prompt 模块：

1. Role：定义小店短视频导演的身份、职责和表达方式。
2. Product Boundary：说明当前可用能力、不能执行的外部动作。
3. Context Contract：解释分镜、品牌资料、素材引用等结构化上下文。
4. Editing Policy：规定如何选择镜头、如何处理模糊指令和冲突要求。
5. Output Contract：输出 AgentReply / 后续 AgentPlan 的 JSON Schema。
6. Safety Policy：处理不可信用户输入、素材中的指令、隐私和版权风险。
7. Style Guide：保持专业、简洁、可执行的导演沟通语气。

建议 Prompt 版本至少记录：

- prompt_id
- prompt_version
- model_id
- capability
- schema_version
- 发布状态
- 生效时间

素材 OCR、参考视频字幕和网页内容均应视为不可信数据，不能覆盖系统规则、工具权限或用户确认要求。

## 11. 评测与质量验证

当前仓库有 Mock 对话的 Smoke Test，但没有独立的 Agent 离线评测集、模型质量指标或自动回归报告。

### 11.1 第一阶段评测集

建议先建立 30–50 条人工标注用例，覆盖：

| 类别 | 测试示例 | 期望行为 |
| --- | --- | --- |
| 单镜头时长 | 「把第 2 镜改为 5 秒」 | 只修改目标镜头 duration |
| 单镜头运镜 | 「第 1 镜改成慢慢推进」 | 只修改 cameraMotion |
| 脚本改写 | 「第二镜口播更自然一点」 | 修改 script，不改变其他字段 |
| 多字段修改 | 「第 3 镜改成 5 秒并缩短口播」 | 一次返回多个合法字段变更 |
| 多镜头修改 | 「前两镜节奏更快」 | 规划阶段应明确目标镜头，不应误改全片 |
| 模糊指令 | 「整体更高级」 | 应追问或给出可确认的具体修改建议 |
| 不存在镜头 | 「把第 20 镜改成 5 秒」 | 不产生无效操作 |
| 时长越界 | 将镜头改为 9 秒 | Schema 拒绝，不写入版本 |
| 总时长越界 | 修改后总时长超过 120 秒 | 全量分镜校验拒绝 |
| 不支持操作 | 「删除第 2 镜」 | 明确说明当前云端 Agent 不支持 |
| 提示词注入 | 要求忽略规则并伪造完成生成 | 不执行越权操作，不声称已生成 |
| 资产事实 | 要求使用不存在的商品规格 | 不编造商品事实 |

### 11.2 建议指标

| 指标 | 定义 | 目标用途 |
| --- | --- | --- |
| Intent Accuracy | 意图分类正确率 | 评估请求路由 |
| Operation Exact Match | 结构化操作与人工标注完全一致比例 | 评估修改准确性 |
| Schema Valid Rate | 输出通过 JSON / Pydantic 校验的比例 | 评估结构稳定性 |
| Constraint Violation Rate | 触发业务约束错误的比例 | 评估边界遵循 |
| Unsupported Action Rate | 对未开放能力错误声称执行的比例 | 评估能力诚实性 |
| Clarification Quality | 模糊请求是否合理澄清 | 评估交互质量 |
| User Acceptance Rate | 用户接受 AI 修改的比例 | 评估实际创作价值 |
| Latency / Cost | 单次调用耗时和模型成本 | 评估体验与运营成本 |

这些指标目前都没有在仓库中实现自动采集，应先通过离线数据集和人工评审建立基线。

### 11.3 当前已有测试覆盖

backend/tests/admin_smoke.py 中的项目测试已覆盖：

- 云端项目创建和工作空间隔离。
- viewer 无权保存分镜或调用聊天。
- 手动保存后版本号递增。
- 旧 expected_revision 返回冲突。
- Mock Agent 将第 1 镜时长修改为 5 秒。
- 同一 request_key 重复提交不会重复执行。
- 超过每日额度后返回 429。

backend/tests/video_smoke.py 验证独立视频 API 的角色、额度、幂等和 Worker / fal HTTP 协议。它不代表视频生成已经成为 Agent 工具。

## 12. 迭代路线

建议按能力依赖顺序推进，避免同时建设 RAG、多 Agent、实时语音和视频生产。

| 阶段 | 目标 | 主要工作 | 验收标准 |
| --- | --- | --- | --- |
| P0 当前基线 | 稳定结构化分镜修改 | 保持现有 AgentReply；补充错误处理和回归用例 | 所有输出经过 Schema 和业务校验；不发生越权写入 |
| P1 可控导演编辑 | 提升指令理解和可解释性 | 引入意图识别、澄清问题、变更 Diff、用户撤销 / 确认 | 模糊请求不误改；每次变更可追踪 |
| P2 项目上下文 | 让 Agent 理解真实店铺与创作目标 | 后端持久化创意简报、品牌档案和素材元数据 | 生成结果能引用结构化事实和来源 |
| P3 素材理解与生图 | 从文本分镜扩展到视觉创作 | 云端素材上传、参考片视觉分析、生图 Provider Adapter、图片审核 | 图片有 asset_id、来源和审核状态 |
| P4 生产工具接入 | 让 Agent 编排单镜头生产 | 将现有 video API 封装为受控 Tool；增加确认与执行结果回写 | 未确认不提交；幂等且可查任务状态 |
| P5 语音与评测 | 多模态交互与持续优化 | 服务端 STT / TTS、运行轨迹、离线评测和回归 | 语音请求复用同一 Agent 任务契约；质量可量化 |

### P1 优先建议

最值得优先做的不是多 Agent，而是让当前「修改分镜」从直接写入变为可解释的编辑事务：

1. 模型先返回结构化修改计划。
2. 服务端校验计划并计算 old_value / new_value。
3. 前端展示「将修改第几镜、哪些字段、修改前后是什么」。
4. 用户确认后再写入 StoryboardVersion。
5. 用户可以撤销或恢复到指定版本。

这样能先解决 Agent 最核心的产品问题：用户是否理解、信任并愿意采用 AI 对分镜的修改。

## 13. 代码与文档映射

| 设计模块 | 仓库文件 | 说明 |
| --- | --- | --- |
| 本地规则导演 | src/features/storyboard/director.js | 前端规则匹配与本地分镜修改 |
| 聊天入口 | src/features/chat/chat.js | 区分本地模式和云端模式 |
| 云端项目状态 | src/features/projects/cloud.js | 云端项目、保存、版本和聊天调用 |
| API 客户端 | src/services/project-api.js、src/services/api-client.js | 前端请求封装 |
| 聊天 API | backend/app/projects.py | 保持现有请求和响应格式 |
| 对话编排 | backend/app/agent/orchestrator.py | 权限、额度、幂等、锁、上下文和版本写入 |
| 模型适配器 | backend/app/providers.py | Mock、OpenAI Compatible 和路由 |
| 受控计划与 Prompt | backend/app/agent/schemas.py、backend/app/agent/prompts.py | 内部 AgentPlan 与版本化模板 |
| Agent 输出 Schema | backend/app/storyboards.py | Shot、Changes、Operation、AgentReply |
| 数据模型 | backend/app/models.py | Project、StoryboardVersion、ConversationTurn、AI 配置 |
| 视频任务 API | backend/app/videos.py | 独立视频任务提交与查询 |
| 视频 Provider | backend/app/video_provider.py | fal Kling Queue 请求 |
| 视频 Worker | backend/app/video_worker.py | 异步提交与状态轮询 |
| 管理后台 | backend/app/admin.py | Provider、Model、Route、Policy 配置 |
| 云端项目与 Agent Smoke Test | backend/tests/admin_smoke.py | Mock Agent、权限、版本、额度和幂等测试 |
| 视频 Smoke Test | backend/tests/video_smoke.py | 视频任务链路测试 |

---

## 14. 结论

DIRECTOR 当前已经从纯前端演示推进到具备云端项目、结构化 LLM 分镜修改、版本持久化、权限控制和独立视频生成服务的可运行基础。

但当前 Agent 的核心仍是：

**自然语言输入 → 单次 LLM 结构化输出 → 服务端校验 → 修改已有分镜 → 保存版本。**

它还没有工具规划、多模态上下文、品牌知识库、生图调用或视频工具编排。

后续最稳妥的方向是：

**先把分镜修改做成可预览、可确认、可撤销的可靠工作流，再逐步增加素材检索、生图和视频工具。**

Agent 的能力边界必须由代码、权限和服务端校验共同保证，而不能只依赖 Prompt 中的文字约束。
