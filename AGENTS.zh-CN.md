# Agent 指令 — DSH-LPMS

适用范围：本仓库是 LPMS 的开源开发副本。正在运行的个人安装目录及其数据不在范围内，任何操作都不得改动它们。

配套文档：`README.md`（英文）/ `README.zh-CN.md`（中文）说明产品，本文件记录实现契约。`AGENTS.md` 是本文的英文版。

标有 **TBD** 的点尚未确定。不要为 TBD 自行发明机制——先问。

## 1. 项目目标

实现 DSH-LPMS（DeepSeek Harness - LLM Preservation Memory System）。

DSH-LPMS 是一个轻量级、基于文件的核心记忆保全系统。

实现必须遵循 README.md 与本文档描述的架构与设计决定。

首要目标是忠实实现既定设计，而不是重新设计它。

## 2. 强制工程原则

### 2.1 不要过度设计

没有明确需求就不要引入功能。

特别是不要自行加入：

- 请求 ID 系统。
- ID 计数器。
- 任务队列。
- 数据库。
- 复杂的事务管理器。
- 不必要的快照系统。
- 多余的哈希校验。
- 不必要的 Dry Run 机制。
- 额外的恢复层。
- 没有已证明并发需求的复杂锁机制。

本项目刻意用单一持久化事务状态来控制执行。

只要满足要求的行为，更简单的实现优先。

### 2.2 严格的功能分离

系统必须使用相互独立的功能脚本。

Dispatcher 负责协调执行。

子脚本不得直接调用其他子脚本。

子脚本只能修改自己负责的 JSON 字段。

只有 Dispatcher 可以派发子脚本。

### 2.3 保留既有设计决定

不要悄悄改变：

- 事务状态的含义。
- 调用标识符。
- HITL 行为。
- resume 语义。
- JSON 的职责划分。
- 备份的保留行为。
- 正常事务的执行顺序。

需求不清楚时，把歧义写下来，而不是发明新机制。

### 2.4 保留的核心行为

以下行为从上一版实现延续而来，除非被明确重新决定，否则必须保留：

- 对模型而言的主记忆**只读**：模型没有直接写 `Notes/Note.txt` 的通路。只有 Merge 层（正常路径）或人类（HITL，经侧边栏编辑器）写它。
- **使用中的 DSL**：`note_submit` / `Temporary/Note_Preview.txt` 使用的修改 DSL 保留；类型为 增加 / 重写 / 覆盖 / 增分区（见 3.2）。`Note_Preview.txt` 承载该 DSL 与 Reason。
- **分区映射**：通过 `####名称:` 标题识别分区，自上而下扫描并在内部映射为从 1 开始的整型 ID；后续逻辑基于 ID 而非名称。
- **模糊匹配**：改写指令在归一化后（NFKC、去空白与标点、统一大小写；分数 = max(归一化后的 Levenshtein, 字符 bigram 的 Dice)）与已有记忆行相似度达到 95% 以上即命中。
- **覆盖（Overwrite）请求**一律转 HITL，绝不自动合并；覆盖转 HITL 由 Merge 层执行。
- **重试上限**：校验失败可按配置上限重试（默认 3 次）。计数器是 `Temporary/Data.json` 中的专用字段 `retry`。达到上限（`retry >= limit`）时转入 HITL，并写明 `hitlReason = "retry_limit"`。
- **哈希校验**：Check 层计算 `Note.txt` 的哈希，Merge 层写入前重新读取并比对；不一致时转入 HITL 并写明 `hitlReason = "hash_mismatch"`。
- **归档不得静默覆盖**已有历史记录。
- **没有 Note.txt 快照文件**：旧的 `Note.snapshot.txt` 概念已取消。`Note.txt` 的安全由永久 HITL 备份保证（见 3.5）。
- **工具**：`note_view`（只读）与 `note_submit` 保持原名；`note_human_submit` 为新增（见第 4 节）。

## 3. 文件职责与项目布局

### 3.0 项目布局

所有项目管理的文件都位于 LPMS 运行时根目录 `R` 之下（见 3.0.1）。下列路径是规范拼写。代码中禁止出现绝对路径常量。路径分两种作用域：

- **[global] 全局** —— 直接在 `R` 下。
- **[session] 会话** —— 在会话文件夹 `R/Sessions/<sessionID>/` 下（见 3.0.4）。

