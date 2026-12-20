# Agent Instructions — DSH-LPMS

Scope: this repository is the open-source LPMS development copy. The running personal installation and its data are out of scope and must never be modified from here.

Companion documents: `README.md` (English; Chinese counterpart: `README.zh-CN.md`) explains the product, this file records the implementation contract. `AGENTS.zh-CN.md` is the Chinese counterpart of this file.

Points marked **TBD** are still open. Do not invent a mechanism for a TBD — ask first.

## 1. Project Objective

Implement DSH-LPMS (DeepSeek Harness - LLM Preservation Memory System).

DSH-LPMS is a lightweight, file-based core memory preservation system.

The implementation must follow the architecture and design decisions described in README.md and this document.

The primary goal is to implement the specified system faithfully, not to redesign it.

## 2. Mandatory Engineering Principles

### 2.1 Do Not Overengineer

Do not introduce functionality without a concrete requirement.

In particular, do not independently add:

- Request-ID systems.
- ID counters.
- Task queues.
- Databases.
- Complex transaction managers.
- Unnecessary snapshot systems.
- Redundant Hash validation.
- Unnecessary Dry Run mechanisms.
- Additional recovery layers.
- Complex locking mechanisms without a demonstrated concurrency requirement.

The project intentionally uses a single persistent transaction state to control execution.

A simpler implementation is preferred when it satisfies the required behavior.

### 2.2 Strict Functional Separation

The system must use independent functional scripts.

The Dispatcher is responsible for coordinating execution.

Child scripts must not invoke other child scripts directly.

Child scripts may only modify the JSON fields they are responsible for.

The Dispatcher is the only component allowed to dispatch child scripts.

### 2.3 Preserve Existing Design Decisions

Do not silently change:

- Transaction state meanings.
- Invocation identifiers.
- HITL behavior.
- Resume semantics.
- JSON responsibilities.
- Backup retention behavior.
- The normal transaction execution order.

If a requirement is unclear, document the ambiguity instead of inventing a new mechanism.

### 2.4 Retained Core Behaviors

These behaviors carry over from the previous implementation and must survive the rewrite unless explicitly re-decided:

- **Read-only primary memory** for the model: it has no direct write path to `Notes/Note.txt`. Only the Merge Layer (normal path) or the human (HITL, via the sidebar editor) writes it.
- **Usage DSL**: the modification DSL used by `note_submit` / `Temporary/Note_Preview.txt` is kept; its types are 增加 / 重写 / 覆盖 / 增分区 (see 3.2). `Note_Preview.txt` carries the DSL plus Reason.
- **Section mapping**: sections are detected by `####name:` headers, scanned top-to-bottom, and mapped to 1-based integer IDs internally; logic works on those IDs, not on the names.
- **Fuzzy matching**: rewrite instructions match an existing memory line at >= 95% similarity after normalization (NFKC, strip whitespace and punctuation, case-fold; score = max(normalized Levenshtein, Dice on character bigrams)).
- **Overwrite (覆盖) requests** always go to HITL; they are never merged automatically. The HITL transfer for an overwrite is performed by the Merge Layer.
- **Retry limit**: validation failures may be retried up to the configured limit (default 3). The retry counter is a dedicated field `retry` in `Temporary/Data.json`. Reaching the limit (`retry >= limit`) moves the transaction to HITL with `hitlReason = "retry_limit"`.
- **Hash validation**: the Check Layer hashes `Note.txt`; the Merge Layer re-reads and compares before writing. A mismatch moves the transaction to HITL with `hitlReason = "hash_mismatch"`.
- **Archive must never silently overwrite** an existing historical record.
- **No Note.txt snapshot file**: the old `Note.snapshot.txt` concept is gone. `Note.txt` safety comes from the permanent HITL backup (see 3.5).
- **Tools**: `note_view` (read-only) and `note_submit` keep their names; `note_human_submit` is new (see section 4).

## 3. File Responsibilities and Project Layout

### 3.0 Project Layout

All project-managed files live under the LPMS runtime root `R` (see 3.0.1). Paths are the canonical spelling; absolute path constants are forbidden in code. Two scope kinds exist:

- **[global]** — directly under `R`.
- **[session]** — under the session folder `R/Sessions/<sessionID>/` (see 3.0.4).

```
R/
├─ package.json                        name: "dsh-lpms"
├─ README.md
├─ AGENTS.md                           this file (English)
├─ AGENTS.zh-CN.md                     Chinese counterpart
├─ Log.txt                             [global] transaction log (see 3.7)
├─ Config/
│   ├─ custom_config.json              [global] persistent user configuration (see 3.3)
│   └─ Init_Data.json                  [global] template used to reset Data.json (see 7.5)
├─ Sessions/
│   └─ <sessionID>/                    one folder per DSH session (see 3.0.4)
│       ├─ Notes/
│       │   └─ Note.txt                [session] core memory (see 3.1)
│       ├─ Temporary/
│       │   ├─ Note_Preview.txt        [session] pending modification DSL (see 3.2)
│       │   ├─ Note_WaitingHITL.txt    [session] HITL waiting file (see 3.8)
│       │   └─ Data.json               [session] transaction state (see 3.4)
│       └─ Note_Historical_Changes/    [session] archive (see 3.6)
│           ├─ YYYY-MM-DD.txt          completed Note_Preview.txt (normal path)
│           ├─ YYYY-MM-DD-1.txt ...    same-day collision suffix
│           └─ HITL/
│               └─ Note_YYYY-MM-DD.txt.bak       permanent Note.txt backup (see 3.5)
│                   Note_YYYY-MM-DD_1.txt.bak ...  same-day suffix
├─ src/                                source files (naming in 3.0.2)
└─ Old/                                reference archive, repository only
    ├─ OLD_src/
    └─ OLD_scripts/
```

Unless marked `[global]`, paths in this document are relative to the session folder `R/Sessions/<sessionID>/` (e.g. `Notes/Note.txt`, `Temporary/...`); global files are written with their path from `R` (e.g. `Config/custom_config.json`, `Log.txt`).

`Old/` exists only in the repository; it is not needed at runtime. The previous flat layout (a single data directory with everything at its root), the old root-level `Note_Preview.txt`, `Note_WaitingPR.txt`, `Note_Change/`, `.note-consolidate-state.json` and `Snapshots/` are superseded by the above.

### 3.0.1 Root Resolution

- The runtime root `R` is resolved from the environment variable `LPMS_HOME`; if it is absent, `os.homedir()/LPMS` (the fallback is kept on purpose).
- `Config/custom_config.json#paths` may override relative paths. Global keys (`log`, `initData`, `sessionsDir`) are relative to `R`; session keys (`note`, `preview`, `waitingHitl`, `data`, `historicalDir`, `hitlBackupDir`) are relative to the session folder. `config` is fixed and cannot be overridden. A path may never move `R` or escape its base.
- No absolute path may be hard-coded.

### 3.0.2 Source Layout (naming)

`src/` holds the new implementation; the old code is archived under `Old/` (see 3.0.3). Planned source files:

| File | Responsibility |
|---|---|
| `index.ts` | DSH plugin entry: register tools / command / sidebar page, wire services |
| `dispatcher.ts` | Dispatcher: validate invocation parameter, read TSt, dispatch layers |
| `check.ts` | Check Layer |
| `merge.ts` | Merge Layer |
| `archive.ts` | Archive Layer |
| `record.ts` | Record Layer |
| `reset.ts` | Reset Layer |
| `hitl_check.ts` | HITL Check Layer |
| `hitl_archive.ts` | HITL Archive Layer |
| `resume.ts` | Resume operation |
| `state.ts` | `Temporary/Data.json` read/write (scoped fields) |
| `config.ts` | `Config/custom_config.json` access, root/session path resolution, sessionID validation |
| `session.ts` | session folder paths / existence, the `/lpms-new` operation |
| `note.ts` | `Note.txt` parse/serialize, section mapping |
| `plan.ts` | pure merge planning shared by Check and Merge (block rules, capacity, merged document) |
| `dsl.ts` | DSL parser for `Note_Preview.txt` |
| `similarity.ts` | normalized fuzzy matching |
| `text.ts` | normalization / character counting |
| `hitl.ts` | HITL entry: Note.txt backup + `Note_WaitingHITL.txt` header/preview |
| `time.ts` | local date/time formatting for archive and backup names |
| `wording.ts` | wording loaded from `custom_config.json` |
| `log.ts` | `Log.txt` (global) writer |
| `ui-routes.ts` | Host JSON endpoints for the sidebar page (`/lpms/api/*`) |
| `schedule.ts` | LPMS daily tasks through the DSH `schedule` service (create / list / delete / prompt sync) |
| `client/` | browser side for the right-sidebar page (DSH client plugin; `client/index.js`) |

