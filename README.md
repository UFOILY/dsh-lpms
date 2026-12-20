# DSH-LPMS — LLM Preservation Memory System

English | [中文](README.zh-CN.md)

DSH-LPMS is a lightweight, file-based **core-memory preservation plugin for DeepSeek Harness (DSH)**. Each session keeps one small, human-readable, human-editable `Note.txt`; the plugin injects it into the model's system prompt on every request, and accepts changes only through validated, archived, human-reviewable transactions.

## What this is — and what it is not

- **A fixed core-memory anchor, not a retrieval engine.** LPMS keeps a curated set of stable facts (identity, standing rules, long-term commitments, stable preferences) always present in the prompt. It does not search, rank or retrieve.
- **Not a RAG / vector-database replacement.** Retrieval is good at finding many relevant fragments for a query. LPMS does the opposite: it protects a small, high-signal core from being diluted or replaced by retrieval noise when the context budget is tight. Use retrieval for everything else; use LPMS for the anchors that must never disappear.
- **Budget-aware.** Every proposed change must fit a character budget (`maxChars`, default 1500) after merging; the whole Note is injected through a wrapper template (`injectionPrompt`) that you control.
- **Human-in-the-loop where it matters.** Whole-section overwrites, retry exhaustion and stale-hash merges are never applied silently — they wait for a human, with `Note.txt` backed up first.
- **Auditable and recoverable.** Accepted requests and HITL submissions are archived, never overwritten; a global JSONL log records completion and abandonment; a stale transaction can be abandoned safely.

## Features

- One durable `Note.txt` per DSH session, injected into the system prompt on every request.
- A compact submission DSL (`增加` / `重写` / `覆盖` / `增分区`) with several blocks per request, applied all-or-nothing.
- Validation before merge: DSL format, section existence, fuzzy match of rewritten memories (default threshold 0.95), duplicate/conflict detection, and capacity.
- Retry budget (`retryLimit`, default 3): the model can correct a rejected request; when the budget is exhausted the transaction goes to human intervention.
- HITL for `覆盖` requests, retry exhaustion, and a `Note.txt` hash mismatch between validation and merge.
- Per-session isolation under `Sessions/<sessionID>/`; data root from `LPMS_HOME` or `~/LPMS`; no hard-coded personal paths; no network calls; no secrets.
- Right-sidebar page in the DSH Web UI: live state badge, read `Note.txt`, edit and submit it while waiting for human intervention, view `Note_WaitingHITL.txt`, edit global settings, and manage daily scheduled tasks.
- Daily memory-consolidation tasks (per session, multiple per session, `HH:MM`) through the DSH `schedule` service.
- DSH tools `note_view`, `note_submit`, `note_human_submit` and commands `/lpms-new`, `/lpms-resume`.

## How it works

```
         note_submit (TSt 0 → 1)
                   │
                   ▼
             ┌─ Check ───────── fail ──► retry++ ──► TSt 0  (below limit)
             │                             └──────► TSt 100 (limit reached)
             │ pass
             ▼
        TSt 2 ── Merge ── overwrite / hash mismatch ──► TSt 100 (HITL, Note.txt unchanged)
             │ apply, write Note.txt
             ▼
        TSt 3 ── Archive ──► TSt 4 ── Record ──► TSt 5 ── Reset ──► TSt 0
```

HITL path:

```
TSt 100 (backup made, WaitingHITL written, Note.txt editable in the sidebar)
   │ human edits Note.txt and saves (note_human_submit)
   ▼
 HITL Check ── invalid ──► restore Note.txt from the latest backup, stay at TSt 100
   │ valid
   ▼
 TSt 101 ── HITL Archive ──► TSt 102 ── Record (via = hitl) ──► TSt 5 ── Reset ──► TSt 0
```

The whole chain runs in-process inside the DSH host: the Dispatcher routes one invocation (`note_submit`, `Mission`, `note_human_submit`) according to `Temporary/Data.json#TSt`, and each layer performs its step and dispatches the next one. `Mission` is also used when a tool call starts the chain: a successful tool returns the final message, while a Check failure returns the diagnostic text so the model can correct its request.

### Transaction states (`TSt`)