```
R/
├─ package.json                        name: "dsh-lpms"
├─ README.md
├─ AGENTS.md                           本文件的英文版
├─ AGENTS.zh-CN.md                     本文件
├─ Log.txt                             [global] 事务日志（见 3.7）
├─ Config/
│   ├─ custom_config.json              [global] 持久化用户配置（见 3.3）
│   └─ Init_Data.json                  [global] 重置 Data.json 用的模板（见 7.5）
├─ Sessions/
│   └─ <sessionID>/                    每个 DSH 会话一个文件夹（见 3.0.4）
│       ├─ Notes/
│       │   └─ Note.txt                [session] 核心记忆（见 3.1）
│       ├─ Temporary/
│       │   ├─ Note_Preview.txt        [session] 待执行的修改 DSL（见 3.2）
│       │   ├─ Note_WaitingHITL.txt    [session] HITL 等待文件（见 3.8）
│       │   └─ Data.json               [session] 事务状态（见 3.4）
│       └─ Note_Historical_Changes/    [session] 归档（见 3.6）
│           ├─ YYYY-MM-DD.txt          正常路径下完成的 Note_Preview.txt
│           ├─ YYYY-MM-DD-1.txt ...    同日冲突后缀
│           └─ HITL/
│               └─ Note_YYYY-MM-DD.txt.bak       永久 Note.txt 备份（见 3.5）
│                   Note_YYYY-MM-DD_1.txt.bak ...  同日后缀
├─ src/                                源码（命名见 3.0.2）
└─ Old/                                参考存档，仅存在于仓库
    ├─ OLD_src/
    └─ OLD_scripts/
```

除标注 `[global]` 外，本文中的路径都相对于会话文件夹 `R/Sessions/<sessionID>/`（如 `Notes/Note.txt`、`Temporary/...`）；全局文件写成从 `R` 起的路径（如 `Config/custom_config.json`、`Log.txt`）。

`Old/` 只存在于仓库，运行时不需要。此前扁平的目录布局（单数据目录、所有文件堆在根下）、旧根目录的 `Note_Preview.txt`、`Note_WaitingPR.txt`、`Note_Change/`、`.note-consolidate-state.json` 与 `Snapshots/` 均被上述结构取代。

### 3.0.1 根目录解析

- 运行时根目录 `R` 由环境变量 `LPMS_HOME` 决定；未设置时使用 `os.homedir()/LPMS`（该兜底是刻意保留的）。
- `Config/custom_config.json#paths` 可以覆盖相对路径：全局键（`log`、`initData`、`sessionsDir`）相对 `R`；会话键（`note`、`preview`、`waitingHitl`、`data`、`historicalDir`、`hitlBackupDir`）相对会话文件夹；`config` 固定，不可覆盖。任何路径都不能移动 `R` 或越出它所在的基准目录。
- 代码中不得出现绝对路径。

### 3.0.2 源码布局（命名）

`src/` 存放新实现；旧代码归档在 `Old/` 下（见 3.0.3）。计划中的源文件：

| 文件 | 职责 |
|---|---|
| `index.ts` | DSH 插件入口：注册工具 / 命令 / 侧边栏页面，装配服务 |
| `dispatcher.ts` | Dispatcher：校验调用参数、读取 TSt、派发各层 |
| `check.ts` | Check 层 |
| `merge.ts` | Merge 层 |
| `archive.ts` | Archive 层 |
| `record.ts` | Record 层 |
| `reset.ts` | Reset 层 |
| `hitl_check.ts` | HITL Check 层 |
| `hitl_archive.ts` | HITL Archive 层 |
| `resume.ts` | Resume 操作 |
| `state.ts` | `Temporary/Data.json` 读写（按字段权限） |
| `config.ts` | `Config/custom_config.json` 访问、根/会话路径解析、sessionID 校验 |
| `session.ts` | 会话文件夹路径 / 存在性、`/lpms-new` 操作 |
| `note.ts` | `Note.txt` 解析/序列化、分区映射 |
| `plan.ts` | Check 与 Merge 共用的纯合并规划（块规则、容量、合并后的文档） |
| `dsl.ts` | `Note_Preview.txt` 的 DSL 解析 |
| `similarity.ts` | 归一化模糊匹配 |
| `text.ts` | 归一化 / 字数统计 |
| `hitl.ts` | HITL 入口：Note.txt 备份 + `Note_WaitingHITL.txt` 头部/预览 |
| `time.ts` | 归档与备份文件名用的本地日期/时间格式化 |
| `wording.ts` | 从 `custom_config.json` 读取文案 |
| `log.ts` | `Log.txt`（全局）写入 |
| `ui-routes.ts` | 侧边栏页面用的宿主 JSON 端点（`/lpms/api/*`） |
| `schedule.ts` | 通过 DSH `schedule` 服务管理 LPMS 每日任务（创建/列出/删除/提示词同步） |
| `client/` | 右侧边栏页面的浏览器端（DSH 客户端插件；`client/index.js`） |