### 3.0.3 Old Code Archive

The previous `src/` and `scripts/` are moved (not copied) into:

```
Old/OLD_src/
Old/OLD_scripts/
```

They are reference material only and are not maintained.

### 3.0.4 Session Isolation

- Every DSH conversation gets its own folder `R/Sessions/<sessionID>/`. Session-scoped files (`Notes/Note.txt`, `Temporary/*`, `Note_Historical_Changes/*`) live inside it; `Config/*` and `Log.txt` stay global.
- `sessionID` is the DSH session identity: the calling agent's id. Tool calls take it from the tool execution's agent, `/lpms-*` commands from the command invocation's agent, and context injection from the prompt assembly's agent.
- Subagents have their own sessionID and therefore their own folder; their writes stay in their own session.
- The invocation data carries `sessionID` to the Dispatcher and through every layer. It is not stored inside `Temporary/Data.json` (the folder path already implies it).
- Missing or invalid sessionID rejects the call. A valid id matches `[A-Za-z0-9][A-Za-z0-9._-]{0,127}`, contains no `..` and does not end with a dot.
- Session folders are created lazily:
  - `/lpms-new` creates the current session's folder skeleton: `Notes/Note.txt` (empty), `Temporary/Note_Preview.txt` (empty), `Temporary/Note_WaitingHITL.txt` (empty), `Temporary/Data.json` (from `Config/Init_Data.json`), `Note_Historical_Changes/` and `Note_Historical_Changes/HITL/`.
  - `note_submit` performs the same creation automatically for the calling session before dispatching.
  - `note_view` and the context injection are read-only and never create folders or files.
  - `/lpms-resume` in a session without a folder reports done and changes nothing.
  - `Log.txt` (global) is created empty on the first operation.

### 3.1 Note.txt

The central core memory file.

Requirements:

- UTF-8 encoding.
- Plain-text format.
- Section format uses `####`.
- Configurable maximum character count.
- Default maximum: 1500 characters.
- Do not introduce a rigid structured-data parser for the entire memory content.
- Note.txt is primarily natural-language memory.

Context injection: the current content of `Notes/Note.txt` is injected into each conversation as a system-prompt section (existing behavior, kept). Injection must never fail a conversation: a missing or malformed file yields no injected section. Do not run strict validation on the injection path.

The sidebar editor is the only human write path; when it is used the transaction is in HITL (TSt = 100, see section 8).

### 3.2 Note_Preview.txt

Stores proposed memory modifications before execution.

It contains the proposed modification DSL and its associated Reason.

`note_submit` creates the file when it is absent. The Reset Layer clears its contents to an empty file (see 7.5).

#### DSL

Blocks, in fixed order; several blocks per preview; all-or-nothing:

```
#!!!<section name>              (ignored by 增分区)
@///<type>                      增加 | 重写 | 覆盖 | 增分区 (+ legacy aliases)
&\\\<existing memory>           rewrite only
<---Reason:<reason>
$???<content>                   new memory; for 增分区 the new section name
```