Stored in `Temporary/Data.json`.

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

Normal sequence: `0 → 1 → 2 → 3 → 4 → 5 → 0`.
HITL sequence: `100 → 101 → 102 → 5 → 0`.

### Layers

| Layer | When | What it does | Next |
|---|---|---|---|
| Check | `note_submit` | Parse `Note_Preview.txt`, validate sections/types, fuzzy-match old memories, detect conflicts, enforce `maxChars`, record the `Note.txt` hash | TSt 2, or retry / HITL |
| Merge | TSt 2 | Re-check the `Note.txt` hash, plan the merge, write `Note.txt` | TSt 3, or HITL |
| Archive | TSt 3 | Copy the accepted request (`Note_Preview.txt`) into the history folder | TSt 4 |
| Record | TSt 4 / 102 | Append a JSON line to `Log.txt` | TSt 5 |
| Reset | TSt 5 | Clear `Note_Preview.txt` and `Note_WaitingHITL.txt`, restore `Data.json` from `Init_Data.json` | TSt 0 |
| HITL Check | `note_human_submit` | Validate the human-edited `Note.txt`; on failure restore it from the latest HITL backup | TSt 101 / stay 100 |
| HITL Archive | TSt 101 | Archive `Note_WaitingHITL.txt` and clear it | TSt 102 |
| Resume | `/lpms-resume` (any TSt) | Log an `iresume` event, abandon the transaction, reset temporary state | TSt 0 |

### Rejections and the stop protocol

- A `note_submit` rejected by Check while the retry counter is below the limit returns the diagnostics; the model may correct the request and call `note_submit` again (bounded by `retryLimit`).
- When the transaction reaches `TSt = 100` — retry limit reached, a `覆盖` request, a `hash_mismatch`, or a `note_submit` attempted while a transaction is in progress or waiting — the tool result explicitly tells the model to stop: no further tool calls, report the error to the user, and end the turn. The directive is carried by `custom_config.json#wording.messages` (`try_too_much`, `waiting_hitl`, `transaction_in_progress`, `not_waiting_for_hitl`, `invalid_state`, `hitl_check_failed`, ...) and repeated in the `note_submit` tool description, `injectionPrompt` and `memoryTaskPrompt`. If you reword those messages, keep the stop directive for results that mean `TSt = 100`.

## Repository layout

| Path | Contents |
|---|---|
| `src/index.ts` | DSH host plugin entry: tools, commands, system-prompt injection, UI routes |
| `src/config.ts` | Runtime root, paths, sessionID validation, `custom_config.json` parsing |
| `src/state.ts`, `src/session.ts` | `Data.json` / temp files, session folders, `/lpms-new` |
| `src/note.ts`, `src/dsl.ts`, `src/plan.ts`, `src/similarity.ts`, `src/text.ts` | Note format, DSL parser, shared validation/merge planning, fuzzy matching, normalization |
| `src/dispatcher.ts`, `src/check.ts`, `src/merge.ts`, `src/archive.ts`, `src/record.ts`, `src/reset.ts`, `src/resume.ts` | Dispatcher and transaction layers |
| `src/hitl.ts`, `src/hitl_check.ts`, `src/hitl_archive.ts` | HITL preparation, validation and archiving |
| `src/schedule.ts` | Daily tasks through the DSH `schedule` service |
| `src/ui-routes.ts` | Host JSON endpoints for the sidebar page |
| `src/log.ts`, `src/time.ts`, `src/wording.ts` | Log writer, time helpers, template filling |
| `client/index.js` | DSH client plugin: right-sidebar page |
| `Config/` | Default `custom_config.json` and `Init_Data.json` |
| `locale/`, `icon.svg` | Plugin display metadata and icon |
| `cordis.patch.yml` | Bundle patch that inserts the `dsh-lpms` plugin row |
| `AGENTS.md`, `AGENTS.zh-CN.md` | Implementation contract (English / Chinese) |
| `Old/` | Archived pre-rewrite scripts, ignored by git and not part of the plugin |

## Runtime data layout

`R` is the runtime root: `$LPMS_HOME` when set, otherwise `~/LPMS`.