### 3.0.3 旧代码归档

上一版的 `src/` 与 `scripts/` 被移动到（不是复制到）：

```
Old/OLD_src/
Old/OLD_scripts/
```

它们仅作参考，不再维护。

### 3.0.4 会话隔离

- 每个 DSH 会话各有一个文件夹 `R/Sessions/<sessionID>/`。会话级文件（`Notes/Note.txt`、`Temporary/*`、`Note_Historical_Changes/*`）都在它里面；`Config/*` 与 `Log.txt` 保持全局。
- `sessionID` 就是 DSH 的会话身份（调用方 agent 的 id）：工具调用取工具执行时的 agent，`/lpms-*` 命令取命令调用时的 agent，上下文注入取提示词组装时的 agent。
- 子代理有自己的 sessionID，因此有自己的文件夹；它的写入只落在自己的会话里。
- 调用数据把 `sessionID` 传给 Dispatcher，并贯穿每一层。它不写进 `Temporary/Data.json`（目录路径已蕴含）。
- 缺失或非法的 sessionID 拒绝调用。合法 id 须匹配 `[A-Za-z0-9][A-Za-z0-9._-]{0,127}`，不含 `..`，不以点结尾。
- 会话文件夹按需（懒）创建：
  - `/lpms-new` 为当前会话创建骨架：`Notes/Note.txt`（空）、`Temporary/Note_Preview.txt`（空）、`Temporary/Note_WaitingHITL.txt`（空）、`Temporary/Data.json`（来自 `Config/Init_Data.json`）、`Note_Historical_Changes/` 与 `Note_Historical_Changes/HITL/`。
  - `note_submit` 在派发前自动为调用方会话执行同样的创建。
  - `note_view` 与上下文注入只读，绝不创建文件夹或文件。
  - `/lpms-resume` 在没有会话文件夹时报告 done 且不做任何改动。
  - `Log.txt`（全局）在第一次操作时创建为空文件。

### 3.1 Note.txt

核心记忆文件。

要求：

- UTF-8 编码。
- 纯文本格式。
- 分区使用 `####` 标题格式。
- 可配置的字数上限。
- 默认上限：1500 字。
- 不要为整份记忆内容引入严格的结构化解析器；Note.txt 主要是自然语言记忆。

上下文注入：`Notes/Note.txt` 的当前内容会作为系统提示词段注入每轮对话（既有行为，保留）。注入绝不能拖垮一次对话：文件缺失或格式异常时不注入该段。注入路径上不做严格校验。

侧边栏编辑器是唯一的人类写入通路；使用它时事务处于 HITL（TSt = 100，见第 8 节）。

### 3.2 Note_Preview.txt

存放执行前的记忆修改提案。

内容为修改 DSL 与对应的 Reason。

文件不存在时由 `note_submit` 创建。Reset 层把它的内容清空为空文件（见 7.5）。

#### DSL

每个块字段顺序固定；一份预览可含多个块；all-or-nothing：

```
#!!!<分区名>                   （增分区忽略此字段）
@///<类型>                     增加 | 重写 | 覆盖 | 增分区（含旧别名）
&\\\<原记忆>                   仅重写使用
<---Reason:<理由>
$???<内容>                     新记忆；增分区时为新分区名
```

- `增加`：目标分区必须存在；在末尾追加一行记忆（`- ` + 内容）。
- `重写`：目标分区必须存在；`old` 必须与已有某一行在 >= `threshold`（默认 0.95）下匹配且只匹配到一条，然后替换那一行。
- `覆盖`：目标分区必须存在；替换该分区的全部内容。Check 校验它并计入 `maxChars`；转 HITL 由 Merge 层执行（见 7.2）。
- `增分区`：`$???` 是新分区名；不使用 `&\\\`；`#!!!` 会被解析但不参与判断；新分区追加在最后一个分区之后（`Note.txt` 为空时即第一个）。名字不得已存在，同一份提交里不得重复。
- `增加` / `重写` / `覆盖` 只能指向已有分区；新分区只能由 `增分区` 创建。
- 重复/歧义的重写（有两行达到阈值，或两个块指向同一行）属于 Check 校验失败。
- 容量：整份序列化 `Note.txt` 的非空白码点数（含 `####` 标题）不得超过 `maxChars`；覆盖内容照常计入。

