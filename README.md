# Codex CLI for DeepSeek Harness

**English** · [简体中文](README_zh.md)

> **内网快速安装**　先在运行 DSH 的机器上执行 `npm install -g @openai/codex --registry=https://npm.corp.kuaishou.com`（已有 CLI 可跳过）。在 DSH「插件 → 添加插件」中填入 `@ks-dsh/dsh_codex`，将「安装源 → 自定义地址」设为 `https://npm.corp.kuaishou.com`，安装并启用。若已启用本地版，请先停用它。

Open **Codex** in the DeepSeek Harness (DSH) sidebar to work directly in a project, or ask DeepSeek to delegate a task from the main chat. Both use the Codex CLI on the machine running DSH, with its existing sign-in and model by default. You can also configure a [custom API](#custom-api). New chats start read-only unless you change the default.

[Installation](#installation) · [Slash commands](#slash-commands) · [Configuration](#configuration) · [Tests](#tests)

## Features

| Feature | What you can do |
| --- | --- |
| [Chat and planning](#chat-and-planning) | Paste screenshots, reference files and earlier messages, choose a model and reasoning effort, and refine a plan before implementing it. |
| [Task management](#running-tasks) | Run up to four tasks at once, watch commands stream, steer a running task, reorder follow-ups, and handle approvals. |
| [Delegation](#delegate-from-deepseek) | Ask DeepSeek to start an independent review or a background task, check progress, follow up, and retrieve the result. |
| [Progress tracking](#dsh-timeline) | Sync plan steps to DSH Timeline or let the main chat maintain a task tree with scheduled reports. |
| [Chat history](#chat-history) | Import local CLI chats, search messages, jump to a turn, fork a conversation, or start a read-only side chat. |
| [Code review](#review-and-undo-changes) | Inspect per-turn diffs and source lines, annotate multiple files, and undo or reapply supported text patches. |
| [Goals and parallel work](#goals-subagents-and-worktrees) | Budget tokens for ongoing goals, guide subagents, and isolate changes in Git worktrees. |
| [DSH integration](#dsh-sidebar) | Use native files, terminals, browser, shortcuts, and fonts. Choose from eight panel languages. |
| [Usage and export](#usage-and-export) | Inspect context, quota, cache hits, and tool timings. Export loaded messages or the full saved conversation. |

![New Codex chat in DSH](docs/codex.png)

[Dark theme](docs/codex-dark.png)

## Installation

Install [`@ks-dsh/dsh_codex`](https://npm.corp.kuaishou.com/-/web/detail/@ks-dsh/dsh_codex) from the internal npm registry without cloning the repository. For a remote DSH instance, **the machine running DSH** needs access to the company network and a local installation of Codex CLI.

### 1. Set up Codex CLI

If `codex --version` prints a version, go to step 2. Otherwise, install Node.js and npm on the DSH host, then run the following commands.

```sh
npm install -g @openai/codex --registry=https://npm.corp.kuaishou.com
codex --version
```

### 2. Install the plugin in DSH

If the local bundle `@local/dsh-codex` is active, wait for running tasks to finish and disable it first to avoid registering Codex twice.

1. Open **Plugins** in DSH and click **Add plugin**. If prompted, choose **Install a third-party plugin**.
2. Enter `@ks-dsh/dsh_codex` in **Package name or address**.
3. Expand **Registry**, select **Custom address**, and enter `https://npm.corp.kuaishou.com`.
4. Click **Install**, then **Enable now**. If prompted, quit and restart DSH.

### 3. Verify the installation

Open **Codex** in the sidebar. In **Codex workspaces**, select a project or click **+** to add one. Use `/login` to check your account, [sign in](#account-and-settings), or [configure a custom API](#custom-api). Send “Reply with OK only” to verify that you receive a response.

If the workspace pane is collapsed, click the floating sidebar icon at the upper left of the chat. Try `/review` to review uncommitted changes. To let Codex edit files, open `/permissions` and select **Allow project edits**.

- **Download returns 401 or 403.** Check that the DSH host can reach the company network. Run `npm login --registry=https://npm.corp.kuaishou.com` as the user running DSH and retry. If 403 persists, check your read access to the package.
- **DSH cannot find Codex CLI.** Run `command -v codex` on the host (`where.exe codex` on Windows). Set `executable` in the [plugin configuration](#configuration) to the absolute path of the executable and restart DSH.

### Install from a local checkout (optional)

For development, skip step 2 and run `npm run build` in the source directory. In a DSH chat, use the following command with the absolute path to the directory containing `package.json` and `cordis.patch.yml`.

```text
plugin_manager { action: "install_bundle", target: "/path/to/dsh_codex" }
```

After installing or updating the local plugin, wait for active tasks to finish and restart DSH so the panel and host service run the same version.

> **Use a trusted personal DSH instance.** People who can access this plugin share the host account, chats, and permissions. The CLI may send project content to its configured model provider. See [Execution and storage](#execution-and-storage).

## Chat and planning

### Choose a project and permissions

**Codex workspaces** lists available projects you have opened in Codex. Click a project name to switch projects. The title bar displays the current project. The browser remembers the last 50 project paths. Click **+** beside the pane title to add or reuse a workspace through the DSH directory picker. Cancelling preserves the chat and draft. On older hosts, add a workspace from the DSH sidebar first. A configured `projects` list restricts which directories you can select.

Each project has its own draft. At a Git repository root, open **…** beside the project selector above the composer to use an existing worktree or start one from a local branch. Choosing another branch selects a new worktree. Enable project edits and confirm creation on the first send. If the branch has moved, select it again.

[Branch and worktree menu](docs/project-options.png)

Use the permissions button in the composer or `/permissions`. Resumed chats and forks inherit the latest selection. Changes take effect on the next turn. To revoke access during a run, stop the task first.

| Access | CLI sandbox | Effect |
| --- | --- | --- |
| Read-only | `read-only` | Inspect the project. This is the initial default. |
| Allow project edits | `workspace-write` | Allow changes in the workspace. |
| Full access | `danger-full-access` | After confirmation, disable the CLI sandbox. Commands can access the network and modify files outside the project. |

**Ask for approval** is optional and off by default. In the first two modes, you can inspect a command, patch, or permission request before accepting or rejecting it. Command and file approvals apply once. Permission grants last for the turn. MCP confirmations are supported only when no fields need filling in. Full access offers no per-action approval guarantee.

### Check permissions and open files in replies

In App Server mode, use `/diagnostics` to check the CLI access confirmed for a particular turn. Full access appears as `danger-full-access`. A mismatch between the requested and returned policy stops the task before it starts. Older turns without a recorded policy leave this field blank.

A link such as `sandbox:/mnt/data/report.xlsx` can refer to a real file at `/mnt/data/report.xlsx` on the DSH server. The prefix in the reply says nothing about the command sandbox. The panel preserves the original reply when you copy or export it.

- **Find files** in a local panel chat with full access checks the exact server path on macOS or Linux. It lists that file separately from project copies. Choose **Preview** or **Download** on the row you want. File lookup starts only when you click.
- **Find project copies** only checks matching paths under `outputs/`, `mnt/data/` and the project root. Read-only, project-write and delegated chats use this scope. Cloud replies cannot open local files.
- File cards support common formats including XLSX, CSV and PDF. Files must be regular, readable, no larger than 64 MiB and pass the plugin’s path and visibility checks. If the file is missing, you can draft a request to export it to `outputs/` in the project.

### Compose a message

- **Model and reasoning effort.** Open the model menu at the bottom right. Search, refresh, or enter a model ID. Use the slider or arrow keys to change effort. Reset restores the active provider's defaults. Changes during a run apply to the next message. An unsupported effort falls back to an available default. On supported models, **∞** enables persistent reasoning without creating a goal.
- **Files and folders.** Type `@filename`, press ⌘U or Ctrl+U, or use **+ → Files and folders** or `/mention`. Select with ↑ and ↓, insert a project-relative path with Enter or Tab, and dismiss with Esc. Folder paths end in `/`. Inserting one does not upload the directory.
- **Images.** Paste, drag, or choose an image from **+**. Preview or remove attachments before sending. A regular or plan message accepts up to four PNG, JPEG, or WebP images totaling 5 MiB, with or without text. The CLI passes them to the selected model, which must support image input. Sent messages show the image count. With a compatible CLI, expand an earlier message to load one image at a time. You can enlarge it or attach it to the current draft. The plugin only requests inline input or generated images from a visible turn in this project. It never opens paths from `localImage` or downloads remote image URLs.
- **Earlier chats.** Type `@` and choose **Reference a past chat**. Pick a project, chat, and message, then quote a selection or the entire message. The draft keeps the surrounding text and identifies the source project, chat, and turn. You can quote chats visible to the current CLI account without importing them. Check cross-project excerpts before sending.
- **Skills and plugins.** The **+** menu includes skills, MCP, quick tasks, and enabled CLI plugins for the project. Quick tasks fill an editable draft. Selecting a plugin inserts `$plugin-name` and attaches a native reference to regular and plan messages in App Server mode. Delete the text to remove the reference. Legacy mode sends text only. Some plugins need a separate login.
- **Send.** Enter sends and Shift+Enter adds a line. In settings you can switch to ⌘/Ctrl+Enter to send and Enter for a new line. Drafts do not store temporary write grants.
- **Drafts.** Reopen the same project or chat after a reload to resume typing. The tab keeps up to 50 drafts in `sessionStorage`, including edits and saved review comments with source excerpts. Images stay in memory and disappear on reload. Choose **+ → Clear this draft** and confirm to remove text, comments, and pending images.
- **Task templates.** Choose **+ → Task templates** to create one from scratch or from a draft. Templates live in browser `localStorage` and default to the current project. Turn off **This project only** to reuse a template across projects. For example, save `Check {{feature}} in {{file}}`, fill both fields, then review the draft before sending.
- **Scheduled task.** Use `/schedule Every Monday at 9 AM, check the last week of changes` or open **Scheduled task** from a filled template. Review the proposed instructions and append them to a DSH draft, or copy them on older hosts. The plugin leaves the message unsent. Confirm the time zone, scope and permissions with DSH before creating a schedule. Use the native DSH automation panel to manage it.

![Model and reasoning effort](docs/model.png)

[Dark model menu](docs/model-dark.png) · [Usage panel](docs/usage.png) · [Dark usage panel](docs/usage-dark.png)

### Plan before editing

Press Shift+Tab, enter `/plan`, or choose **+ → Plan**. The blue **Plan mode** tag stays visible while Codex asks questions and updates progress. A successful turn with a final plan exits plan mode and preserves the draft. **Implement plan** puts instructions in the composer for you to check and send. To leave manually, close the tag, press Shift+Tab, or press Backspace at the start of the text.

### Hand a plan to DSH

In a local Codex chat, finish a plan and select **Delegate to DSH…**. Check the destination model before confirming. The plugin sends the final plan to a new DSH chat in the same project. Before execution and rework, the plugin applies the current Codex access level to that DSH chat only. **Allow project edits** permits only the workspace and the native Git metadata grant for verified managed worktrees. **Full access** permits edits outside the project. The DSH chat uses its own tools, subagents and approvals. **View execution** opens the native chat. Stopping a task leaves existing changes in place.

Read the report and choose **Verify with Codex** to send its last 12,000 characters to the original thread for a read-only check. Success requires a final `[PASS]` and passing project checks, if configured. For `[CHANGES]`, choose **Return to DSH** to send the findings back to the same chat. Without a verdict you can retry verification. These steps are manual by default. After a restart, use **Restore execution report** to retrieve a completed reply from the linked DSH project and request. If the thread has moved on, completion is uncertain, or the host lacks the required history service, check the native chat. Recovery never repeats a write or restarts automatic rework. The local index stores request identifiers and digests without report bodies or commands. Requires App Server and compatible DSH session and subagent services.

If another client holds the thread writer lock, verification uses a temporary read-only branch of the original thread. The verdict appears in the panel and can trigger rework. It is not saved in the original CLI history.

**Delegate from a regular chat.** With project edits or full access enabled, type `/dsh Implement phase one as discussed` or choose **+ → Delegate to DSH**. Codex first reads the current thread and prepares a self-contained checklist with the agreed approach, scope, deliverables, and acceptance checks. The checklist is collapsed by default. If Codex needs clarification, nothing is dispatched. Codex verifies the result read-only and requests rework up to your configured limit by default. To skip verification for one task, turn off **Verify with Codex** in the menu. `/dsh --review` still works. The 16,000-character input limit, DSH budget, and selected execution permissions apply. Attached images go to Codex and DSH. A compatible DSH host and vision model are required (up to four images, 5 MiB total).

**Natural language.** In a normal chat, try “Delegate this task to DSH”. Smart detection is on by default. Check the DSH tag before sending and dismiss it to send an ordinary message. Under model and task settings, choose smart detection, confirmation for every natural language request, or commands and menus only. Complex requests require confirmation and read-only interpretation. Only a successful `delegate_to_dsh` call and a final plan in the same completed turn authorize automatic dispatch for these requests. Review and delegate the plan manually if an older thread or model omits the tool.

**Follow-ups.** If a planning reply ends in a question mark, answer in the composer or dismiss the continuation tag. Pending clarifications expire on a permission change or host restart. While DSH works, send plain text directly to it or open a read-only Codex side chat. Open DSH to answer questions and handle approvals. Codex verifies against the original `plan.md`. At the rework limit, authorize one more repair and review, revise the plan with your draft intact, or close the task. After a restart, eligible tasks can restore their report and run verification without repeating the write. Expand completed cards to inspect files and details.

**Reuse a plan.** Send `/dsh Implement the plan` immediately after an unused final plan to skip another planning call. New instructions, a phase restriction, or attachments request a new checklist in the same thread. Ordinary `/plan` still displays the full proposal and supports manual handoff.

**Plan and review files.** The plugin creates one private directory per task under `$DSH_HOME/codex/handoffs/` (beside a custom session index). DSH receives its working directory, the absolute path to `plan.md`, execution constraints and any attached images. Its `read` tool loads the file. Each parallel worktree gets a scoped plan with the shared proposal for reference. Reports and reviews are numbered separately, starting at `report-01.md` and `review-01.md`. Rework points to the latest feedback file. Local files contain plain text, and model reads still consume tokens. Keep secrets out of plans, reports and checks.

Each new delegation keeps its own card under the corresponding plan. Rework stays with the same task. Earlier cards are read-only and link to the original DSH session. Cards remain after files are deleted or leave the 30-task file index.

Select `plan.md` on a current or past task card to open the DSH plan preview. The card shows plain text if the host lacks preview support or the plan contains Markdown images. Expand **Plan and review files** to inspect paths, reports and reviews, including after restart. Execution never resumes automatically. **Past delegations** lists up to 30 previous tasks in this chat. In an idle writable chat, confirm **Delete these files** to remove a selected past task’s files. Changed files and unexpected directory contents prevent cleanup. Files beyond the index limit remain on disk.

**Execution and blockers.** Open a child from the DSH catalog, follow its parent’s native Timeline or Todo list, or send instructions directly to the running DSH agent. Use the native chat for approvals and questions. When a report ends with `[BLOCKED]`, automatic handoff requests a read-only assessment and pauses for a decision. When DSH exposes workspace snapshots, **Changes by turn** shows up to 12 recent snapshots, including concurrent manual edits. Open a file to fetch its diff. Where snapshots are unavailable, use the full workspace diff.

### Review and merge parallel work

1. If automatic handoff is on, select **Assign tasks first** before sending the plan. On the completed plan, choose **Parallel worktrees**. Enter 2–4 independent tasks or use **Suggest tasks with Codex**. This temporary read-only call uses Codex quota. If the suggested paths overlap or leave the project, assign scopes manually. Check the paths and dependencies and edit each scope before confirming.
2. Optionally set a shared DSH token budget. Zero means unlimited. The group counts subagents and rework across tasks in addition to any per-task cap. Usage arrives after a request, so the total can exceed the limit. A reached limit or unavailable metering stops further DSH execution in the group.
3. Confirm to create a Codex branch and detached worktree per task from the same Git HEAD. Each DSH session gets project-write access with automatic verification and bounded rework. Uncommitted changes stay in the original checkout. If setup fails, inspect registered checkouts in the worktree manager.
4. Open **Review and merge** or type `/parallel` in the parent chat. Filter paths, expand patches, and choose one version of each overlapping file. Only verified, unchanged text patches from the managed checkouts are eligible. Each batch accepts up to 100 files and 300,000 bytes of patches. Hidden or sensitive files, unsupported patches, incomplete diffs, changes to HEAD and existing edits to the target files can prevent selection or application.
5. Confirm the destination and file list. Git checks the entire selection again and applies it to working files only. The index, commits and source worktrees stay intact. Choose **Verify combined changes** to run configured checks and ask Codex for a read-only review. Configured checks require project write access. The plugin compares saved digests with the current workspace before and after review. If a selected file changed or `/diff` returned incomplete results, the review cannot pass.

### Control handoff and usage

**Usage.** Set a per-task DSH token budget and input/output rates per million tokens under **Models and tasks → Plan handoff**. Zero disables the budget or omits a rate. Native usage includes local descendants and rework. Estimates apply one input price including cache traffic, in the currency you chose, excluding Codex and external services. Requests can overshoot before usage is reported. At the limit DSH stops and automatic mode requests one read-only assessment without further rework.

**Automatic handoff.** Open **Codex settings → Models and tasks → Plan handoff** and turn on **Automatic handoff** before sending a plan with **Allow project edits** or **Full access**. A completed plan starts a DSH chat. When the chat and its subagents finish, Codex verifies the report. A request for changes sends the findings back to that same DSH chat and starts another check after it finishes. The default is two rework attempts (0–10). Zero runs the initial execution and verification only.

The setting applies to new plans in this browser. A run continues while the panel is closed and can incur multiple model charges. **Switch to manual** lets the current turn finish without starting another. Stopping, changing permissions, an unclear verdict, or reaching the limit ends automatic progression. A host restart does not resume automation.

### Edit project instructions

Open **+ → Edit AGENTS.md** or `/instructions` to view the project root's `AGENTS.md` without calling a model. Enable project edits to save. Check the target path first. A missing file is created on the first save.

Preview renders Markdown and preserves the selection when you switch back. Copy and save use the Markdown source. Press ⌘S or Ctrl+S to save, or Esc to return. Discarding unsaved changes requires confirmation.

If the file changes externally, saving stops and keeps your edits. Copy them before choosing **Reload**. The editor accepts regular UTF-8 files up to 256 KiB and rejects symlinks and files with multiple hard links.

## Running tasks

Each plugin instance can run **four tasks at once**, including delegated tasks, with one active turn per chat. Switch chats while tasks run in the background. Use separate worktrees when tasks might edit the same files.

| Action | Behavior |
| --- | --- |
| Queue a follow-up | Queue up to eight messages per chat. They run in order after successful turns. Edit text without losing attachments, reorder messages, or remove them. |
| Pause the queue | Let the current turn finish. Choose **Resume queue** to continue. Stopping, a failed turn, an access change, or a service restart clears pending messages. |
| Send immediately | Add instructions to a running regular turn using its model and permissions. Reviews and context compaction cannot be steered. Plan messages can be queued. |
| Switch follow-up mode | Choose a default in settings. When both modes are available, ⌘/Ctrl+Shift+Enter uses the other one. |
| Stop | Request interruption of the current turn. Changes already written remain on disk. |

You can send a queued message immediately with its images. If the CLI does not acknowledge it, the queue pauses and keeps the message. Check the conversation before resuming to avoid sending it twice.

Open **Tasks** in the toolbar to find pending questions and approvals, running tasks, paused queues, and unread results across projects, including failures and stopped tasks. Hover over the indicator for counts. Select a task to review the request in its original chat.

[Tasks](docs/tasks.png) · [Narrow layout](docs/tasks-mobile.png) · [Queue controls](docs/queue-control.png)

### Answer questions

In both **default and plan mode**, a structured Codex question opens DSH’s native question card in place of the composer. No approval setting is required. In interactive default-mode chats, the plugin enables `features.default_mode_request_user_input` on the CLI thread when starting or resuming it. Your global CLI configuration stays unchanged. Questions written as ordinary chat messages still use the regular composer.

The first recommended choice may be preselected. Codex receives the answer only when you submit. Selecting a single choice advances to the next question. **Skip** applies to the current question only. For custom text, Enter continues or submits and Shift+Enter adds a line. On recent DSH versions, pressing Enter on a focused option submits the group or takes you to the first missing answer. Checkboxes appear only for explicit multiple-choice questions.

Close the card to return to your draft and choose **Answer questions** to resume. Closing, switching chats, and reloading preserve the draft without sending a reply. The CLI controls request expiry. While the request is live, the card shows **Awaiting answer** and sends the group back to the original turn. On stop, recent DSH versions move unfinished text from the open card to the main draft. **View answers** reopens submitted answers read-only. Cards may disappear after a service restart because the local index omits them. Questions marked secret never reach the browser. If a question group cannot be displayed, ask Codex to repeat the questions individually.

[Default mode](docs/default-question.png) · [Plan questions](docs/plan.png) · [Custom answer in dark mode](docs/questions-dark.png)

### Inspect tool activity

While a turn runs, Codex progress messages stream below the tool summary even when commands and other tool calls are collapsed. When the turn ends, the messages fold into the summary unless you have expanded it.

Click the summary or press Enter or Space to see progress messages and tool calls in chronological order. Open a command for its full text, exit code, and copyable output. Failures, interruptions, and **View turn diff** remain accessible when collapsed.

Switch between **Raw output** and **Structured preview** for supported results from single-file `cat`, `git ls-files`, `rg --files`, and some `rg -n` or `grep -n` searches with file names and line numbers. Failed, truncated, or unrecognized output stays in terminal format.

[Collapsed tools](docs/tools.png) · [Expanded steps](docs/tools-open.png) · [Dark theme](docs/tools-dark.png)

## Delegate from DeepSeek

Select a registered local workspace in the main DSH chat. For example, start with a review, then decide which findings to act on.

> Have Codex independently review my uncommitted changes, focusing on error handling. Check its findings when it finishes. Leave the files unchanged.

> Ask Codex to fix the issues we confirmed and add tests. Check the final diff and test results yourself.

The main chat can continue other work. In **Codex → Codex workspaces**, filter for DSH tasks or search by the latest task ID. Open a chat for live output, changes, and questions needing a human answer. Click the short ID in the header to copy the full ID.

[Review result in DSH](docs/dsh-chat.png) · [Delegated chat in Codex](docs/delegation.png)

| Main chat tool | Behavior |
| --- | --- |
| `codex_run` | Start a background task with `prompt`. Pass the latest `taskId` to continue its thread. Each turn gets a new ID and defaults to read-only. Specify `write: true` on every writable turn. |
| `codex_status` | Check progress, pending requests, and whether steering is available. Omit `taskId` to list this chat's 20 most recent tasks. |
| `codex_steer` | Send `prompt` to a running regular task by `taskId`. Independent reviews cannot be steered. |
| `codex_review` | Start an independent read-only review. Defaults to uncommitted changes. Select at most one of `baseBranch`, a local Git `commit` hash or a custom `prompt`. |
| `codex_result` | Retrieve the final public reply by `taskId`. Set `waitMs` to wait up to 30 seconds. A timeout leaves the task running. Replies over 16,000 characters are marked as truncated. |
| `codex_stop` | Stop that turn and cancel its queue, keeping changes already made. An old ID cannot stop a later turn. |

**Notifications.** DSH's background job service normally notifies the original chat and can wake it when idle. DSH suppresses duplicate notifications when already waiting for a result. The native `jobId` works with tools such as `job_output` while that job record exists. Closing the main chat and unloading it from the host stops its running tasks.

**Scope.** The six tools can access only tasks delegated by the calling DSH chat in its current workspace. The caller supplies the instructions explicitly. The plugin does not forward the entire chat. Codex uses its configured model and tools. The result contains the final public text and excludes command logs, raw MCP responses, and internal reasoning. Writes require workspace edit permission in DSH and are disabled in DSH plan mode. Delegated tasks cannot request full access or automatically escalate privileges.

**Recovery.** Each indexed Codex chat retains ownership metadata, task IDs, turn references, permissions, times, and states for its last 30 delegations. After restart, the original DSH chat can use `taskId` to read the corresponding turn from CLI history visible to the current account. Unfinished tasks are marked stopped and never replayed automatically. A newer panel turn, pending queue, or permission mismatch can block continuation. Earlier results remain accessible by ID. Ordinary panel chats stay private to the panel.

## DSH Timeline

Enable **Timeline** under **Plugins → More** in DSH and start a new chat. The integration has been tested with DSH 0.3.0-rc.4 and Codex CLI 0.179.0.

### Track steps in the Codex panel

When the CLI reports plan steps, a native progress bar appears above the composer. Click it or focus the arrow and press Enter to open the task tree, details, and change history. Updates within a turn share a tree. A later turn with a new plan gets another tree. Use the sidebar to revisit earlier ones.

The bar follows Timeline's precision and segment settings. Auto-expand opens the first tree on wide screens when the sidebar is free. Open it manually on narrow screens or when another tool is open. Local steps remain visible if Timeline is disabled, unavailable, or fails to sync.

On wide screens, opening Timeline leaves **Codex workspaces** open or collapsed as you left it. You can collapse, reopen, or resize the left pane with Timeline open. If the three columns need more room, the left pane temporarily narrows and returns to its preferred width when you close Timeline.

Steps come from CLI plan events or `dsh_update_plan`. New regular App Server chats offer this tool when Timeline is enabled. Existing chats may lack it. Try asking Codex to “List the steps with `dsh_update_plan`, update each one as you finish, and record the final status.” Free-form replies and plan documents do not automatically become steps.

Each Codex chat with a plan uses a separate DSH session for its task trees. Timeline opens inside Codex without selecting its storage session. Codex stays selected when switching between Timeline and DSH sidebar tools. Opening a sidebar tool again collapses Timeline. Sync sends only step names and states. DSH stores the tree and the local Codex index stores its reference. Sync alone does not message the DSH model or generate scheduled reports. Sidebar pause, resume, and discussion requests go to the DSH agent. **Use Stop in the Codex composer to interrupt Codex.**

[Codex with a native task tree](docs/codex-timeline.png)

### Get scheduled reports through the main chat

Ask the main DSH chat to maintain the task tree and delegate the work.

> Track this review in Timeline. Create a task tree and delegate a read-only review of the sum function and its edge cases to Codex. Update the tree as you check its findings, record any blockers, and recommend tests.

The main chat can read completed and total steps from `codex_status` and update `timeline_tasks` using progress and public results. DSH weights tasks while Codex counts steps, so percentages can differ.

Open **Reports** in the task sidebar. Reports use the main DSH chat's model and context and incur additional model calls. Default minimum intervals are 15 minutes, 1 hour, and 4 hours. If only Codex is running, reports may wait until the main chat resumes.

[Tracking a delegation](docs/timeline-tasks.png) · [Sample report](docs/timeline-report.png) (temporary workspace, simulated model, one-minute test interval)

## Chat history

On wide screens, **Codex workspaces** docks chat history on the left inside Codex. Collapse it from the pane header and reopen it with the floating sidebar icon at the upper left of the chat. On narrow screens and older DSH versions, the same icon opens a workspace popup. On supported hosts, hover over a project for active and archived chats. A spinner marks projects with running tasks.

Drag the right edge or focus the divider and use the left and right arrow keys to resize the pane. Double-click the divider or press Enter to restore the default width. The browser remembers your chosen width. The sidebar uses at most half the available Codex panel.

The time beside a chat shows how long ago you last opened it in this browser. Chats without a recorded visit use their last update time. Background progress and manual read marks leave visit times unchanged. View and change access in the composer's **Permissions** menu.

In **Codex workspaces → Chat**, filter by title or path. Click the folder icon beside a project to expand or collapse its chats. Pin important chats at the top. Hover over a row or focus it to reveal actions. Touch devices show them directly. Reading the latest message clears the unread indicator, which is stored in the current browser.

- **Search.** **Search content → This chat** searches questions and replies, including unloaded turns, with up to 30 hits per page. **This project** searches the current directory. **All projects** searches all projects accessible in DSH and labels each result with its project. Both show one match per unarchived chat visible to the current CLI account. Open a snippet to jump to the turn. Unindexed chats are imported read-only. Search requires CLI support and makes no model calls.
- **Fork or resend.** Choose **Edit and resend** on the last eligible text-only question to create a fork while preserving the original. Editing the first turn starts a new chat. You can also fork from a reply or start a read-only side chat. Follow **View source turn** to the original exchange or **Back to main chat** to the latest message while the original remains indexed.
- **Archive.** Choose **… → Archive** in the chat list. The docked pane also has an archive button on each idle chat and offers **Undo** in the notification. Archived chats are hidden by default and excluded from content search and references. The filter beside the search field can include archived chats or show only those chats. Restore a chat in the list, in a project hover card, or under **Settings → Archived chats**. Archive titles use the saved name or up to 36 characters from the first line of the CLI prompt preview. If neither is available, the list shows a short chat ID. Restoring a chat resets it to read-only.
- **Delete.** Use `/delete` or the row menu and verify the title. Deleting a local CLI thread is permanent and leaves project files unchanged. Cloud tasks and entries without local threads are removed only from the panel. Restore archived chats first, stop active work, and resolve pending messages. Archiving and deletion require App Server mode. Local deletion also needs CLI support for `thread/delete`.

[Workspace sidebar](docs/workspace-history.png) · [Resizing in dark mode](docs/workspace-resize.png) · [Chat actions](docs/session-actions.png) · [Quoting a selection](docs/reference.png) · [Groups and pins](docs/organized.png) · [Search](docs/body-search.png) · [Located turn](docs/located.png)

### Jump between turns

After two turns, the left margin shows a marker for each loaded turn. Hover for a preview or click to jump. The longer marker tracks the current turn. Instructions sent immediately share the running turn's marker. This navigation works independently of DSH Timeline.

Focus a marker and use ↑ or ↓ to preview adjacent turns, Enter to jump, and Esc to close the preview. The clock button at the top loads earlier messages while preserving the reading position.

The panel remembers reading positions for up to 30 chats on the page and renders nearby replies on demand. Whole turns displaced from the live window can be paged back from the CLI. When a turn exceeds the display limits, earlier commands and their outputs are trimmed together. If an older record only has the output, expand it in the tool list.

Choose **+ → Find in loaded messages** to search prompts, replies, and expanded command output. Use Enter and Shift+Enter to move between matches and Esc to close. Load earlier pages or use chat history search for older messages.

When a background chat finishes, fails, or needs approval or an answer, DSH can display a notice. Disable **Background task alerts** in General settings to silence these notices. Older hosts can show a message inside the panel.

[Desktop navigation](docs/turn-navigation.png) · [Narrow dark layout](docs/turn-navigation-mobile.png)

## Review and undo changes

Run `/review` for uncommitted changes, `/review --base main` for a branch comparison, or `/review-new` for an independent read-only review. Use `/review --commit` to filter the latest 30 project commits by title or hash. Press Enter on a single match or select a commit. Both review commands accept a unique 7–64 digit hexadecimal commit prefix, such as `/review-new --commit 1a2b3c4`.

Use **Dual-model review** in `/diff` or run `/cross-review [focus]`. Inspect the selected text patches (24,000 characters total) and both models before confirming. Codex uses a temporary read-only thread. The default DSH model receives the same patches and focus without tools. Both calls can incur charges. Check for secrets yourself even with the file filters. Compare the independent reports and shared line references, copy them or add them to the current draft. No fix is applied automatically.

**View turn diff** shows changed files, line numbers, and additions and deletions. The toolbar diff button opens the latest turn with changes. Click a source link or line number to preview nearby lines in the current Git project. Previews support visible, non-ignored text source files up to 1 MiB. Review sensitive content yourself even when filtering is enabled.

**Compact preview** is available for small text changes. **Line by line** shows source, line numbers, and comments. Large, incomplete, and annotated patches stay in the line view.

1. Click **+** beside a diff line. Select a second line in the same hunk to mark a range.
2. Save the comment with ⌘/Ctrl+Enter. Repeat across files and edit or delete comments above the composer.
3. Choose **Add to draft** to append paths, line numbers, code excerpts, and feedback to your existing draft. Review before sending. Saved comments stay with the draft in this tab.

[Comments across files](docs/comments.png)

Filter by path and mark files **Reviewed** to focus on **Unreviewed only**. The browser keeps up to 800 review digests in `localStorage`. A changed patch loses its mark while unaffected files keep theirs. Without browser storage or Web Crypto, marks stay in memory. Multi-file patches support undo and reapply for one file at a time. Whole-turn actions are disabled when files are hidden or only some changes have been undone.

In a writable chat, wait for project tasks to finish, choose **Undo**, check the file list, and confirm. **Reapply** restores the change. Each action rechecks the original patch and changes only working files, leaving the Git index and chat intact. Restarting the service clears the reapply button state.

Only supported text patches loaded in the current chat can be applied. Older history pages and `/diff` previews are read-only. Conflicts, binary files, moves, symlinks, and permission changes require manual handling. Files written directly by commands may be missing from the CLI's turn diff.

![Confirm undo for a turn](docs/undo.png)

[Dark diff panel](docs/diff-dark.png)

## Goals, subagents, and worktrees

### Goals

`/goal Add the missing tests and verify them` starts a native CLI goal that may run for multiple turns and consume quota. Stop attempts to pause the goal and interrupt the current turn. After restarting, check `/goal`. The plugin does not automatically resume work.

Use `/goal --budget 8000 Add the missing tests` to set a token budget. The goal card shows usage, budget, and elapsed time. Change the limit with `/goal budget 12000` or remove it with `/goal budget off`. The CLI checks usage after each request, so the final request can exceed the limit. Changing the budget does not restart a stopped goal. Rewriting a goal preserves cumulative usage and any unchanged budget. Use `/goal clear` before setting a new goal to reset the count.

### Subagents

Open **View subagents** or `/agents` for direct subagents' tasks, states, and recent replies. The model and CLI must support subagents. While the parent is running, eligible subagents can receive instructions or be interrupted after confirmation without stopping the parent. Controls appear only when the CLI confirms ownership and availability.

The panel shows up to 24 subagents, with up to 2,000 characters per task and 4,000 per reply. Historical summaries come from saved collaboration records in the parent chat. Viewing them does not restart agents.

### Git worktrees

- **Switch.** At a repository root, use `/worktree` to preview uncommitted changes or open an existing worktree in a new read-only chat. The original chat and draft stay in their directory. Register external worktrees in DSH or the project list first.
- **Create.** With project edits enabled, `/worktree` starts from the current HEAD. The new chat menu also lets you choose a local branch as the starting point. The plugin creates a detached HEAD under `~/.codex/worktrees/dsh-*/<repo>`, leaving the original branch and uncommitted changes intact.
- **Restore.** Ownership records live in `$DSH_HOME/codex/worktrees.json`. On restart, the plugin checks project access, directory identity, and Git registration. Older worktrees with no ownership record require manual registration.
- **Remove.** Open the worktree panel from the original project and close terminals and services using the target. Cleanup requires confirmation and only removes clean, plugin-created worktrees at their initial commit. Active tasks, queues, branch or commit changes, uncommitted or ignored files, open processes, or an inconclusive `lsof` check block removal. Cleanup never forces deletion and preserves the chat index.

[Goal budget](docs/goal.png) · [Subagents](docs/subagents.png) · [Worktrees and changes](docs/worktrees.png)

## DSH sidebar

The folder and terminal buttons open native DSH tabs when the current project matches a registered workspace and the corresponding host components are enabled. Clicking again reuses an existing tab when possible.

- **DSH files** opens the workspace tree. Preview formats and file size limits follow DSH.
- **DSH terminal** runs commands with host permissions. **Codex read-only mode does not restrict commands you type in this terminal.**
- **Shortcuts** follow your DSH bindings. Hover over a toolbar button to see the current shortcut. Desktop defaults are ⌘P or Ctrl+P for files and Ctrl + <kbd>`</kbd> for a new terminal. On the web, macOS and Windows add Option or Alt to the file shortcut. Linux web has neither binding by default.
- **DSH browser** appears when the browser plugin is enabled. Links in replies follow DSH preferences and fall back to the system or browser when the sidebar is unavailable. Source links go through project, Git, and content checks before opening. A checked source excerpt can appear if native preview is unavailable.

Codex embeds the native DSH sidebar and keeps its tabs in a separate background session for the project directory. The desktop browser may use a separate sign-in from regular workspace chats. Opening tools keeps Codex selected and preserves drafts and attachments. Hosts without the required embedding APIs hide those tools. Drag a file from the linked DSH tree into the composer or right-click **Reference in Codex** to insert its project-relative path. On older hosts, use `@` search. Use the native collapse button to hide the sidebar. DSH keeps managing open terminals.

The panel uses native message bubbles, Markdown, tables, code highlighting, tool groups, search, menus, tooltips, and dialogs where supported. Older DSH versions fall back to built-in controls.

## Usage and export

- **Context.** Click the ring beside the model to inspect remaining context and token counts for the latest request and the whole chat. Cached tokens are part of input and reasoning tokens are part of output. Counts are rounded to thousands, with `<1K` for smaller nonzero values. Percentages use raw counts. An estimated window may appear before the first request. Imported chats may need a new request for usage to appear.
- **Quota.** Open the ring, **Account**, or `/status`. When the CLI supplies five-hour and weekly limits, the panel shows remaining percentages and reset countdowns. It refreshes every five minutes while visible and near resets. The default alert fires at 10% or less in either window. Disable **Low quota alert** in settings. Alerts do not pause or resume tasks. Unreported windows are never estimated.
- **Usage statistics.** Open `/usage` or select **Usage statistics** from the context ring. Token usage opens on the last 7 days including today. Choose 7 days, 30 days or a custom range and use the arrows to browse adjacent periods. Custom also offers today, yesterday and this month. Expand Filters for project, source, model and account route. CSV exports include project paths and session IDs. Account usage shows dates reported by the CLI, may include other clients and stays separate from local totals.
- **Coverage.** The plugin stores observed usage and review outcomes in `usage.sqlite` beside the chat index. It keeps IDs, timestamps, routes, model names, counts and project paths independently of chat deletion. Prompts and replies are excluded. Recognized ChatGPT and custom API accounts have local pseudonyms. Other calls group by route. Unreported calls and external agents can be missing. Undated snapshots are separate from dated totals. Dates use the browser time zone.
- **Pricing.** Current per-million USD rates apply to all dates. Enter both input and output rates to include a route. Blank cache rates use the input rate. Prices and monthly token alerts are browser preferences. Alerts leave running tasks alone. First-pass rate covers reviewed tasks only. The Codex comparison assumes identical token counts and estimates hypothetical cost.
- **Per-turn tokens and speed.** The last reply of a local App Server turn shows total input, cached input and its share of total input, output, and estimated output speed (tok/s). Counts cover all reported calls on the main thread, with child agents and DSH tasks tracked separately. Speed uses timed text and plan streams only. It divides their tokens by the sum of intervals between consecutive chunks of the same item, excluding tool execution, approval waits and time to first output. Where message counts are unavailable, the estimate uses the corresponding call’s output excluding reported reasoning tokens. Network buffering can affect the estimate. Turns without measurable streams, including older records, show a dash. Hide these figures in **Settings → General** or inspect them in `/diagnostics`.
- **Performance.** Open `/diagnostics` for per-turn timings and tool breakdowns, newest first. Model calls count new CLI usage records, excluding unreported requests. Cache hit rate is cached input tokens divided by all input tokens. Tool duration uses CLI timing when available and event arrival times otherwise. Parallel tools can total more than the turn duration. A dash indicates missing data.
- **Export.** `/export` saves loaded messages as Markdown. `/export-full` pages through all turns retained by the CLI, including questions, replies, plans, command output, and patches. It excludes attachment data, internal reasoning, raw tool arguments, and raw MCP results. Content discarded by the CLI cannot be recovered. Let long turns finish first. If interrupted or history changes, check the final notice and look for the `codex-partial-` filename prefix. Review output and patches for sensitive information before sharing.

[Quota alerts](docs/quota.png) · [Per-turn diagnostics](docs/diagnostics.png)

## Account and settings

### Install and import skills

Open `/skills` or **+ → Skills** and expand **Install or import a skill**. Only install from trusted sources. Skills can contain instructions and scripts.

- Select **Curated skills** to load the OpenAI catalog from GitHub on demand. You can also enter a curated name such as `gh-fix-ci`, a GitHub repository URL (defaults to `main`), or a folder URL such as `https://github.com/owner/repo/tree/main/skills/example`.
- Import a standalone `SKILL.md`, a folder containing it, or a ZIP or `.skill` archive containing one skill. Select the whole folder to keep scripts and resources. Folder uploads skip hidden files. The limit is 256 files and 8 MiB total. GitHub installation and ZIP extraction require Python 3 on the host.
- The local CLI validates the staged skill before the plugin installs it under `$CODEX_HOME/skills` (normally `~/.codex/skills`) for all projects. Existing directories are preserved. The list refreshes automatically. Select the skill to insert its name for the next turn.

### CLI sign-in methods

Open **Account** or `/login` to see the local CLI sign-in method and plan. If already signed in, you can return to the chat.

Choose a sign-in method on the account page.

- **Sign in with browser** generates an OpenAI authorization link. Complete the browser callback on the DSH host. For remote machines, consider the device code.
- **OpenAI API Key** signs the local CLI in with your platform key. For a custom base URL, use **Custom API** below.
- **Codex Access Token** accepts a Codex token issued by your organization. Requires CLI support for `codex login --with-access-token`. Both credential methods use CLI stdin and clear the field on submission.
- **Sign in with device code** follows these steps.

1. Select **Get device code** or choose to sign in again with a device code.
2. Open the [OpenAI verification page](https://auth.openai.com/codex/device), check the account, and enter the one-time code shown in the panel. Only use a code you requested yourself. Never share it.
3. The model list refreshes after authorization. You can cancel or request another code after expiry. If device sign-in is unavailable, check security settings or workspace permissions in the [Codex sign-in guide](https://learn.chatgpt.com/docs/auth).

The local CLI handles authorization and credentials. The plugin keeps device codes and login tokens out of browser storage and the chat index. Signing out or switching accounts affects other projects sharing the CLI login. Wait for tasks to finish first. `/logout` opens a confirmation on the account page.

[Simulated device sign-in](docs/device.png) · [Dark theme](docs/device-dark.png)

### Custom API

Open **Codex settings → Account and CLI → Custom API** or enter `/login`. Enter a base URL and key, then select **Fetch models and enable**. No Codex account sign-in is required.

- **Quick switch.** Open the composer’s model menu or **Account and CLI** and toggle **Use custom API**. Turning it off restores the CLI account and keeps the saved URL and key. Turning it on reloads the models. The selection persists across restarts. Wait for running tasks to finish before switching.
- Use an HTTPS URL with or without a trailing `/v1`. Path prefixes are supported. HTTP is limited to loopback.
- The plugin sends a Bearer token to `GET /v1/models` and reads `data[].id`. A failed check leaves the previous configuration intact. The first valid model is the default. Pick a different default under **Models and tasks**, or switch and refresh in the composer.
- Tasks still require the local CLI and a model that supports streaming `POST /v1/responses`. Listing a model does not verify that capability. Cloud tasks are unavailable in this mode.
- The setting covers all projects and local delegated tasks. Resuming chats may send earlier messages to the new provider. The DSH host stores the URL and key in plaintext in `$DSH_HOME/codex/provider.json` (mode `0600`). The key stays out of browser preferences, chat indexes and CLI configuration. **Remove and use CLI** deletes this file and restores the original CLI configuration and login.

### Preferences

Open **Codex settings** or `/config`. Preferences save automatically in the browser and leave the CLI's `config.toml` unchanged. On supported hosts, **DSH Settings → Codex** shares the same language, recent chat, context display, and send shortcut preferences.

- **General.** Choose the send shortcut and whether to show recent chats and context usage. Language defaults to **Follow DSH**. Choose Chinese, English, Japanese, Spanish, French, German, Russian, or Portuguese for the panel alone. Missing translations fall back to English. Native DSH files, terminals, and directory pickers keep the host language. Available effort levels depend on the model. Max and Ultra retain their spelling. Command arguments such as `/effort high` stay unchanged.
- **Fonts.** Use DSH general settings for chat and composer text size. Additional font options control the interface, body text, code, tool output, and sidebar terminal. Changes apply immediately and supersede older Codex font preferences.
- **Models and tasks.** Set default access, approvals, model, and effort for new chats across projects in this browser. Confirming full access as the default disables sandboxing for subsequent new chats. Existing chats retain their permissions. Imports, restored archives, and independent reviews start read-only. Delegation rules stay unchanged. You can also set follow-up behavior, separate review chats, and quota alerts.
- **Customize this project.** Under **Models and tasks**, override the model, effort, DSH budget, prices and rework limit for the active project. Access, approvals and the automatic handoff switch remain global defaults.
- **Verification commands.** Save and confirm up to three trusted commands such as `npm test`. Each accepts up to 256 characters, space-separated arguments and no shell syntax. Codex CLI runs them in order with project write access, networking disabled and a 120-second timeout per command. They run before verification after DSH work or rework, including parallel worktrees and combined verification. They may modify files. Output excerpts go to Codex, so keep credentials out. A failed check prevents a pass. Clear and save the fields to turn checks off.
- **Archived chats.** Switch projects, filter loaded titles, and restore chats.
- **Account and CLI.** Manage sign-in and inspect the executable, version, and transport.

[General settings](docs/settings.png) · [Default access](docs/settings-access.png) · [Dark theme](docs/settings-dark.png) · [Narrow layout](docs/settings-mobile.png) · [Archives](docs/settings-archive.png) · [CLI detection](docs/settings-cli.png)

### CLI updates

Opening settings runs `codex --version` on the DSH host. Install the CLI or fix the path and select **Detect again** if needed. Only **Check for updates** queries the npm registry for the latest stable `@openai/codex` release. Supported hosts also offer these controls in **DSH Settings → Codex → Command-line tools**. Choose **Check capabilities** for a local protocol check, including commit reviews, historical images, account filters and sandboxed checks. A missing declaration can indicate an older CLI.

If **Account-scoped history** shows **Not advertised**, restoring some chats and delegated results can fail. CLI 0.142.2 also lacks the historical image and text search APIs. Set `executable` in the [plugin configuration](#configuration) to the absolute path of a compatible CLI or set `DSH_CODEX_BIN` in the DSH launch environment. After restarting DSH, check the version and path displayed in settings.

**Update** appears for recognized global npm installations on macOS and Linux when npm and a newer release are available. Check the path and version before confirming. All projects using that installation are affected. Finish tasks, sign-in, and authorization first. New tasks cannot start during an update.

The plugin installs and verifies the new version in a temporary directory, updates the original installation using the npm cache, and checks the version again without elevating privileges. For other installations, use the original installation tool and check again in settings.

## Slash commands

Type `/` at the start of the composer. Search by localized name, command, or description. Hover for arguments. Use ↑ and ↓ to select, Tab to complete, Enter to run, and Esc to dismiss. Start with `//` to send a literal slash to the model. Availability depends on the CLI, model, and account.

| Command | Action |
| --- | --- |
| `/model [id]`, `/effort [level]` | Open the picker or set the next turn's parameters. Use `/effort default` to reset effort. |
| `/permissions` | Inspect or change chat access. |
| `/new`, `/clear`, `/resume` | Start fresh or resume history. Existing records are preserved. |
| `/fork`, `/rename name` | Fork or rename a chat. Forks inherit permissions and pause copied active goals. |
| `/side`, `/archive` | Open a read-only side chat or confirm archiving. |
| `/delete` | Confirm permanent deletion of a local chat or remove a cloud entry from the panel. |
| `/plan [task]` | Toggle plan mode or start planning a task. |
| `/review [instructions]`, `/review --base main` | Review uncommitted changes by default, supply instructions, or compare against a branch. |
| `/review-new [instructions]` | Run a separate read-only review. Also accepts `--base branch` and `--commit [hash]`. Enable **Separate review chat** to make this the default. |
| `/review --commit [hash]` | Choose a recent commit or review one unique local hash. |
| `/cross-review [focus]` | Preview selected text patches and request independent Codex and DSH reviews. |
| `/dsh [--review] task` | Send text and optional images to DSH, optionally followed by Codex verification. |
| `/parallel` | Review changes and selectively merge the latest parallel tasks from their parent chat. |
| `/schedule [timing and task]` | Prepare an unsent DSH scheduling draft. |
| `/goal [objective]`, `/goal pause`, `/goal clear` | Show, start, pause, or clear a goal. |
| `/goal --budget 8000 objective`, `/goal budget 12000`, `/goal budget off` | Set, change, or remove a token budget. |
| `/agents` | Inspect, steer, or interrupt eligible subagents. |
| `/memories on`, `/memories off` | Toggle memory for this chat. Turning it off preserves existing memories. |
| `/fast [on or off]` | Toggle fast mode on supported models. Enabling it requires confirmation and may increase usage. |
| `/worktree` | Inspect, switch, create, or clean up Git worktrees. |
| `/compact` | Ask the CLI to compact the current context. |
| `/diff` | Preview staged, unstaged, and non-ignored untracked changes, up to 300,000 bytes and 40 untracked files. |
| `/skills`, `/mention [filename]` | Insert a skill name or a project path into the draft. |
| `/mcp` | Inspect servers, test connections, list tools, add HTTPS services, or start OAuth. |
| `/init` | Ask Codex to create or improve `AGENTS.md` in a writable chat. |
| `/instructions` | View or edit the project's `AGENTS.md` manually. |
| `/cd [workspace]`, `/pwd` | Open the project list, switch by name or path, or show the working directory. |
| `/cloud-environment id`, `/cloud task`, `/local` | Choose a cloud environment, confirm a standalone text task, or clear the selection. |
| `/status`, `/copy`, `/export` | Inspect chat status and quota, copy the latest reply, or export loaded messages as Markdown. |
| `/export-full` | Export all retained CLI turns in order, including command output and patches. |
| `/usage` | Open usage statistics, estimates, delegation analysis and CSV export. |
| `/diagnostics` | Inspect confirmed CLI permissions, duration, model calls, cache hits, and tool timings for each turn. |
| `/config`, `/login`, `/logout`, `/help` | Open settings, sign-in, sign-out confirmation, or command help. |

`/settings`, `/approvals`, `/project`, and `/reasoning` are aliases for `/config`, `/permissions`, `/cd`, and `/effort` respectively.

![Slash command menu](docs/commands.png)

## External services

**MCP.** Opening the panel reads configuration. **Test connection** may start enabled local commands. Confirming an HTTPS server changes the local Codex user configuration across projects. Existing names cannot be overwritten. Keep credentials out of URLs. For localhost OAuth callbacks, authorize on the machine running DSH.

**Cloud execution is experimental.** Select `/cloud-environment id`, then enter `/cloud task` and confirm. Only explicitly submitted standalone text tasks use `codex exec --cloud`. They use the cloud repository and authorization, without local chat history, images, or sandbox settings. Ordinary chats stay on the local CLI. Stopping ends local tracking only. Check remote status in Codex Cloud. Cloud tasks cannot resume as local chats and are never automatically retried.

## Execution and storage

The default transport communicates with `codex app-server` over standard input and output. The project list restricts launch directories. The CLI sandbox determines file access.

The plugin indexes pinned chats and the 30 most recent unpinned chats in `$DSH_HOME/codex/sessions.json`, normally `~/.dsh/codex/sessions.json`. It stores project paths, titles (initially the first 36 characters of the task), thread IDs, pins, fork relationships, model and effort, latest token usage, permissions, execution state, and diagnostics for up to 1,000 turns per chat. Diagnostic records exclude prompt text, tool arguments, and output. Handoff and merge records also include request identifiers, parallel scopes, Git base information, group usage and verification digests. The index excludes command bodies, patch contents and execution reports.

The local CLI owns the transcript. The index cannot restore deleted CLI history. Recovery starts with up to 30 recent turns and reconstructs historical diffs from saved patches. Each page retains up to 200 messages and 600,000 characters, with a 32,000-character limit per text item. For turn diffs over 300,000 characters, inspect the changes locally.

For older CLIs, explicitly set `transport: exec` to use `codex exec --json` and `codex exec resume`. This mode runs one task at a time, keeps plugin history in memory, and reports cumulative usage only. Images, queues, steering, interactive questions, approvals, native chat management, diff review, and delegation require App Server mode. A failed task never switches transports automatically.

## Configuration

The plugin searches the host's `PATH` and common installation directories. Hover over the Codex title to inspect the path. To override the defaults, replace `config: {}` in `cordis.patch.yml` or override the corresponding plugin entry in DSH.

```yaml
      config:
        executable: /usr/local/bin/codex
        projects:
          - /absolute/path/to/project
```

| Option | Default and overrides |
| --- | --- |
| `executable` | Automatic detection. Set `DSH_CODEX_BIN` on the host to specify the executable. |
| `projects` | DSH workspaces. An explicit list restricts the picker to those directories. `DSH_CODEX_PROJECTS` accepts one absolute path per line. |
| `agentTools` | The six delegation tools are enabled by default. Launching tasks requires the host's `jobs` service and background job controller. Set `agentTools: false` for a standalone panel. |
| `transport` | App Server by default. `transport: exec` enables legacy mode and skips delegation tool registration. |

Plugin configuration takes precedence over the corresponding environment variables.

## Tests

After editing `client/` in a source checkout, run `npm run build` and include the generated `lib/client.js` with your changes. The script combines the sources in the order defined by `client/entry.js` into the single module loaded by DSH. `npm run check:client` validates syntax and detects stale output. It runs before `npm test`.

Run `npm test` for offline coverage of queues, chat isolation, interactive requests, history pagination, changes, and external service adapters. To include the real CLI with a temporary `CODEX_HOME` and a local simulated model, run `TEST_CODEX=/usr/local/bin/codex npm test`. These tests ran on macOS with Codex CLI 0.180.0-alpha.5.1 from the desktop app.

Optional browser tests use Chrome, Playwright, a temporary DSH profile and Git project, a real CLI, and simulated model responses. Replace the paths below with absolute paths on your machine. Optionally set `TEST_SCREENSHOTS` to a directory for captures.

```sh
export TEST_CODEX=/usr/local/bin/codex
export TEST_DSH="$HOME/.dsh/profiles/node_modules/@deepseek-ai/dsh/lib/bin.js"
export TEST_PLAYWRIGHT=/path/to/node_modules/playwright
node test/browser.cjs
```

Set `TEST_DSH` per suite. The `browser`, `settings`, `tool-timeline`, and `dsh-agent` suites ran on DSH 0.1.5-rc.3 and the remaining browser suites on 0.4.0-alpha.1. Native integrations need a DSH build with the corresponding components. Timeline tests also use `@deepseek-ai/dsh-timeline`.

| Command | Coverage |
| --- | --- |
| `node test/usage.cjs` | Usage, per-turn token counts and speed, pricing, CSV, quota warning, native tabs, narrow layout, drafts and restart. |
| `node test/browser.cjs` | Task switching, unread state, history search, pins, queues, comments, images, source previews, undo and reapply, forks, questions, denied approvals, archives, references, export, diagnostics, simulated quota, goals, subagents, and worktrees. |
| `node test/settings.cjs` | Settings navigation, DSH font size, default access and approvals, archives, reopening, and deletion in a temporary CLI directory. |
| `node test/skills-login.cjs` | Skill import, browser login link and cancellation, simulated credential submission, IME and drafts. |
| `node test/provider.cjs` | Custom API setup, model refresh, authenticated turn, CLI restoration, keyboard, IME, narrow dark layout and draft retention. |
| `node test/cli-update.cjs` | Both settings entry points, local version detection, update confirmation and cancellation, keyboard, IME, narrow dark layout, and draft retention. Update responses are simulated and leave the installed CLI unchanged. |
| `node test/tool-timeline.cjs` | Live progress with tools collapsed, keyboard expansion, drafts, command output, failures, narrow screens, and dark mode. Set `TEST_NATIVE=1` for the native DSH fixture. |
| `node test/background.cjs` | Native task alerts and reclaiming the image budget after archiving a chat. |
| `node test/templates.cjs` | Parameter substitution, draft retention, IME, and narrow dark layout. |
| `node test/native-sidebar.cjs` | File and terminal shortcuts, native tree drag and context menu references, terminal commands, tab reuse, drafts, and returning to DSH. |
| `node test/reply-files.cjs` | Confirmed CLI permissions, a simulated server volume, distinct same-name workbooks, native Excel preview, original downloads, permission changes, keyboard, IME and narrow dark layout. Tested with DSH 0.4.0-rc.1. |
| `node test/plan-questions.cjs` | Native DSH cards in default and plan mode, same-turn replies, single-choice navigation, skipping, IME, language changes, draft recovery, answer review, stop behavior, narrow dark layout, and automatic exit from plan mode. |
| `node test/language.cjs` | Eight languages, following or overriding DSH, draft retention, persisted settings, and effort labels. |
| `node test/workspace.cjs` | Static project title, resizing and saved widths, elapsed visit times, collapse and reopen controls, project switching and grouping, content search, running tasks, archive filters, undo, hover restore, keyboard and IME input, project drafts, and narrow dark layout. |
| `node test/project-picker.cjs` | Folder selection and cancellation, recent projects, workspace switching, draft isolation, branches, and worktree creation on first send. |
| `node test/instructions.cjs` | Read-only viewing, editing, preview, selection, creation, save conflicts, discard confirmation, IME, narrow dark layout, and chat drafts. |
| `node test/turn-navigation.cjs` | Previews, keyboard jumps, draft reload and removal, windowed replies, search, and scroll position across eight CLI turns and 40 simulated older turns. |
| `node test/handoff.cjs` | Set `TEST_HANDOFF` to `direct`, `direct-review` or `direct-menu` to test direct tasks. Use `direct-phase` for phase selection, `reuse` for plan reuse and `TEST_RESTART=1 TEST_HANDOFF=direct-menu` for restored files. Default covers planning, native DSH edits, read-only verification, rework, task progress and cancellation in a temporary workspace. Both models use local fixtures. Set `TEST_HANDOFF` to `auto`, `limit`, `zero`, `pause`, `background`, `occupied`, `catalog`, `parallel`, or `budget` to exercise the automatic flow. |
| `TEST_HANDOFF=parallel node test/handoff.cjs` | Suggested scopes, two worktrees, overlapping files, cancellation, selective merge, combined review and edits during verification. |
| `TEST_HANDOFF=checks node test/handoff.cjs` | Project checks, failed tests overriding a pass, rework and DSH change snapshots. |
| `TEST_HANDOFF=cross node test/handoff.cjs` | Patch selection and filtering, both model calls, common lines, narrow layout and draft insertion. |
| `TEST_RESTART=1 TEST_HANDOFF=direct node test/handoff.cjs` | Real host restart and explicit report recovery without replay. |
| `node test/review-images.cjs` | CLI features, persistent review marks, commit picker, image retrieval and draft reuse. |
| `node test/schedule.cjs` | Native automation navigation and draft transfer without submission. |
| `node test/native-ui.cjs` | DSH settings and fonts, permissions, menus, images, tools, links, approvals, diff comments, native progress, task trees, keyboard interaction, and drafts. Subagent cards use simulated snapshots. |
| `node test/timeline.cjs` | Auto-expand preferences, workspace docking and width restoration, precision, segments, multiple trees, chat isolation, narrow dark layout, and IME drafts. |
| `node test/dsh-agent.cjs` | All six delegation tools, live panel updates, follow-ups, stopping, review notifications, and real edits in a temporary Git project. Both models are simulated locally. |

Cloud submissions and OAuth responses use test doubles. These tests do not submit live cloud tasks or authorize real accounts.