```
R/
├─ Config/
│  ├─ custom_config.json          (optional: missing → built-in defaults)
│  └─ Init_Data.json              (required: template for resetting Data.json)
├─ Log.txt                        (global JSONL transaction log)
└─ Sessions/
   └─ <sessionID>/
      ├─ Notes/
      │  └─ Note.txt               (core memory)
      ├─ Temporary/
      │  ├─ Note_Preview.txt       (pending DSL request)
      │  ├─ Note_WaitingHITL.txt   (pending human-merge request)
      │  └─ Data.json              (transaction state)
      └─ Note_Historical_Changes/
         ├─ YYYY-MM-DD.txt         (accepted request; same day: -1, -2, ...)
         └─ HITL/
            └─ Note_YYYY-MM-DD.txt.bak (Note.txt snapshot; same day: _1, _2, ...)
```

Before the first use, copy this repository's `Config/` folder to `R/Config/` (at minimum `Init_Data.json`; `custom_config.json` may be omitted to use defaults).

## `Note.txt` format

- Section header: `####<section name>:` on its own line.
- One memory per line after a header (normally `- <memory>`).
- Anything before the first header, a header without a name, or a duplicate section name makes the file invalid.
- The file is UTF-8; it is created empty when the session folder is created.

```text
####Identity:
- The user's preferred name is ...
- The user lives in ...

####Long-term commitments:
- Weekly review on Sunday evening.
```

## Submission DSL

The model proposes changes with `note_submit`; the text is stored in `Temporary/Note_Preview.txt` and consists of one or more blocks in this fixed order:

```text
#!!!<section name>          (ignored for 增分区; may be empty there)
@///<type>                  增加 | 重写 | 覆盖 | 增分区
&\\\<existing memory>       only for 重写
<---Reason:<reason>
$???<content>               the new memory; for 增分区 the new section name
```

| Type | Effect |
|---|---|
| `增加` | Append one memory line to the target section (which must already exist). |
| `重写` | Replace exactly one existing memory line whose text matches `&\...` at or above the threshold; the target section must exist. |
| `覆盖` | Replace the whole target section; validated by Check, then always routed to human intervention by Merge. |
| `增分区` | Append a new, empty section named by `$???`; the name must not exist and must not repeat another `增分区` in the same request. |

- Several blocks may appear in one request; they succeed or fail together.
- `增加`, `重写` and `覆盖` may only target existing sections; only `增分区` creates sections.
- Fuzzy matching normalizes both strings (NFKC, case folding, punctuation/whitespace removed) and uses `max(Levenshtein, Dice)` over the normalized strings. A `重写` must match exactly one line; two matches, or two blocks targeting the same line, are validation failures.
- Capacity is counted as the non-whitespace code points of the whole serialized `Note.txt` (headers included) after merging; `覆盖` content counts too.
- The type keywords also accept a few Chinese aliases (for example `新增`/`追加` for `增加`, `替换`/`修改` for `重写`).

## Configuration

`Config/custom_config.json` is a global, persistent file. Reset never overwrites it, and the sidebar settings card preserves keys it does not edit.

| Field | Default | Meaning |
|---|---|---|
| `maxChars` | `1500` | Capacity ceiling for the serialized `Note.txt`. |
| `retryLimit` | `3` | Rejected `note_submit` attempts before the transaction goes to human intervention. |
| `threshold` | `0.95` | Minimum similarity for matching an old memory. |
| `injectionPrompt` | `【LPMS 核心记忆】…{text}…【LPMS 核心记忆结束】` (Chinese default; see config) | Template that wraps `Note.txt` in the system prompt. Must contain `{text}`. |
| `memoryTaskPrompt` | Chinese default trigger/review prompt (see config) | Prompt injected into a session by an LPMS daily task. Must be non-empty. The DSL grammar is not repeated here. |
| `paths` | `{}` | Optional path overrides; global keys are relative to `R`, session keys relative to the session folder. |
| `wording` | (see `Config/custom_config.json`) | Model-facing copy, tool descriptions, command descriptions, messages. |