### 3.3 配置 JSON

`Config/custom_config.json` —— 存放持久化用户配置，包括全部文案（默认文案必须来自配置，而不是代码）。

它在事务重置时必须保持不覆盖。

当前插件读取的顶层字段：

- `maxChars`（默认 1500）：序列化后 `Note.txt` 的容量上限。
- `retryLimit`（默认 3）、`threshold`（默认 0.95）。
- `injectionPrompt`：把 `Note.txt` 注入系统提示词时使用的模板；必须包含 `{text}`。
- `memoryTaskPrompt`：LPMS 每日定时任务注入会话的提示词；必须非空。
- `paths`：路径覆盖（见 3.0.1）。
- `wording`：面向模型的文案。

侧边栏的“设置”卡片通过宿主配置端点（`POST /lpms/api/config`）编辑 `maxChars`、`injectionPrompt`、`memoryTaskPrompt`；文件里其余已有键保持不变。保存后无需重启，下一次注入 / 事务即生效。其余 schema 仍是 **TBD**（等结构化文案文档）。

面向模型的 DSL 语法说明在 `wording.tools.note_submit`（启动时注册为 `note_submit` 的工具描述）与 `wording.toolParams.note_submit.text`，故意不交给侧边栏编辑；修改后需要重载插件才生效。`injectionPrompt`、`memoryTaskPrompt` 与 `wording` 下的默认条目都是中文占位。`memoryTaskPrompt` 只是触发/复盘提示词，不重复 DSL 规则。

### 3.4 临时数据 JSON

`Temporary/Data.json` —— 存放事务状态与临时执行信息。

至少包括：

- `TSt`。
- 哈希信息。
- `retry` —— 重试计数器。
- `hitlReason` —— 进入 HITL 的原因：`overwrite` | `retry_limit` | `hash_mismatch`（由转 TSt = 100 的那层写入；模板重置后清掉）。
- 必要的中间事务数据。

**TBD**：确切 schema 待确认。

所有脚本必须使用一致的字段名与类型。

### 3.5 备份

`Note_Historical_Changes/HITL/Note_YYYY-MM-DD.txt.bak` 是永久的 `Note.txt` 备份，在事务进入 HITL（8.1）时写入。

- 同日冲突：`Note_YYYY-MM-DD_1.txt.bak`、`Note_YYYY-MM-DD_2.txt.bak`……
- 备份必须永久保留。
- Reset 层不得删除它。
- 它用于 HITL 修改非法时的回滚，以及用户在后悔手动改动时恢复。
- 不要把它当作临时事务文件。

### 3.6 归档

`Note_Historical_Changes/` 存放已完成的事务记录。

- 正常路径：`YYYY-MM-DD.txt` 保存该事务的 `Note_Preview.txt` 原文（DSL 请求），不是 `Note.txt` 的副本。
- HITL 路径：HITL Archive 层（TSt 101 → 102）把 `Note_WaitingHITL.txt` 归档为 `YYYY-MM-DD.txt`，并把原文件清空为 0 字节。
- 同日冲突：`YYYY-MM-DD-1.txt`、`YYYY-MM-DD-2.txt`……绝不覆盖已有记录。

归档必须与事务日志分开。

### 3.7 Log.txt

`Log.txt`（全局，位于 `R`）记录事务的提交、执行、完成以及相关恢复事件，用于追溯事务历史。所有会话共享它。

不需要 Request-ID 或 ID 计数器。

格式：JSON Lines，每个事件追写一行。当前字段（暂定，等规格文档）：

- 完成事务：`{ "time", "session", "event": "completed", "via": "normal" | "hitl", "retry", "hash", "hitlReason"? }`
- 放弃事务：`{ "time", "session", "event": "iresume", "TSt", "retry" }`

### 3.8 Note_WaitingHITL.txt