- `增加`: the target section must exist; appends one memory line (`- ` + content).
- `重写`: the target section must exist; `old` must match exactly one existing line at >= `threshold` (default 0.95) and is replaced by it.
- `覆盖`: the target section must exist; replaces the section's whole content. Check validates it and counts it for `maxChars`; the HITL transfer is done by the Merge Layer (see 7.2).
- `增分区`: `$???` is the new section name; no `&\\\`; `#!!!` is parsed but not used for validation; the new section is appended after the last section (first when `Note.txt` is empty). The name must not already exist and must not repeat another 增分区 in the same submission.
- `增加` / `重写` / `覆盖` may only target existing sections; new sections are created only by `增分区`.
- Duplicate / ambiguous rewrites (two lines reaching the threshold, or two blocks targeting the same line) are Check validation failures.
- Capacity: non-whitespace code points of the whole serialized `Note.txt` (#### headers included) must not exceed `maxChars`; overwrite content is counted.

### 3.3 Configuration JSON

`Config/custom_config.json` — stores persistent user configuration, including all wording/copy (default text must live in configuration, not in code).

It must not be overwritten during transaction resets.

Top-level fields currently read by the plugin:

- `maxChars` (default 1500): capacity ceiling for the serialized `Note.txt`.
- `retryLimit` (default 3), `threshold` (default 0.95).
- `injectionPrompt`: the template that wraps `Note.txt` in the system prompt; must contain `{text}`.
- `memoryTaskPrompt`: the prompt injected into a session by an LPMS daily scheduled task; must be non-empty.
- `paths`: path overrides (see 3.0.1).
- `wording`: model-facing copy.

The sidebar settings card edits `maxChars`, `injectionPrompt` and `memoryTaskPrompt` through the host config endpoint (`POST /lpms/api/config`); other keys already present in the file are preserved. A change takes effect for the next injection / transaction without restarting the plugin. The rest of the schema is still **TBD** (awaiting the structured wording document).

The model-facing DSL grammar lives in `wording.tools.note_submit` (registered as the `note_submit` tool description at startup) and `wording.toolParams.note_submit.text`. They are intentionally not editable from the sidebar; changing them takes effect only after the plugin is reloaded. The default `injectionPrompt`, `memoryTaskPrompt` and `wording` entries are Chinese placeholders. `memoryTaskPrompt` is a trigger/review prompt and does not repeat the DSL grammar.

### 3.4 Temporary Data JSON

`Temporary/Data.json` — stores transaction state and temporary execution information.

It includes at least:

- `TSt`.
- Hash information.
- `retry` — the retry counter.
- `hitlReason` — why the transaction entered HITL: `overwrite` | `retry_limit` | `hash_mismatch` (written by the layer that transfers to TSt = 100; gone after the template reset).
- Required intermediate transaction data.

**TBD**: the exact schema is to be confirmed.

The exact schema should be defined consistently across all scripts.

### 3.5 Backup

`Note_Historical_Changes/HITL/Note_YYYY-MM-DD.txt.bak` is the permanent `Note.txt` backup, written whenever the transaction enters HITL (8.1).

- Same-day collisions: `Note_YYYY-MM-DD_1.txt.bak`, `Note_YYYY-MM-DD_2.txt.bak`, ...
- The backup must be retained permanently.
- It must not be deleted by the Reset Layer.
- It serves as a rollback source for invalid HITL modifications and a recovery option for users who regret manual memory modifications.
- Do not treat this backup as a temporary transaction file.

### 3.6 Archive

`Note_Historical_Changes/` stores completed memory modification records.

- Normal path: `YYYY-MM-DD.txt` holds the `Note_Preview.txt` text of that transaction (the DSL request), not a copy of `Note.txt`.
- HITL path: the HITL Archive Layer (TSt 101 → 102) archives `Note_WaitingHITL.txt` as `YYYY-MM-DD.txt` and clears the original file to 0 bytes.
- Same-day collisions: `YYYY-MM-DD-1.txt`, `YYYY-MM-DD-2.txt`, ... Never overwrite an existing record.

The archive must remain separate from the transaction log.

### 3.7 Log.txt

`Log.txt` (global, at `R`) records transaction submission, execution, completion, and relevant recovery events. It is used to trace transaction history. It is shared by all sessions.

No Request-ID or ID counter is required.

Format: JSON Lines, one object appended per event. Current fields (provisional, awaiting the specification document):

- completed transaction: `{ "time", "session", "event": "completed", "via": "normal" | "hitl", "retry", "hash", "hitlReason"? }`
- abandoned transaction: `{ "time", "session", "event": "iresume", "TSt", "retry" }`

### 3.8 Note_WaitingHITL.txt

`Temporary/Note_WaitingHITL.txt` is the renamed `Note_WaitingPR.txt`: the pending request awaiting human intervention. Rename and move are the only changes; its logic is unchanged (header lines + DSL text). It is shown in the sidebar during HITL. After the HITL chain completes (8.4) its contents are archived to `Note_Historical_Changes/YYYY-MM-DD.txt` and the file is cleared to an empty (0-byte) file — never deleted.

## 4. Invocation Protocol

### 4.0 Harness Surface

- Tools exposed to the Harness: `note_view` (read-only, allowed in every transaction state), `note_submit` (model-requested modification), `note_human_submit` (human modification from the sidebar).
- Commands: `/lpms-new` (create the current session's folder; see 3.0.4) and `/lpms-resume` (see section 9).
- Right-sidebar page (DSH client plugin using `ctx.sidebarRightTabs` / `ctx.sidebarRight`; browser half in `client/index.js`):
  - The client half registers one right-sidebar tab type (kind `lpms`) with a guide entry, and a body mounted at `sidebar.right.pane.tab` under the same id.
  - It polls `GET /lpms/api/state?sessionID=<id>` every 2 s. The host routes live in `ui-routes.ts` and are registered on the Host WebServer when one exists.
  - `Note.txt` is readable in normal states and refreshed on every poll (so a completed transaction is visible once the state settles).
  - At TSt = 100 `Note.txt` becomes editable and `Note_WaitingHITL.txt` is shown; saving posts `{ sessionID, note }` to `POST /lpms/api/submit`, which writes `Note.txt` and invokes the Dispatcher with `note_human_submit`. The server re-checks TSt = 100 before writing.
  - Status/notifications are shown in the sidebar (an in-page banner and message line).
  - The 设置 (settings) card edits three global fields in `custom_config.json`: `maxChars` (blank = 1500; must be strictly greater than the current session's `Note.txt` character count + 1), `injectionPrompt` (must contain `{text}`) and `memoryTaskPrompt` (non-empty). Saving posts to `POST /lpms/api/config`; the host preserves other config keys and invalidates the injection cache immediately.
  - The 定时任务 (scheduled tasks) card lists, adds and deletes daily tasks for the current session through the DSH `schedule` service (`POST /lpms/api/schedules`, `POST /lpms/api/schedules/delete`). Only daily `HH:MM` times are supported. Tasks are titled `LPMS memory HH:MM`; only tasks whose title starts with `LPMS memory` are listed or deletable, so unrelated DSH reminders are untouched. A new task's prompt is `custom_config.json#memoryTaskPrompt`; changing that prompt updates the prompt of every active LPMS task. Both the legacy Session-bound API and the current Host-task API (`timing`/`target`, `edit`) are supported, selected at runtime.
  - A failed status poll is retried once and a connection-error banner clears on the next successful poll.
- Stop protocol: a `note_submit` rejected while retries remain returns diagnostics and may be retried. Any result that corresponds to `TSt = 100` (retry limit, `覆盖`, hash mismatch, or a request while a transaction is in progress/waiting) must command the model to stop: no further tool calls, report the error to the user, end the turn. The directive lives in `wording.messages` and is repeated in the `note_submit` tool description, `injectionPrompt` and `memoryTaskPrompt` defaults; all default messages are Chinese placeholders.
- The Dispatcher validates the invocation parameter: one of `note_submit`, `Mission`, `note_human_submit`.
- One Harness tool invocation runs the whole chain synchronously in-process and returns the result; model-facing wording is loaded from `custom_config.json`.

The Dispatcher accepts invocations from two sources.

### 4.1 Harness Invocations

Recognized identifiers:

- `note_submit`
- `note_human_submit`

`note_submit` represents a new model-requested memory modification.

`note_human_submit` represents a human-submitted modification.

`note_view` remains a read-only tool and is available in every transaction state.

### 4.2 Child Script Invocations

Recognized identifier:

- `Mission`

`Mission` indicates that a child script has completed its assigned stage and requests the Dispatcher to continue the current transaction.

Child scripts call the Dispatcher **in-process** by importing its function and passing the invocation parameter.

### 4.3 Invocation Validation

The Dispatcher must identify the invocation source and identifier.

It must also read the current TSt.

The invocation identifier does not replace the transaction state.

The next execution stage is determined by the combination of invocation type and transaction state.

Invalid combinations must be rejected.

The Dispatcher distinguishes `note_submit` from `Mission` by the invocation parameter. `note_submit` is accepted only at TSt = 0; a `Mission` invocation may arrive while TSt = 0 (e.g. after a failed Check Layer) and is handled by the Mission path, not as a new submission.

### 4.4 Resume Invocation

The resume operation is triggered by the `/lpms-resume` command (see section 9).

## 5. Dispatcher Responsibilities

The Dispatcher is the central coordinator.

It must:

- Identify the invocation source and validate the invocation parameter.
- Read the temporary data JSON.
- Read the current TSt.
- Determine the appropriate next operation.
- Dispatch the corresponding independent script.
- Handle waiting states.
- Stop dispatching after the Reset Layer finishes.

The Dispatcher must not implement the internal business logic of the Check, Merge, Archive, or HITL layers.

## 6. Transaction State Definitions

TSt means TaskState.

It is stored persistently in the temporary data JSON.

| TSt | Meaning |
|---|---|
| 0 | Idle |
| 1 | Preview submitted |
| 2 | Check Layer completed |
| 3 | Merge Layer completed |
| 4 | Archive completed |
| 5 | Record Layer completed |
| 100 | Waiting for human intervention |
| 101 | Human modification passed validation |
| 102 | HITL archive completed |

### 6.1 Normal Transaction

Expected state sequence:

`0 → 1 → 2 → 3 → 4 → 5 → 0`

Execution:

- TSt 0: Accept a new note_submit.
- TSt 1: Dispatch Check Layer.
- TSt 2: Dispatch Merge Layer.
- TSt 3: Dispatch Archive Layer.
- TSt 4: Dispatch Record Layer.
- TSt 5: Dispatch Reset Layer.

Reset Layer restores TSt to 0 and terminates the execution cycle.

A new note_submit is accepted only when TSt equals 0.

All other states must reject new note_submit requests.

Retry path: when the Check Layer fails validation, it sets TSt back to 0, keeps the retry counter in `Temporary/Data.json.retry`, and invokes the Dispatcher with the `Mission` parameter. The Dispatcher handles this through its Mission path (not as a new submission). The model may retry with another `note_submit` while the retry limit is not exceeded; the Check Layer is not re-run automatically.

### 6.2 HITL Transaction

Expected state sequence:

`100 → 101 → 102 → 5 → 0`

The HITL path rejoins the normal transaction at the Record Layer.

## 7. Functional Script Requirements

Each functional script must have:

- A clearly defined input state.
- A clearly defined responsibility.
- A clearly defined successful output state.
- A clearly defined failure behavior.
- Access only to the JSON fields required for its responsibility.

### 7.1 Check Layer

Input:

- TSt = 1

Responsibilities:

- Read Note_Preview.txt.
- Validate the modification DSL.
- Validate section headings.
- Validate content extraction.
- Check duplicate or conflicting content.
- Check memory capacity.
- Read Note.txt and calculate its Hash.
- Store the calculated Hash in the temporary data JSON.

The layer must not modify Note.txt. Overwrite blocks are validated and counted for capacity here; their HITL transfer happens in the Merge Layer.

On success:

- TSt = 2

On validation failure:

- Increment the `retry` counter.
- If `retry < retryLimit`: set TSt back to 0 and invoke the Dispatcher with `Mission`.
- If `retry >= retryLimit`: report Try too much, set `hitlReason = "retry_limit"`, set TSt to 100 and invoke the Dispatcher with `Mission`.
- Default retry limit: 3.
- The rejection diagnostics are reported to the model; the wrapper and Try too much texts come from `wording.messages.check_failed` / `wording.messages.try_too_much`.

### 7.2 Merge Layer

Input:

- TSt = 2

Responsibilities:

- Read the Hash stored by the Check Layer.
- Read Note.txt again.
- Calculate the current Hash.
- Compare both Hash values.
- Reject merging if the values do not match.
- Perform the requested memory modification if the values match.

Supported operations (same planning rules as the Check Layer, see 3.2):

- Overwrite (→ HITL, never applied).
- Rewrite.
- Add.
- 增分区 (add section).

On successful merging:

- TSt = 3

On Hash mismatch:

- Do not modify Note.txt.
- Set `hitlReason = "hash_mismatch"`.
- Set TSt = 100 (HITL).

Overwrite:

- A submission containing any 覆盖 block is never merged.
- Do not modify Note.txt; set `hitlReason = "overwrite"` and TSt = 100 (HITL).

The Merge Layer must ensure that its output is consistent with the supported memory format and character limit.

### 7.3 Archive Layer

Input:

- TSt = 3

Responsibilities:

- Archive the completed Note_Preview.txt.
- Preserve the original preview information required for historical tracing.

On success:

- TSt = 4

The archive naming and same-day collision policy are defined in 3.6. Do not silently overwrite historical records.

### 7.4 Record Layer

Accepted input states:

- TSt = 4
- TSt = 102

Responsibilities:

- Write the completed transaction information to `Log.txt` (append one JSON line, see 3.7).
- Record relevant transaction details.
- Record the completion of the transaction.

On success:

- TSt = 5

### 7.5 Reset Layer

Input:

- TSt = 5

Responsibilities:

- Reset transaction-related files and variables.
- Clear `Temporary/Note_Preview.txt` to an empty file (`note_submit` is responsible for creating it when absent).
- Clear `Temporary/Note_WaitingHITL.txt` to an empty file.
- Clear temporary Hash information.
- Reset the other temporary transaction information, including `retry`.
- Overwrite `Temporary/Data.json` with the template `Config/Init_Data.json` (whole-file copy).
- Ensure the resulting TSt equals 0.

Important:

- Do not overwrite the Configuration JSON.
- Do not delete the permanent Note.txt backup.
- Do not delete archives or transaction logs.
- Do not invoke the Dispatcher after resetting.

The Reset Layer is the terminal node of the normal transaction cycle.

## 8. HITL Requirements

### 8.1 Entering HITL

When:

- TSt = 100

The Dispatcher must:

- Pause normal automatic transaction processing.
- Back up Note.txt to `Note_Historical_Changes/HITL/Note_YYYY-MM-DD.txt.bak` (same-day suffix `_1`, `_2`, ...).
- Write `Temporary/Note_WaitingHITL.txt` = `wording.hitl.waitingHeader` (placeholders `{time}`, `{reason}`) + `Note_Preview.txt`, but only when the file is currently empty: an already-waiting transaction is not backed up or overwritten again.
- Notify the user in the sidebar.
- Wait for a valid human submission.

The system must not accept a new note_submit while waiting for HITL.

### 8.2 Human Submission

A human submission is identified by:

- `note_human_submit`

It is accepted only when:

- TSt = 100

The human edits `Note.txt` in the right-sidebar page; saving invokes the Dispatcher with `note_human_submit`. The Dispatcher then invokes the HITL Check Layer.

### 8.3 HITL Check Layer

The HITL Check Layer has a simpler responsibility than the normal Check Layer.

It only checks whether Note.txt satisfies the required memory format — the same `NoteFormatError` rules the normal Check Layer applies (empty file is valid; text before the first section header, a header without a name, or a duplicated section name is invalid).

It does not repeat the normal DSL validation and memory modification analysis.

If validation fails:

- Restore Note.txt from the latest HITL backup (the newest `Note_Historical_Changes/HITL/Note_YYYY-MM-DD*.txt.bak` by modification time).
- Keep TSt at 100.
- Invoke the Dispatcher through Mission.
- Return to the waiting state.

If validation succeeds:

- Set TSt to 101.
- Invoke the Dispatcher through Mission.

### 8.4 HITL Archive Layer

Input:

- TSt = 101

Responsibilities:

- Archive the human-approved memory modification (`Note_WaitingHITL.txt` → `Note_Historical_Changes/YYYY-MM-DD.txt`, same-day suffix as 3.6).
- Preserve the relevant archive information.

On success:

- TSt = 102
- Invoke the Dispatcher through Mission.

The Dispatcher then dispatches the Record Layer. The original `Note_WaitingHITL.txt` is cleared to an empty (0-byte) file by the HITL Archive Layer.

### 8.5 HITL Backup Retention

The Note.txt backup is permanent.

The Reset Layer must never delete it.

The backup must remain available for manual recovery and regret rollback.

## 9. Resume Operation

`resume` is an explicit user-authorized transaction abandonment operation.

It is not a conventional retry or automatic recovery mechanism.

Invocation: the `/lpms-resume` command.

The command is available in any TSt. At TSt = 0, or when the current session has no folder yet, it reports done and changes nothing (no folder is created).

When invoked:

- Record an `iresume` event in `Log.txt` (JSON line, see 3.7).
- Trust the user's decision to abandon the current transaction.
- Enter the Reset Layer directly.
- Reset temporary transaction files and variables.
- Restore the temporary data JSON from `Config/Init_Data.json`.

The operation must not attempt to continue the abandoned transaction.

The permanent Note.txt backup must remain untouched.

## 10. JSON Communication Rules

The system uses two JSON files.

Configuration JSON (`Config/custom_config.json`):

- Persistent configuration.
- Functional scripts must not reset or overwrite it during normal transaction processing.

Temporary Data JSON (`Temporary/Data.json`):

- Transaction state and intermediate data.
- Functional scripts may only modify fields they are responsible for.
- Do not allow unrelated scripts to overwrite the entire temporary data JSON.
- The Reset Layer is the designated component for restoring the complete temporary data JSON from `Config/Init_Data.json`.

All scripts must use consistent field names and data types.

## 11. Error Handling

The implementation must handle expected errors without introducing an unnecessary recovery framework.

Examples:

- Invalid invocation identifier.
- Invalid transaction state.
- Missing required file.
- Invalid DSL.
- Character limit exceeded.
- Hash mismatch.
- Archive operation failure.
- JSON read/write failure.
- HITL validation failure.

A script must not report successful completion or advance TSt when its assigned operation has failed.

Failure behavior should preserve enough transaction information for the Dispatcher and user to determine the next action.

Do not silently reset an incomplete transaction.

## 12. Encoding and File Handling

Use UTF-8 consistently.

Prefer relative paths for project-managed files.

Keep configurable paths in the Configuration JSON.

Validate required files before using them.

Avoid unnecessary file-format conversions.

## 13. Implementation and Testing Requirements

Implement the system incrementally.

Do not attempt to build every module in one large script.

Recommended implementation order:

1. Configuration and temporary data JSON.
2. Dispatcher and invocation recognition.
3. Check Layer.
4. Merge Layer.
5. Archive Layer.
6. Record Layer.
7. Reset Layer.
8. HITL Check Layer.
9. HITL Archive Layer.
10. Resume operation.
11. Integration testing.

Test the following scenarios:

- Complete normal transaction.
- New submission while TSt is not 0.
- Invalid DSL.
- Retry limit exceeded.
- Hash mismatch → HITL.
- Successful memory merge.
- Successful archive and record.
- HITL validation failure and backup restoration.
- HITL validation success.
- Resume during an unfinished transaction.
- Temporary JSON reset.
- Configuration JSON preservation.
- Permanent backup preservation.
- Unexpected script termination.

Run tests in an isolated environment before using the system with real memory files.

## 14. Scope Restrictions

Do not independently introduce:

- Request-ID or IDcnt.
- Task queues.
- Database storage.
- Automatic midnight cleanup.
- Strict Note.txt validation during context injection.
- Redundant Hash checks.
- Automatic deletion of permanent backups.
- Direct child-script-to-child-script calls.
- Additional transaction states without approval.

If a new requirement appears necessary, explain:

- What concrete problem it solves.
- Why the existing architecture cannot handle it.
- What additional complexity it introduces.

Wait for approval before changing the architecture.

## 15. Final Principle

Implement the design as specified.

Do not confuse engineering completeness with feature quantity.

The objective is a lightweight, understandable, maintainable memory preservation system.

Do not add complexity merely because it is possible.

## 16. Pending Decisions

The following items are intentionally left open. Do not implement them by guessing.

1. `Temporary/Data.json` schema: exact fields beyond `TSt`, hash and `retry`. (awaiting the specification document)
2. `Log.txt` line format is currently provisional (see 3.7); it awaits the specification document.
3. `Config/custom_config.json` schema, including all wording. (awaiting)
4. The `src/` file list in 3.0.2 is the agreed naming plan; exact module boundaries may be refined during implementation.