The complete DSL grammar shown to the model is `wording.tools.note_submit` (the `note_submit` tool description), with a short parameter description in `wording.toolParams.note_submit.text`. Tool descriptions are registered when the plugin starts, so editing them takes effect only after the plugin is reloaded; they are intentionally **not** editable from the sidebar. The default `injectionPrompt`, `memoryTaskPrompt` and `wording` entries (tool descriptions, commands, note view template, messages, HITL header) are Chinese placeholders. Changing `injectionPrompt` or `memoryTaskPrompt` from the sidebar takes effect immediately.

`Config/Init_Data.json` is the whole-file template used to reset a session's `Temporary/Data.json`:

```json
{ "TSt": 0, "hash": "", "retry": 0 }
```

## Install and run

Requirements: Node.js ≥ 20 (developed with Node 22) and a DSH profile. The sidebar page requires the DSH Web UI (a Host WebServer); without one the tools, commands and prompt injection still work.

1. Build the plugin:

   ```sh
   npm install
   npm run typecheck
   npm run build
   ```

   `main` points at `build/index.js`; the client half is plain JS in `client/index.js`.

2. Install the bundle into a DSH profile (Web GUI → Plugin Manager → install this directory as a local bundle). `cordis.patch.yml` inserts the row:

   ```yaml
   - insert:
       - id: dsh-lpms
         name: dsh-lpms
         config: {}
   ```

3. Copy `Config/` to `R/Config/` (default `R = ~/LPMS`; set `LPMS_HOME` to use another directory). At minimum `Init_Data.json` must be present. Configure the profile's `schedule` presence if you want daily tasks.

4. Use it in a session:

   - Tools: `note_view` (read the memory and usage), `note_submit` (request a change), `note_human_submit` (confirm the human-edited Note).
   - Commands: `/lpms-new` (create the session folder) and `/lpms-resume` (abandon a pending transaction and reset temporary state).
   - Right sidebar: click the expand button in the conversation header; the guide lists **LPMS core memory**.

## Using the sidebar page

Open the right sidebar in any session and pick **LPMS core memory** from the guide.

- Header/state: `TSt <n> · <label>` badge; character usage `used / max`; a **Refresh** button; a **Settings** toggle.
- `Note.txt`: read-only live view, refreshed by polling every 2 seconds (so a completed transaction is visible automatically). Settings are global; saving takes effect immediately, without a restart. A failed poll is retried once and a connection-error banner clears on the next successful poll.
- At TSt 100: a warning banner explains why human intervention is needed, `Note.txt` becomes an editable textarea, the **Save and submit** button writes it and runs `note_human_submit`, and a second card shows the contents of `Note_WaitingHITL.txt`. A rejected manual edit shows the diagnostic and the restored text.
- Settings (global): **Maximum characters** (blank → 1500; must be greater than the current `Note.txt` character count + 1), **Note.txt injection prompt** (must contain `{text}`), **Scheduled task prompt** (non-empty). Saving writes `custom_config.json` and preserves other keys.
- Scheduled tasks: a daily task list with delete buttons, plus an `HH:MM` time picker and an **Add** button. Tasks are stored through the DSH `schedule` service, bound to the current session, and titled `LPMS memory HH:MM`; only titles with that prefix are listed or deletable. Changing the scheduled task prompt updates all active LPMS tasks.

The page talks to the host plugin through same-origin JSON endpoints:

| Endpoint | Purpose |
|---|---|
| `GET /lpms/api/state?sessionID=<id>` | State, `Note.txt`, `Note_WaitingHITL.txt`, usage, settings, schedules |
| `POST /lpms/api/submit` | Save an edited `Note.txt` at TSt 100 and run `note_human_submit` |
| `POST /lpms/api/config` | Update `maxChars`, `injectionPrompt`, `memoryTaskPrompt` |
| `POST /lpms/api/schedules` | Add a daily LPMS task for the session |
| `POST /lpms/api/schedules/delete` | Delete an LPMS task |

## Scheduled tasks

There is no built-in timer in the plugin itself. Daily tasks are stored through the DSH `schedule` service and bound to one session; when a task fires, DSH injects its prompt into that session. The prompt is `memoryTaskPrompt` (captured at creation and re-synced when you save a new `memoryTaskPrompt`). The default prompt tells the model to call `note_view`, review the conversation, and decide whether to submit a change with `note_submit`; the exact DSL rules are in the `note_submit` tool description (see Configuration). You can replace the trigger prompt with your own wording. Editing a task's title through DSH's own schedule UI removes it from LPMS management (LPMS only recognizes the `LPMS memory` prefix). The plugin supports both the legacy Session-bound `schedule` API and the current Host-task API (`timing`/`target`).