`Temporary/Note_WaitingHITL.txt` 是 `Note_WaitingPR.txt` 的改名版本：等待人工介入的待处理请求。改名与移位是仅有的变化，逻辑不变（头部若干行 + DSL 原文）。HITL 期间它显示在侧边栏。HITL 链路完成（8.4）后其内容归档为 `Note_Historical_Changes/YYYY-MM-DD.txt`，文件被清空为 0 字节（不删除）。

## 4. 调用协议

### 4.0 Harness 交互面

- 暴露给 Harness 的工具：`note_view`（只读，任何事务状态下都可用）、`note_submit`（模型发起的修改）、`note_human_submit`（侧边栏中的人类修改）。
- 命令：`/lpms-new`（为当前会话创建文件夹，见 3.0.4）与 `/lpms-resume`（见第 9 节）。
- 右侧边栏页面（DSH 客户端插件，使用 `ctx.sidebarRightTabs` / `ctx.sidebarRight`；浏览器端在 `client/index.js`）：
  - 客户端注册一个右侧边栏标签类型（kind 为 `lpms`）与一个 guide 入口，body 以同一 id 挂在 `sidebar.right.pane.tab` 下。
  - 每 2 秒轮询 `GET /lpms/api/state?sessionID=<id>`。宿主路由在 `ui-routes.ts`，存在 Host WebServer 时注册。
  - 正常情况下 `Note.txt` 可读，每次轮询都会刷新（事务完成后状态稳定即可见）。
  - TSt = 100 时 `Note.txt` 可编辑，并显示 `Note_WaitingHITL.txt`；保存会 `POST /lpms/api/submit`（`{ sessionID, note }`），宿主写入 `Note.txt` 并以调用参数 `note_human_submit` 唤起 Dispatcher。写盘前服务端会再检查一次 TSt = 100。
  - 状态/通知在侧边栏中显示（页内 banner 与提示行）。
  - “设置”卡片编辑 `custom_config.json` 的三个全局字段：`maxChars`（留空 = 1500；必须严格大于当前会话 `Note.txt` 字数 + 1）、`injectionPrompt`（必须包含 `{text}`）、`memoryTaskPrompt`（非空）。保存走 `POST /lpms/api/config`；宿主保留其它配置键，并让注入缓存立即失效。
  - “定时任务”卡片通过 DSH `schedule` 服务列出 / 新增 / 删除当前会话的每日任务（`POST /lpms/api/schedules`、`POST /lpms/api/schedules/delete`）。只支持每日 `HH:MM`。任务标题为 `LPMS memory HH:MM`；只有标题以 `LPMS memory` 开头的任务才会被列出或删除，不影响其它 DSH 提醒。新任务的提示词取 `custom_config.json#memoryTaskPrompt`；修改该提示词会同步更新所有活跃的 LPMS 任务。同时支持旧版按会话绑定的 API 与新版 Host 任务 API（`timing`/`target`、`edit`），运行时自动选择。
  - 状态轮询失败会自动重试一次；连接错误提示会在下一次成功轮询后自动消失。
- 停止协议：`note_submit` 在重试次数未达上限时被拒，会返回诊断信息，模型可以修正后重试。任何对应 `TSt = 100` 的结果（重试上限、`覆盖`、哈希不一致，或已有事务进行中/等待人工处理时再次请求）都必须命令模型停止：不再调用任何工具，把报错反馈给用户，并结束本轮回复。该指令由 `wording.messages` 承载，并同时出现在 `note_submit` 工具说明、`injectionPrompt` 与 `memoryTaskPrompt` 的默认值中；默认消息均为中文占位。
- Dispatcher 校验调用参数：只能是 `note_submit`、`Mission`、`note_human_submit` 之一。
- 一次 Harness 工具调用会在进程内同步跑完整条链并返回结果；面向模型的文案从 `custom_config.json` 读取。

Dispatcher 接受两类来源的调用。

### 4.1 Harness 调用

可识别的标识符：

- `note_submit`
- `note_human_submit`

`note_submit` 表示新的、由模型请求的记忆修改。

`note_human_submit` 表示人类提交的修改。

`note_view` 仍是只读工具，在任何事务状态下都可用。

### 4.2 子脚本调用

可识别的标识符：

- `Mission`

`Mission` 表示子脚本完成了自己负责的阶段，请求 Dispatcher 继续当前事务。

子脚本以**进程内**方式调用 Dispatcher：导入其函数并传入调用参数。

### 4.3 调用校验

Dispatcher 必须识别调用来源与标识符。

它还必须读取当前 TSt。

调用标识符不替代事务状态。

下一步执行哪个阶段由“调用类型 + 事务状态”的组合决定。

非法组合必须拒绝。

Dispatcher 通过调用参数区分 `note_submit` 与 `Mission`。`note_submit` 只在 TSt = 0 时接受；`Mission` 调用可能到达于 TSt = 0（例如 Check 层失败后），由 Mission 路径处理，不当作新的提交。

### 4.4 Resume 调用

resume 操作由 `/lpms-resume` 命令触发（见第 9 节）。

## 5. Dispatcher 职责

Dispatcher 是中央协调者。

它必须：

- 识别调用来源并校验调用参数。
- 读取临时数据 JSON。
- 读取当前 TSt。
- 决定下一步操作。
- 派发对应的独立脚本。
- 处理等待状态。
- 在 Reset 层结束后停止派发。

Dispatcher 不得实现 Check、Merge、Archive、HITL 各层的内部业务逻辑。

## 6. 事务状态定义

TSt 即 TaskState。

它持久化在临时数据 JSON 中。

| TSt | 含义 |
|---|---|
| 0 | 空闲 |
| 1 | 已提交预览 |
| 2 | Check 层完成 |
| 3 | Merge 层完成 |
| 4 | Archive 完成 |
| 5 | Record 层完成 |
| 100 | 等待人工介入 |
| 101 | 人类修改通过校验 |
| 102 | HITL 归档完成 |

### 6.1 正常事务

预期状态序列：

`0 → 1 → 2 → 3 → 4 → 5 → 0`

执行：

- TSt 0：接受新的 note_submit。
- TSt 1：派发 Check 层。
- TSt 2：派发 Merge 层。
- TSt 3：派发 Archive 层。
- TSt 4：派发 Record 层。
- TSt 5：派发 Reset 层。

Reset 层把 TSt 恢复为 0 并终止执行周期。

只有在 TSt 等于 0 时才接受新的 note_submit。

其他状态必须拒绝新的 note_submit 请求。

重试路径：Check 层校验失败时把 `retry` 加一；未达上限则把 TSt 设回 0 并以 `Mission` 参数唤起 Dispatcher（不视为新提交），模型可以再次用 `note_submit` 重试；达到上限则写 `hitlReason = "retry_limit"`、把 TSt 置为 100 并唤起 Dispatcher。Check 层不会自动重跑。

### 6.2 HITL 事务

预期状态序列：

`100 → 101 → 102 → 5 → 0`

HITL 路径在 Record 层重新汇入正常事务。

## 7. 功能脚本要求

每个功能脚本必须具有：

- 明确的输入状态。
- 明确的职责。
- 明确的成功输出状态。
- 明确的失败行为。
- 只能访问其职责所需的 JSON 字段。

### 7.1 Check 层

输入：

- TSt = 1

职责：

- 读取 Note_Preview.txt。
- 校验修改 DSL。
- 校验分区标题。
- 校验内容提取。
- 检查重复或冲突的内容。
- 检查记忆容量。
- 读取 Note.txt 并计算其哈希。
- 把计算出的哈希写入临时数据 JSON。

该层不得修改 Note.txt。覆盖块在这里被校验并计入容量；覆盖转 HITL 在 Merge 层发生。

成功时：

- TSt = 2

校验失败时：

- `retry` 计数器加一。
- 若 `retry < retryLimit`：把 TSt 设回 0，并以 `Mission` 唤起 Dispatcher。
- 若 `retry >= retryLimit`：报告 Try too much，写 `hitlReason = "retry_limit"`，把 TSt 置为 100，并以 `Mission` 唤起 Dispatcher。
- 默认重试上限：3。
- 拒绝明细会回给模型；外层与 Try too much 文案来自 `wording.messages.check_failed` / `wording.messages.try_too_much`。

### 7.2 Merge 层

输入：

- TSt = 2

职责：

- 读取 Check 层存储的哈希。
- 重新读取 Note.txt。
- 计算当前哈希。
- 比对两个哈希。
- 不一致则拒绝合并。
- 一致则执行请求的记忆修改。

支持的操作（与 Check 层同一套规划规则，见 3.2）：