## Security, rollback and recovery

- LPMS provides no direct write path to `Note.txt`: the model submits DSL through `note_submit` (validated and archived), the sidebar writes only while `TSt = 100`, and the host re-checks that state before writing. This is program-level discipline inside LPMS, not a filesystem sandbox — other DSH tools that can write outside the workspace (for example a shell with sufficient access) are not intercepted.
- A `覆盖` request is never merged automatically: it enters HITL with the old `Note.txt` backed up under `Note_Historical_Changes/HITL/Note_YYYY-MM-DD.txt.bak` (same-day entries get `_1`, `_2`, ...).
- If an invalid human edit is submitted, HITL Check restores `Note.txt` from the latest backup, keeps `TSt = 100`, and returns the validation diagnostic.
- The Merge Layer compares the `Note.txt` hash recorded by Check with the current file; a mismatch sends the transaction to HITL instead of merging stale data.
- Accepted requests (normal and HITL) are archived as `Note_Historical_Changes/YYYY-MM-DD.txt`; existing archives are never overwritten (`-1`, `-2`, ...).
- `Log.txt` records completion (`via = normal | hitl`) and abandonment (`iresume`).
- Abandon a pending transaction with `/lpms-resume`: an `iresume` line is logged, temporary files are cleared and `Data.json` is restored; `Note.txt`, archives, backups and the log are untouched. For a HITL transaction, the backup also remains available for manual restoration.
- The host plugin makes no outbound network requests and stores no credentials. Data stays under `R`; set `LPMS_HOME` to relocate it. (The sidebar page in the DSH Web UI calls the same-origin `/lpms/api/*` endpoints on the local host.)

There is no automatic snapshot of `Note.txt` for normal (non-HITL) transactions. If a normal merge needs to be undone, restore the old content from your own backup or submit a corrective change; the archive of the accepted request tells you what was applied.

## Known limitations

- Not a RAG or vector-database replacement; no semantic search, ranking or retrieval. `Note.txt` is intentionally small.
- One pending transaction per session. A new `note_submit` is rejected unless `TSt = 0`; there is no queue, and concurrent submissions are not serialized beyond this state check.
- `maxChars` is global (shared by every session), not per-session.
- No filesystem-level guard stops other DSH tools from editing `Note.txt` (or other files under `R`) directly; LPMS constrains only its own write path.
- The sidebar polls every 2 seconds; intermediate states (`TSt 1..5`) usually pass too quickly to be visible.
- The sidebar page requires a DSH Web host; non-web hosts still get the tools, commands and injection.
- Scheduled tasks support daily `HH:MM` only (not weekly/one-shot/interval/cron). They require the DSH `schedule` service.
- HITL backups of `Note.txt` exist only for HITL entries, not for every normal merge.
- `Log.txt`'s line format and the `wording` schema are provisional and may change; the default `injectionPrompt`, `memoryTaskPrompt` and `wording` entries are Chinese placeholders intended to be replaced.
- Changing the `note_submit` tool description (`wording.tools.note_submit`) requires a plugin reload; it is not editable from the sidebar.
- `injectionPrompt` must contain `{text}`; an invalid value is a configuration error, not a silent fallback.

## Development

- Source: `src/*.ts` compiled with `tsc` to `build/`; client side: `client/index.js` (plain JS, loaded through DSH's client module loader).
- `npm run typecheck` and `npm run build` run `tsc`.
- The implementation contract is in [AGENTS.md](AGENTS.md) (English) and [AGENTS.zh-CN.md](AGENTS.zh-CN.md) (Chinese).
- The test suite lives in `tests/` and runs with `npm test` (it rebuilds `build/` first). Tests use isolated `LPMS_HOME` directories and fake host contexts, so they never touch real memory data.

## License

MIT © 2026 UFOILY — see [LICENSE](LICENSE).