- 覆盖（Overwrite，→ HITL，绝不写入）。
- 重写（Rewrite）。
- 增加（Add）。
- 增分区（新增分区）。

合并成功时：

- TSt = 3

哈希不一致时：

- 不修改 Note.txt。
- 写 `hitlReason = "hash_mismatch"`。
- TSt = 100（HITL）。

覆盖：

- 只要提交里含任何「覆盖」块，就绝不合并。
- 不修改 Note.txt；写 `hitlReason = "overwrite"`，TSt = 100（HITL）。

Merge 层必须保证其输出符合支持的记忆格式与字数上限。

### 7.3 Archive 层

输入：

- TSt = 3

职责：

- 归档已完成的 Note_Preview.txt。
- 保留追溯历史所需的预览信息。

成功时：

- TSt = 4

归档命名与同日冲突策略见 3.6。不得静默覆盖历史记录。

### 7.4 Record 层

接受的输入状态：

- TSt = 4
- TSt = 102

职责：

- 把已完成的事务信息写入 `Log.txt`（追加一行 JSON，见 3.7）。
- 记录相关事务细节。
- 记录事务完成。

成功时：

- TSt = 5

### 7.5 Reset 层

输入：

- TSt = 5

职责：

- 重置事务相关的文件与变量。
- 把 `Temporary/Note_Preview.txt` 清空为空文件（文件不存在时由 `note_submit` 负责创建）。
- 把 `Temporary/Note_WaitingHITL.txt` 清空为空文件。
- 清空临时哈希信息。
- 重置其它临时事务信息，包括 `retry`。
- 用模板 `Config/Init_Data.json` 覆盖 `Temporary/Data.json`（整文件拷贝）。
- 保证结果 TSt 等于 0。

重要：

- 不覆盖配置 JSON。
- 不删除永久的 Note.txt 备份。
- 不删除归档与事务日志。
- 重置完成后不再唤起 Dispatcher。

Reset 层是正常事务周期的终点。

## 8. HITL 要求

### 8.1 进入 HITL

当：

- TSt = 100

Dispatcher 必须：

- 暂停正常的自动事务处理。
- 把 Note.txt 备份到 `Note_Historical_Changes/HITL/Note_YYYY-MM-DD.txt.bak`（同日后缀 `_1`、`_2`……）。
- 写 `Temporary/Note_WaitingHITL.txt` = `wording.hitl.waitingHeader`（占位 `{time}`、`{reason}`）+ `Note_Preview.txt`，但仅在该文件当前为空时才写：已经在等待的事务不会再次备份或覆盖。
- 在侧边栏通知用户。
- 等待有效的人类提交。

等待 HITL 期间系统不得接受新的 note_submit。

### 8.2 人类提交

人类提交的标识是：

- `note_human_submit`

它只在以下条件被接受：

- TSt = 100

人类在右侧边栏页面编辑 `Note.txt`；保存时以 `note_human_submit` 唤起 Dispatcher。Dispatcher 随后调用 HITL Check 层。

### 8.3 HITL Check 层

HITL Check 层的职责比普通 Check 层更简单。

它只检查 Note.txt 是否符合要求的记忆格式 —— 与普通 Check 层用同一套 `NoteFormatError` 规则（空文件合法；首个分区标题前有内容、标题没有名称、分区名重复都算非法）。

它不重复普通 Check 层的 DSL 校验与修改分析。

校验失败时：

- 从最新的 HITL 备份（按修改时间最新的 `Note_Historical_Changes/HITL/Note_YYYY-MM-DD*.txt.bak`）恢复 Note.txt。
- 保持 TSt 为 100。
- 通过 Mission 唤起 Dispatcher。
- 回到等待状态。

校验成功时：

- 把 TSt 置为 101。
- 通过 Mission 唤起 Dispatcher。

### 8.4 HITL Archive 层

输入：

- TSt = 101

职责：

- 归档人类批准的记忆修改（`Note_WaitingHITL.txt` → `Note_Historical_Changes/YYYY-MM-DD.txt`，同日后缀见 3.6）。
- 保留相关的归档信息。

成功时：

- TSt = 102
- 通过 Mission 唤起 Dispatcher。

Dispatcher 随后派发 Record 层。原 `Note_WaitingHITL.txt` 由 HITL Archive 层清空为 0 字节。

### 8.5 HITL 备份保留

Note.txt 的备份是永久的。

Reset 层绝不能删除它。

备份必须可用于人工恢复与后悔回滚。

## 9. Resume 操作

`resume` 是显式的、由用户授权的“放弃当前事务”操作。

它不是常规的重试或自动恢复机制。

触发方式：`/lpms-resume` 命令。

该命令在任何 TSt 下都可用；TSt = 0 时，或当前会话尚未创建文件夹时，仅报告 done，不做任何改动（也不会创建文件夹）。

被触发时：

- 在 `Log.txt` 记录一条 `iresume` 事件（JSON 行，见 3.7）。
- 信任用户放弃当前事务的决定。
- 直接进入 Reset 层。
- 重置临时事务文件与变量。
- 用 `Config/Init_Data.json` 恢复临时数据 JSON。

该操作不得试图继续被放弃的事务。

永久的 Note.txt 备份必须保持不动。

## 10. JSON 通信规则

系统使用两个 JSON 文件。

配置 JSON（`Config/custom_config.json`）：

- 持久化配置。
- 功能脚本在正常事务处理期间不得重置或覆盖它。

临时数据 JSON（`Temporary/Data.json`）：

- 事务状态与中间数据。
- 功能脚本只能修改自己负责的字段。
- 不允许无关脚本整文件覆盖临时数据 JSON。
- Reset 层是指定的、负责用 `Config/Init_Data.json` 恢复完整临时数据 JSON 的组件。

所有脚本必须使用一致的字段名与数据类型。

## 11. 错误处理

实现必须处理预期内的错误，而不引入多余的恢复框架。

例如：

- 非法的调用标识符。
- 非法的事务状态。
- 缺少必需文件。
- 非法 DSL。
- 超出字数上限。
- 哈希不一致。
- 归档操作失败。
- JSON 读写失败。
- HITL 校验失败。

当某个脚本负责的操作失败时，不得报告成功或推进 TSt。

失败行为应保留足够的事务信息，以便 Dispatcher 与用户决定下一步。

不要静默重置未完成的事务。

## 12. 编码与文件处理

统一使用 UTF-8。

项目管理的文件优先使用相对路径。

可配置的路径放在配置 JSON 中。

使用前校验必需文件是否存在。

避免不必要的文件格式转换。

## 13. 实现与测试要求

渐进实现。

不要试图在单个大脚本里构建所有模块。

推荐的实现顺序：

1. 配置与临时数据 JSON。
2. Dispatcher 与调用识别。
3. Check 层。
4. Merge 层。
5. Archive 层。
6. Record 层。
7. Reset 层。
8. HITL Check 层。
9. HITL Archive 层。
10. Resume 操作。
11. 集成测试。

测试以下场景：

- 完成一次正常事务。
- TSt 非 0 时的新提交。
- 非法 DSL。
- 超出重试上限。
- 哈希不一致 → HITL。
- 记忆合并成功。
- 归档与记录成功。
- HITL 校验失败与备份恢复。
- HITL 校验成功。
- 在未完成的事务中执行 resume。
- 临时 JSON 重置。
- 配置 JSON 未被覆盖。
- 永久备份保留。
- 脚本意外终止。

在用真实记忆文件之前，先在隔离环境中测试。

## 14. 范围限制

不要自行引入：

- Request-ID 或 IDcnt。
- 任务队列。
- 数据库存储。
- 自动午夜清理。
- 注入上下文时对 Note.txt 的严格校验。
- 多余的哈希校验。
- 自动删除永久备份。
- 子脚本之间直接调用。
- 未经批准的新增事务状态。

如果确实需要新需求，请说明：

- 它解决什么具体问题。
- 为什么现有架构无法处理。
- 它带来什么额外复杂度。

修改架构前先等待批准。

## 15. 最终原则

按规格实现设计。

不要把工程上的“齐全”与功能数量混为一谈。

目标是轻量、可理解、可维护的记忆保全系统。

不要仅仅因为“可以做”就增加复杂度。

## 16. 待定事项

下列事项刻意留空。不要靠猜测实现它们。

1. `Temporary/Data.json` 的 schema：除 `TSt`、哈希、`retry` 之外的确切字段。（等规格文档）
2. `Log.txt` 的行格式目前是暂定（见 3.7），等规格文档。
3. `Config/custom_config.json` 的 schema，包括全部文案。（等）
4. 3.0.2 中的 `src/` 文件清单是已确认的命名方向；模块边界可在实现中细化。
