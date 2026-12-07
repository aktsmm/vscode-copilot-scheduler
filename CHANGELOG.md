# Changelog

All notable changes to the "Copilot Scheduler" extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.27.2] - 2026-12-08

### Fixed

- When a task with **Let this task use scheduler tools** runs on the Copilot CLI or the Chat route, the log now says that the tools were skipped, as the documentation already stated. Previously only Agent Host runs logged the reason.

## [1.27.1] - 2026-12-08

### Changed

- **Let this task use scheduler tools** is now on by default for tasks created in the task editor (existing tasks, tasks created through Chat tools and tasks a run creates stay off, so nesting is still one level). A task that has the option no longer fails when the tools cannot be offered: on the Chat route, with the Copilot CLI, in an existing chat, in a continued session, or when the Agent Host does not accept them, it runs normally without the tools and the reason is logged. Saving the option together with the Copilot CLI or an existing chat is no longer refused. The tool definitions add about 2,000 tokens to each run; untick the option for tasks that do not need them.

## [1.27.0] - 2026-12-08

### Added

- A scheduled run can now use the Scheduler's own tools (#22). Turn on **Let this task use scheduler tools** in the task's Advanced section (off by default, task editor only) and the run's Agent Host session gets `scheduler_query` (read-only) and `scheduler_manage`, so a cheap daily check can create a one-time task on a stronger model only when there is work. `scheduler_manage` is limited to creating one-time workspace tasks (`runAt` required, deleted after they run, never bound to an existing chat, at most 3 per run) and deleting tasks created by the same run; created tasks cannot use the tools themselves. The tools are registered as client tools of the Agent Host session, so the task must run through the Agent Host in a new session. It fails, instead of falling back, with the Chat route, the Copilot CLI, an existing chat, a continued session or no Agent Host. Saving a task that combines the option with the Copilot CLI or an existing chat is refused, and a task that is saved just as the run ends is removed again.

## [1.25.2] - 2026-11-27

### Fixed

- An Agent Host run or queued message no longer fails right away with "does not offer the requested model" when the Host's model catalog is briefly incomplete (for example just after VS Code starts). The model is looked up again on fresh connections up to three times, 3 seconds apart, before it is refused. Nothing is sent during these checks.
- When the Host refuses a model option value, the message now names the value and the values the model accepts, so a rejected reasoning effort can be traced.

## [1.25.1] - 2026-11-22

### Added

- When a run fails, the warning now names the task and offers **Open Task Settings** next to **Copy Prompt**. Attachment, prompt-file and skill checks that block a run offer the same button, and an automatic run does not repeat an identical warning (a changed missing-file list, a manual run, or a different failure warns again).

### Fixed

- Opening task settings from a warning no longer discards unsaved edits in the task editor: switching to a different task asks first, and late template, file or save results cannot overwrite what you typed.
- A fail-closed Agent Host failure no longer shows the same warning twice.

Same changes as Stable 1.24.1.

## [1.25.0] - 2026-11-22

### Changed

- **Breaking:** replace the five scheduler write tools (`scheduler_create_task`, `scheduler_update_task`, `scheduler_delete_task`, `scheduler_run_task`, `scheduler_set_task_enabled`) with `scheduler_manage` and an explicit `action`, and retain `scheduler_query`. The old tool IDs are no longer registered, so existing instructions and automations must migrate to the new tool; VS Code approval saved for it may cover every action, including run and delete. Invalid input now names the offending field. Create/update results include bounded skill diagnostics (`skillResolution`). Same change as Stable 1.24.0.

## [1.23.0] - 2026-11-20

### Added

- A per-task `Timeout` for Agent Host and Copilot CLI runs, in the task editor and as `timeout` in `scheduler_create_task` / `scheduler_update_task`: follow the settings (default), off (never stop this task), or on with its own minutes (1–720; empty uses the configured minutes). When a task's own timeout stops a run, the message says so instead of naming a setting.

### Changed

- The task editor's model list no longer stays on "Default" only when Copilot Chat had not registered its models yet (for example right after startup). While the editor is open and the list could not be loaded, it asks again every 30 seconds, up to five times; the reload button still starts over.
- Overlapping automatic runs of a recurring task are now allowed by default. A run that is still going no longer makes later occurrences skip, which matters now that timeouts are off by default. Recurring tasks saved without a setting are switched to allowed once (a notice appears after they are saved); there is no record of who had chosen "not allowed" before, so check tasks that must not overlap and turn the option off when editing. Manual runs, one-time tasks and runs in the same chat (which queue) keep their guards.

## [1.21.0] - 2026-11-20

### Changed

- Agent Host runs and Copilot CLI runs are no longer stopped after a fixed time by default. Each timeout is now a separate setting that is off by default: `copilotScheduler.agentHostTimeoutEnabled` with `copilotScheduler.agentHostTimeoutMinutes`, and `copilotScheduler.cliTimeoutEnabled` with `copilotScheduler.cliTimeoutMinutes` (previously 60). The minutes settings now default to 180 and apply only when the matching option is on. If you had set the minutes yourself and did not set the new option, that timeout stays on with your value.
  - Agent Host: with it off, a run stuck waiting for input or authentication keeps running until you act, and a recurring task skips its later occurrences meanwhile (the input-needed notification still appears). Before a message is sent, a stuck step still stops after 10 minutes, and watching a queued message for input requests ends after 12 hours.
  - Copilot CLI: with it off, a manual run waits until the CLI exits. Closing VS Code still stops the CLI.
- An Agent Host run that ends by timeout now says which limit applied, in your language: the configured minutes and `copilotScheduler.agentHostTimeoutMinutes` for a cancelled run, or that the message was not sent in time. Before, it showed an English message without a setting name.

## [1.19.0] - 2026-11-20

### Changed

- The task editor shows the shared model and the Agent Host model ID side by side, with a note that the Local harness is planned for removal in February 2027 (the Chat view is not affected). The Host model list loads when the form opens; Refresh stays available and nothing is selected automatically.
- Model fallback is now set per task. New tasks have it on. Choose an explicit Chat replacement, an explicit Agent Host replacement ID, and whether automatic selection prefers a different provider and family (default) or the same. Fallback happens only before dispatch, when the current catalog shows the saved model is gone; a model that still resolves keeps resolving as before. Existing tasks with fallback on move to this policy (a one-time notice is shown); tasks with it off stay off. Model options and thinking effort are not carried over. `copilotScheduler.modelFallbackChain` is kept for older versions and is not used by migrated tasks.

## [1.17.1] - 2026-11-20

### Fixed

- Agent Host runs failed with "The Agent Host dispatch safety store is unavailable" on every run (scheduled and manual) since 1.17.0 (Pre-release; Stable 1.16.0 was affected the same way). VS Code 1.147 reports the local global storage folder with the `vscode-userdata` scheme, which the dispatch record check rejected. The check now uses the folder's file-system path. Nothing was sent to the Agent Host in those runs, so re-running them is safe.
- When that store really is unavailable, the run is now reported as a failure that was not dispatched, instead of "outcome unknown, may still be running".

## [1.17.0] - 2026-11-19

### Changed

- **Breaking:** removed the window-wide automatic-run limit. `copilotScheduler.maxConcurrentAutomaticRuns` is now ignored (remove it from `settings.json` manually; it is not edited for you). Separate tasks run in parallel, still bounded by `maxDailyExecutions` and the per-task daily limit. Multiple runs in the same folder can conflict; use the worktree option when isolation matters.
- New Agent Host sessions no longer wait for each other. Continuing a session targets the last session whose start was confirmed. Messages to the same chat are queued, never injected into a running turn; queue acceptance is not completion.
- A recurring task skips an occurrence while its previous run is still going, as before. A new per-task **Allow overlapping automatic runs** option lets each occurrence run (in parallel in new sessions, in order in one chat).
- The task form is reorganised: advanced options are collapsed and the Copilot CLI controls are hidden by default (`copilotScheduler.showCopilotCliControls`). Saved CLI settings are kept on save, duplicate and test run.

### Added

- Notify when an Agent Host chat waits for input, approval or authentication, or when a queued message is held after a failed or cancelled earlier turn. Scheduler never answers or resends for you.
- Record each Agent Host dispatch before sending. If an earlier send has an unknown outcome, later sends to that chat stop until its end is confirmed, including after a restart or in another window. When it cannot be confirmed, check the chat and history, then choose a new session or chat.
- Explain the Agent Host "static system messages and tool definitions exceed this model's context budget" failure: choose a model with a larger context window or reduce enabled tools and MCP servers. It cannot be checked before the run.
- A global task or test prompt needs exactly one local folder in the window for an explicit session location; otherwise the run stops before sending and the history says what to change.

### Notes

- Native Agent Host modes (`plan`, `autopilot`) are not offered: the Host does not report whether a mode was applied, so a run could not be verified.
- Verified with the full automated suite and an installed-package activation check on VS Code 1.147.0 (Windows). Parallel runs, queued chats and input notifications were exercised against a simulated Host, not a live chat run.

## [1.15.0] - 2026-11-19

### Added

- Choose the existing folder or a new Git worktree for new Agent Host sessions per task, through the task form or Chat tools. Unset tasks keep the existing Host default.
- Validate the requested isolation against the Host configuration and the created session before dispatch. Unsupported or ignored choices block the run without falling back to another chat.
- Preserve the original location when continuing an existing session, and distinguish confirmed new-session configuration from a creation preference that does not apply to a resumed session.

### Notes

- Verified with the installed Pre-release package on VS Code 1.147.0 (Windows), including a one-time scheduled run and an unset task, using GPT 6.2 Sol via Codex Bridge and a synthetic Git repository. VS Code 1.146 was confirmed only from the Host's configuration source. A Host-reported model ID is not independent backend verification.

## [1.13.0] - 2026-11-18

### Added

- Select and save an explicit Agent Host model ID for BYOK providers, including Codex Bridge. Chat tools can list Host IDs and set the binding.
- Add an opt-in per-task guard against Agent Host-to-Chat fallback; directly selected Chat, Local, remote and CLI routes are unchanged.

### Fixed

- Stop applying the CLI-only model restriction to Agent Host requests. Recheck the selected Host ID and model options against the live catalog before dispatch.
- Distinguish the requested model, Host-reported ID and unverified backend in execution history. A matching report does not prove which backend or account served the request.
- Show queued messages as queued, rather than dispatched, in the execution history list.
- Clarify in the task form and Chat tools that Host catalog membership does not prove a model/ID match.
- Prevent duplicate Agent Host turn dispatch and fail promptly if a dispatch guard returns without sending.
- Confirm queued messages only from the matching Agent Host dispatch, ignoring stale or unrelated acknowledgements.

### Notes

- The release workflow now blocks on `npm audit --omit=dev` and reports the full audit without blocking. This is a temporary exception for GHSA-fc5q-39xc-vjpf (picomatch <= 4.0.7, no patched release, development tooling only; the packaged extension is unaffected). Restore the single blocking audit when a patched picomatch is published.

## [1.9.7] - 2026-11-16

Pre-release build with the Stable 1.10.1 changes: tasks run through the Agent Host by default, and a task can be bound to an existing Copilot chat. Development dependencies were updated to clear npm audit findings. The proposed `languageModelSystem` API declaration is unchanged. The notes below describe the Stable changes included in this build.

## [1.10.0] - 2026-11-16

Tasks now run through the Agent Host by default, so the model, reasoning effort, context size, custom agent and attachments set on a task are applied, and the model that really ran is recorded. The older chat route remains available.

### Added

- Tasks can be bound to an existing Copilot chat (Webview selector and `targetChatId` / `scheduler_query kind=list_sessions` in Chat tools). The prompt is queued as a pending message through the Agent Host without interrupting an active turn; the binding is revalidated on save and before dispatch, workspace tasks must match the chat's sole workspace, and the task never falls back to another route. History shows `queued`.
- **Agent Host route** (default). A task is sent to the Agent Host that VS Code runs for the Copilot harness, over the [Agent Host Protocol](https://microsoft.github.io/agent-host-protocol/), instead of being typed into a chat window. Verified on VS Code 1.146: the requested model is the model that ran (Claude Sonnet 5.5 and GPT-5.6 Luna), a continued run can use another model, and a custom agent and an attachment take effect. The execution history records the requested and the reported model, and a warning appears when they differ (Auto is not compared).
- **Continue** keeps using the last Scheduler session of the task's folder while VS Code stays open; a new session starts after a restart. Runs that share a session never overlap.
- Settings `copilotScheduler.executionRoute` (`agentHost` by default, or `chat`), `copilotScheduler.executionFallback` (`chat` by default, or `fail`), `copilotScheduler.agentHostAutoApprove` (default on, so unattended tasks can use tools), `copilotScheduler.agentHostOpenSession` (default on: open the session as an editor tab) and `copilotScheduler.agentHostTimeoutMinutes` (default 60). The last two are machine-scoped, so a workspace cannot change them.

### Changed

- **Fallback**: when the Agent Host cannot take a task (no running host, or a model, custom agent such as an `@workspace`-style agent or `/ask`, option or attachment it cannot apply, or a Codex-bridge model), the task runs through the chat route and the execution history records why. Set `executionFallback` to `fail` to run nothing and show a warning instead. A run that already started in the Agent Host and failed is never run a second time.
- The chat route is used regardless when `sessionHarness` is `local`, in a remote window, and for tasks that run with the Copilot CLI (the task's own option takes priority).
- A scheduled Agent Host run does not hold up the scheduler tick, like a Copilot CLI run: it keeps one automatic-run slot until it ends (see `copilotScheduler.maxConcurrentAutomaticRuns`).
- The note under the task form's model selector now explains the Agent Host route and the fallback.

### Notes

- Scheduler finds the Agent Host through VS Code's local endpoint registry, an internal VS Code format. It checks the entry's schema and protocol version, and treats anything unexpected as "no host".
- Scheduler opens the Agent Host session as an editor tab once the run has started (`workbench.action.chat.openSessionInEditorGroup` with the session as `agent-host-copilotcli:/<id>`, verified on VS Code 1.146). If VS Code changes the command, the run is unaffected and only the tab is missing. The session also appears in the session list of the task's folder.
- The WebSocket connection is made directly over the host's named pipe: the extension host replaces `http.request`, which made a WebSocket library ignore the pipe and connect to `localhost:80`.
- Reasoning effort and context size are applied by the Agent Host (measured on VS Code 1.146 with Claude Sonnet 5.5: effort `low` produced no reasoning and 50 output tokens, `max` produced reasoning and 119; a prompt over 200K tokens was rejected with context size 200K and completed with 1M). Without a task setting the host's default applies (1M for Claude Sonnet 5.5).

## [1.8.11] - 2026-10-20

## [1.9.6] - 2026-10-20

Marketplace Pre-release (`marketplace-preview-v1.9.6`). Same content as Stable 1.8.11. The task form's Local and Global options now list skills instead of prompt files, in line with Copilot (Agent Host) sessions, which use skills and not `*.prompt.md`. A task can also run through the Copilot CLI so its model is applied. Tasks without these options are saved and run as before.

### Added

- **Run with the Copilot CLI** (task form, opt-in). A task that has a model and this option runs as a background `copilot -s --output-format json --model <id>` process (prompt on stdin) instead of a chat session, because an Agent Host chat session ignores the task's model. Without a model or without the option the task runs in chat as before. The CLI does not run `/skill` in prompt mode, so Scheduler puts the skill's instructions and folder in front of the arguments. The execution history records the requested model, the model the CLI reported and the premium requests used. Attachments, detailed model options and a custom agent are not supported, and the option cannot be set from Chat tools.
- Settings `copilotScheduler.cliPath`, `copilotScheduler.cliAllowAllTools` (default off: the CLI cannot ask for approval in the background, so tools are refused) and `copilotScheduler.cliTimeoutMinutes` (default 60). They are machine-scoped, so a workspace cannot change them.
### Changed

- **Prompt Type**: "Local Template" and "Global Template" are now **Local Skill** and **Global Skill**. Local lists the skills of your workspace folders and Global lists your own skills (`~/.copilot/skills`, `$COPILOT_HOME/skills`, `~/.agents/skills`, `~/.claude/skills`); Free Input still lists both. The skill list, its **Show all skills** toggle and `copilotScheduler.skillTemplates` work as before. When no skill is found, the list says so.
- A skill chosen under Local or Global is saved as a normal inline prompt (`/skill-name arguments`) with its skill reference, so the saved task format is unchanged. Editing a task puts it back under Local or Global by the skill's location, and the prompt stays editable so you can write the skill's arguments.
- Prompt files remain available as "Prompt file (older format)" and appear only when a Local or Global prompt file exists. Choosing a skill clears a chosen prompt file and the other way round. Tasks saved with a prompt file are unchanged; the task list and quick pick now label them "Local Prompt File" / "Global Prompt File".
- A Local or Global task with neither a skill nor a prompt file now asks you to select one.

### Notes

- `~/.claude/skills` is read for compatibility but is not a documented GitHub Copilot CLI path (documented: `.github/skills`, `.claude/skills`, `.agents/skills`, `~/.copilot/skills`, `~/.agents/skills`).
- **Test prompt** now follows the "Run with the Copilot CLI" checkbox, so testing runs the same way as the saved task.
- A task whose model is not a Copilot model (for example a Codex bridge id such as `default::gpt-6-luna`) is refused up front with a clear message instead of failing inside the CLI.
- A scheduled Copilot CLI run no longer holds up the scheduler tick: other due tasks and the recording of quick runs proceed, while the CLI run keeps one automatic-run slot until it ends (see `copilotScheduler.maxConcurrentAutomaticRuns`).
- Closing VS Code (or unloading the extension) stops any Copilot CLI run that is still going, so no `copilot` process is left running unattended.
- The model set for a task is still not applied in Copilot (Agent Host) sessions (see the README). Of the VS Code 1.142 commands inspected, the one that starts a new Copilot session in place (`openNewChatSessionInPlace.copilotcli`) accepts only a position, not a model or prompt, so it cannot carry the model either.

## [1.9.5] - 2026-10-19

Marketplace Pre-release (`marketplace-preview-v1.9.5`). Skills in the task form get clearer, safer and more accessible. Runtime activation and provider-model consent are still separate requirements.

### Fixed

- Skill descriptions and argument hints no longer carry control, zero-width or bidirectional-override characters, which could disguise text in the task form or in the skill list handed to Chat. Skill names are never rewritten, so a hidden character cannot make a name match.
- `#scheduler_query` `kind=list_skills` now states that skill descriptions are data, not instructions.

### Changed

- The skill note under the task form's skill list is now announced by screen readers when it changes, and the skill list is linked to it so the note is read with the list.
- The task form's skill list now makes the two kinds of skill easy to tell apart. When skills that run only when invoked (`disable-model-invocation: true`) and skills the model may also use on its own are listed together, they are split under their own headings, and the note under the list states the selected skill's kind.

## [1.9.4] - 2026-10-18

Marketplace Pre-release (`marketplace-preview-v1.9.4`). Runtime activation and provider-model consent are still separate requirements.

### Added

- Opt-in model fallback. A task can now be set to fall back to another model when its saved model is unavailable. The first model in the new `copilotScheduler.modelFallbackChain` setting (default: HydraFusion, then Auto; up to 5 entries; `[]` disables) that exists in the live model catalog is used instead. Entries match by id, name or family and ignore separators.
- The task form has a **Fall back to another model if the selected model is unavailable** checkbox, and `scheduler_create_task` / `scheduler_update_task` accept `modelFallback`.
- The substitution is shown in a notification and recorded in the execution history as `Model fallback: <requested> -> <used>`.
- Skills in the task form. A new group lets you insert an Agent Skill into the prompt as `/skill-name`; the rest of the prompt is passed to the skill as its arguments. Skills are read from `.github/skills`, `.agents/skills`, `.claude/skills` (local, trusted workspace folders) and `~/.copilot/skills` (or `$COPILOT_HOME/skills`), `~/.agents/skills`, `~/.claude/skills`. By default only skills with `disable-model-invocation: true` are listed; the setting `copilotScheduler.skillTemplates` (`explicit` / `all` / `off`) and a **Show all skills** toggle change that. The prompt text is what runs, so tasks stay compatible with older versions.
- `#scheduler_query` `kind=list_skills` lists the Agent Skills a task prompt can run as `/<name> <arguments>` (name, scope, description, `argumentHint`, `explicitOnly`), without folder paths, so Chat does not guess skill names.
- Before a run, a task's saved skill is checked: a skill that is gone, exists in several places at the same level, or lives in an untrusted workspace stops the run with an explanation instead of sending `/skill-name` anyway.
- Setting `copilotScheduler.sessionHarness` (`auto` by default). `local` is experimental: runs that start a new chat session use `workbench.action.chat.newLocalChat` and are not sent if that command fails. `auto` leaves the session type to VS Code. Scheduler does not change VS Code settings and cannot force a Copilot (Agent Host) session.
- A note under the task form's model selector, plus README sections, describing what was observed on VS Code 1.142: a specific model chosen for a task was applied in Local sessions; in Copilot (Agent Host) sessions the model, reasoning effort and context size were all ignored (measured). Auto and HydraFusion are not confirmed in either.

### Fixed

- A saved model that no longer exists is no longer resolved to Auto when only its family is known. Auto reports the family of the model it currently routes to, so it is now matched only when requested by id or name.
- A task that selects Auto is now looked up by id and vendor only. Its family and version change with its routing, so including them could miss it.
- Skills added, edited or removed while the panel is open now appear in the task form's skill list without reopening it. Skill folders are watched, a change to `copilotScheduler.skillTemplates` or granting workspace trust refreshes the list, and bursts of file events (for example a checkout) are coalesced into one refresh.
- The auto-mode hint is no longer prefixed to a prompt that starts with a slash command (for example a skill). A prefixed hint stopped the command from being recognized.

### Changed

- The model fallback texts now state that HydraFusion is skipped unless the model list includes it, and that the replacement may not be applied in Copilot (Agent Host) sessions.

### Notes

- Default behavior is unchanged: without the opt-in an unavailable model still stops the run. Fallback is used only when the live catalog is readable and the model is missing; a rejected dispatch is not retried, and detailed model options and legacy thinking effort are not carried over to the fallback model.
- On VS Code 1.142 the Copilot (Agent Host) harness ignored the model, reasoning effort and context size chosen for a task; choose the model in the chat window there.

## [1.9.3] - 2026-10-15

Marketplace Pre-release (`marketplace-preview-v1.9.3`). Runtime activation and provider-model consent are still separate requirements.

### Added

- Pre-release builds add Scheduler to `enable-proposed-api` in `argv.json` at startup (setting `copilotScheduler.autoEnableProposedApi`, on by default). Existing entries and comments are kept, the file is created if missing, and the write is atomic. Skipped on remote/web hosts and outside production mode. Detailed options still need a full VS Code restart; a window reload does not apply the change.
- Task form: Add Automatically (with confirmation) and Learn more buttons. The setup and permission notes are shortened and point to the setting for details.

### Changed

- Stable and Pre-release wording is unified in the task form, error messages and README. The retired GitHub-only Preview 1.9.0 link is removed.
- The task form's channel button opens this extension's details page in VS Code, where **Switch to Release Version** is offered, and falls back to the fixed Marketplace page if that command is unavailable. It does not install an extension or grant permission.
- The README starts with a version-neutral Stable and Pre-release section, including the command-line way to switch channels. The Pre-release manifest is no longer described as a local-only build, and publishing details moved to Release Automation.
- The legacy thinking-effort note is labelled Experimental instead of Preview to avoid confusion with the release channel.

## [1.9.2] - 2026-10-15

Marketplace Pre-release candidate (`marketplace-preview-v1.9.2`). Packaged and published with `--pre-release`; the only explicitly approved publishing-validation exception is `languageModelSystem`. Stable remains on its normal release channel. Runtime activation and provider-model consent are still separate requirements.

### Changed

- Added a dedicated Marketplace Preview publishing route while keeping GitHub-only Preview and Stable routes independent. No all-API allowance or disabled verification is used.
- Kept the shared extension display name; the Marketplace Pre-release property identifies this channel. VS Code can offer Switch to Pre-Release Version when publication is accepted.

## [1.9.1] - 2026-10-15

GitHub-only Preview release (`preview-v1.9.1`); Marketplace Stable remains 1.8.7. The proposed System API declaration and explicit host-activation requirement are unchanged.

### Added

- A fixed Stable distribution link in the task form, without installation or permission changes.

### Fixed

- Shared Stable/Preview option gates retain Preview detailed-option writes. Stable rejects new detailed overrides and rebinding before persistence, while identical saved-map echoes retain values without mutating caller input; explicit inheritance remains available.
- Updated Stable rollback instructions to 1.8.7 and separated installed API declaration, effective host permission and source-model consent.

## [1.9.0] - 2026-10-15

GitHub Preview release (`preview-v1.9.0`) from `preview/system-api`; not published to VS Code Marketplace. This build retains the proposed System API declaration and requires explicit host activation. It uses the stable extension ID, so installing it replaces the stable version in that profile.

### Added

- The task form explains unavailable detailed options and offers an Open Runtime Arguments button only on supported, declared but unenabled hosts. It shows the extension-specific setting and full restart instructions without writing settings, granting permission, or changing task overrides.

### Fixed

- Unavailable or invalid option schemas retain their explanatory note even after API activation, without inventing detailed inputs. Activation guidance appears only when needed; models with a valid schema confirming no options do not show an unnecessary setup action.

- Model refresh preserves keyboard focus on activation guidance that remains visible; focus returns to the model selector only when inputs are rebuilt or focused actions disappear. Stale setup guidance is cleared when the selected model becomes unavailable.

- Marketplace release verification rejects proposed API declarations in the packaged VSIX before publication, while local build verification remains available for authorized development candidates.

- Detailed model inputs require both supported host APIs and effective System permission again; legacy shared-setting choices remain independent and saved overrides stay read-only without permission. Bilingual UI guidance distinguishes effective API permission, declaration and provider-model consent instead of suggesting an explicit participant enables the form. The local development manifest declares `languageModelSystem` for authorized testing only, not Marketplace publication or automatic permission grants.

## [1.8.5] - 2026-10-15

### Changed

- Documentation only: the 1.8.4 notes now record the agent selector's "Default behavior" wording. No runtime change from 1.8.4.

## [1.8.4] - 2026-10-15

### Changed

- The agent selector's empty choice is now labelled "Default behavior" (was "None"), and its help text states that the prompt's `agent:` setting is used when present, otherwise the default behavior. Agent execution and precedence are unchanged.

### Fixed

- Detailed model options and legacy reasoning choices no longer disappear on ordinary installs without System API permission. The picker shows detailed inputs whenever the host supports dynamic execution (VS Code 1.141 or later); System permission is checked only at execution, where tasks with explicit options and no explicit chat participant still stop before dispatch. Legacy efforts are not auto-migrated without permission, and legacy variant changes apply again on hosts without dynamic support while saved overrides stay intact. The explanatory note now states the explicit chat-participant requirement instead of implying the inputs are unavailable.

## [1.8.3] - 2026-10-14

### Fixed

- Legacy explicit reasoning settings are not automatically migrated into native dynamic overrides without effective System permission; inherited/default migration and existing explicit maps remain intact. Unpermitted variant events retain saved overrides.
- VSIX verification can now install the selected archive into an isolated profile without development mode and check the real permission-none tool contract. It uses archive identity/version, handles spaces and inherited startup hooks, verifies package stability, and synchronizes window/process shutdown before owned cleanup.
- Configured-model lifecycle now cancels pending preparation, dispatch, stream reads and token counts on caller cancellation or provider disposal. Shared token preparation survives an individual caller's cancellation; stale catalog preparation and replaced provider generations are rejected without late requests or progress.
- Detailed model editing and native System forwarding now share the effective API-permission check. Declaration alone does not enable them; saved overrides remain read-only without permission and can be cleared only through the explicit inherit action. UI and bilingual documentation distinguish API permission from provider-model access approval and explain possible restrictions after API changes.
- Copilot CLI groups are excluded by provider identity as well as legacy model labels, covering `copilotcli` and `agent-host-copilotcli` without hiding ordinary Copilot, Codex Bridge, BYOK or local providers. Saved selections are not cleared or substituted.
- Explicit model selections and legacy reasoning effort stop on dispatch failure without dropping options, removing selectors, retrying attachments or falling back to legacy text commands. Unset options still inherit existing settings; saved explicit values remain unchanged.
- Unset legacy reasoning effort no longer synchronizes or clears shared per-model settings during execution; only explicit legacy choices enter that write path.
- Explicit dynamic model options stop before default Chat, built-in modes and custom-agent dispatch when system instructions cannot be forwarded with stable API permissions. Saved options and selected providers remain unchanged; no shared-setting rewrite or silent fallback is introduced.
- Compatible Chat routes retain User/Assistant/tool forwarding. System is forwarded unchanged only when Scheduler has effective API permission; unsupported roles are blocked before source lookup, requests or token counting. Permission-aware UI and verification distinguish declared APIs, runtime authorization and provider-model access approval; publication alone does not grant proposed API access.

## [1.8.2] - 2026-10-09

### Fixed

- Empty model catalogs and unavailable saved models invalidate stale editable options and preview notices while preserving typed overrides for recovery. Legacy variant changes resolve the selected effort rather than silently switching to inheritance; rebuilt or hidden controls restore keyboard focus to the model selector.
- Supported model options appear directly without a schema-mode checkbox. Both reasoning-preview notice lines are hidden unless usable legacy reasoning choices are active.
- Legacy task settings migrate through schema-confirmed equivalents on supported hosts during model healing, editing, tool resolution and execution. Unmatched compound modes and invalid stored values are preserved rather than guessed or silently reset.

## [1.8.1] - 2026-10-09

### Added

- Schema-derived model option controls and typed `modelConfiguration` values execute through immutable task-configured models on VS Code 1.141 or later. Reasoning, speed and context choices are fixed per request to the original provider without shared-setting writes. Chat/Agent tools, streaming and cancellation are forwarded; invalid/unavailable settings stop without fallback or automatic resend.

### Fixed

- Advertised zero context settings retain the source model's usable input budget instead of registering a zero-token relay; the raw zero option is still forwarded unchanged.

- Configured execution verifies returned provider/model/pinned-version identities, including internal relay registration, before downstream calls while preserving unversioned source compatibility and caller-owned request options.

- Configured-model requests recheck cancellation across source/schema preparation, response-stream completion and token-count results, preventing late-cancelled calls or success reports without weakening fixed settings or retry safety.

- First task saves create missing storage parent directories before acquiring the cross-window task lock.
- Dynamic configuration values retain numeric types through edits, duplication and reload; invalid or unavailable saved choices do not silently select a replacement.
- Invalid stored model options remain unchanged in the editor until an explicit repair action; failed or superseded catalog refreshes cannot leave stale dynamic options active. Secret-marked schema options are not exposed as task choices.
- Reselecting an unchanged model/provider preserves dynamic task settings; provider-only identity changes clear inherited overrides, and direct empty-model resets clear all saved model metadata.

## [1.8.0] - 2026-10-09

### Added

- Models registered with VS Code Chat by additional providers are selectable in provider-separated groups. Scheduler create/update tools accept `modelVendor` to retain the requested provider.

### Fixed

- A failed Copilot-only catalog lookup no longer prevents discovery of other providers; a failed full lookup retains available Copilot models.
- Model resolution prefers exact opaque ids and refuses ambiguous cross-provider id, alias or name matches, including startup healing and execution.
- Explicit additional-provider selections block unavailable or rejected dispatches instead of silently retrying with a default or different provider. Tool warnings describe this behavior, and bilingual docs include an isolated-profile smoke checklist.

### Security

- Updated development-only packaging tool `@vscode/vsce` to 4.0.0, removing the vulnerable `secretlint`/glob dependency chain identified by the release audit. The packaging tool requires Node.js 22 or newer.

## [1.7.6] - 2026-10-01

### Fixed

- File-backed prompts no longer silently become inline copies when saving unrelated edits, including CRLF prompt files. The form hides file-backed prompt text and retains the selected file and open-file action; switching to Inline is explicit.
- Rejected scope or attachment updates leave the original task unchanged in memory, preventing invalid edits from leaking into a later save.
- Task creation/updates, template loading, prompt resolution and attachment normalization reject NUL-containing paths before treating them as allowed or persisting them.
- Cron date collection stops as soon as the requested results are available, avoiding unnecessary iterator advances and errors after the final result. Non-finite result counts are rejected before starting iteration.

### Security

- Updated development-only transitive dependencies to patched versions of `brace-expansion` (1.1.21 / 2.1.7 / 5.0.12), `fast-uri` (3.1.8) and `markdown-it` (14.3.2).

### Internal

- Execution history regression tests now cover rejected-write recovery, best-effort recording, preservation of existing entries, and ordering while persistence is still in flight.

## [1.7.5] - 2026-09-28

### Fixed

- One-time task dates now reject invalid or nonexistent calendar dates in the form, with a localized field error instead of silently shifting the date or failing during conversion.
- Short-cron warnings appear after a successful task creation or schedule change, not when saving an unrelated edit or cancelling creation.

## [1.7.4] - 2026-09-26

### Added

- One-time tasks accept an ISO 8601 `runAt` instead of cron in the task form and create/update tools. After dispatch, they disable by default or delete after saving their execution history; missed runs follow the existing catch-up policy.
- Task lists and history retain the one-time schedule, and Chat tools report the applied after-run action.

### Fixed

- Completed one-time tasks refuse a second dispatch with rescheduling guidance instead of a misleading "already running" message. Manual-run confirmations and results show whether the task is disabled or deleted.
- Transient task-save failures restore persisted state before retrying a deletion or accepting another task mutation, preventing unsaved enablement and lost task changes.

## [1.7.3] - 2026-09-23

### Added

- GPT-6 Sol now offers explicit `none`, `low`, `medium`, `high`, `xhigh`, and `max` reasoning levels in the model picker and scheduler tools. GPT-6 Astra and Luna offer the conservative `low`, `medium`, and `high` options.

### Fixed

- Auto and internal utility model IDs no longer inherit reasoning-effort options from the model named in their metadata.

### Internal

- Create/update tool schemas are tested against the runtime reasoning-level list. Migration and recovery tests now wait for startup saves and verify the stored tasks before deleting test storage.

## [1.7.2] - 2026-09-23

### Fixed

- `scheduler_update_task` now rejects array-valued `updates` before mutation instead of accepting an empty array as a successful no-op. Invalid update shapes return an explicit object-type validation error.
- Success notifications now restart their display and fade timers when another task is saved, preventing an earlier notification from hiding the latest one prematurely.

### Internal

- Release verification now compares packaged runtime, Webview, localized strings and icons byte-for-byte with the build, and checks the complete package manifest structurally. It rejects stale same-name payloads and incorrectly cased runtime paths before publishing.

## [1.7.1] - 2026-09-23

### Changed

- Changed `copilotScheduler.manualRunNextRunPolicy` to default to `fromNow`, including the fallback for invalid values. After a successful manual dispatch, the next run is recalculated from the current time instead of advancing past an existing future occurrence. Explicit `advance` selections still advance past an existing future run and fall back to the current time when none exists.

## [1.7.0] - 2026-09-22

### Added

- Added `scheduler_run_task` to dispatch an existing task once from Copilot Chat without enabling its schedule, with workspace/trust/write gates, bilingual confirmation, and explicit dispatch-only results.

### Fixed

- All LM write tools reject cancellation before starting. Confirmation text safely displays task names, IDs and other values without interpreting injected Markdown.
- Duplicate manual runs no longer clear the active run marker or consume its prompt audit metadata. The guard remains active through history recording.
- Run-tool save failures report that the prompt was already dispatched and must not be retried automatically; unknown outcomes are explicitly marked unsafe to retry. The tool stays registered even when its runner is unavailable.

### Internal

- VSIX verification now requires the Activity Bar icon as well as the Marketplace icon; a missing-icon regression fixture prevents shipping an invisible sidebar entry.
- Release and validation-only workflows now run the dependency audit against the public npm registry before packaging.

This release also includes the changes listed for 1.6.0, whose Marketplace publication failed.

## [1.6.0] - 2026-09-21

### Internal

- Manual release workflows now default to validation without publishing, serialize branch/tag runs, and reject empty lockfiles in the registry gate.
- Updated vulnerable transitive development dependencies within their existing version ranges; the dependency audit reports no known vulnerabilities.
- VSIX verification now requires the Japanese README and Marketplace icon as well as the runtime entry points.
- Test runner now forwards `--grep` / `-g` into the isolated VS Code suite, rejects invalid arguments before launch, and fails on zero matching tests. Unfiltered runs explicitly clear inherited test filters.

### Added

- Added `missedRunPolicy` (`runOnce` by default, or `skip`) and `maxConcurrentAutomaticRuns` (1 by default, range 1-10). The concurrency limit covers automatic prompt dispatches including jitter in one window, not model response completion or manual runs.

### Fixed

- Task panel tabs now support Left/Right and Home/End navigation, maintain a single tab stop, and move focus out of inactive tabs or hidden panels. Invalid tab requests leave the current panel unchanged.
- Auto-accept guidance now uses native VS Code setting-link syntax in both languages so setting searches do not include a stray trailing hash.
- Automatic dispatches select the oldest due tasks first to prevent frequently scheduled tasks from starving waiting tasks. In-flight dispatches reserve daily capacity, preventing a parallel batch from exceeding its remaining daily budget.
- Missed-run classification compares the original scheduled timestamp against the exact scheduler start time, preserving same-time and later occurrences even when they contain seconds.

## [1.5.4] - 2026-09-04

### Changed

- Execution notifications and history now label a successful Chat command as **Dispatched** / **送信済み**, and `scheduler_query` history responses expose `statusSemantics.success: "prompt_dispatched"`. The stored `status: "success"` value remains compatible, while the UI and tool contract clarify that dispatch does not prove model response completion ([#8](https://github.com/aktsmm/vscode-copilot-scheduler/issues/8)).

### Internal

- Release CI now runs npm scripts on Node.js 22 and verifies that default and Japanese NLS files have identical keys with non-empty string values before packaging.
- VSIX verification now validates ZIP32 central-directory bounds and declared sizes, rejects ZIP64 and case-insensitive duplicate entries explicitly, and covers malformed archive structures with deterministic fixtures.

## [1.5.3] - 2026-09-04

### Fixed

- Startup now removes orphaned task-store atomic-write temporary files left by a hard Extension Host termination, while retaining fresh files, files owned by a live process, unrelated names, and non-file entries ([#7](https://github.com/aktsmm/vscode-copilot-scheduler/issues/7)). Cleanup requires an exact target-specific filename, a dead owner PID, and both filename and filesystem ages greater than 24 hours.

## [1.5.2] - 2026-09-04

### Fixed

- Execution history now keeps the configured number of entries per task instead of sharing one global 50-entry buffer, so frequent tasks no longer evict low-frequency task history ([#5](https://github.com/aktsmm/vscode-copilot-scheduler/issues/5)). History queries also report the effective per-task retention contract.
- Automatic execution history now records the scheduled `dueAt` timestamp, and the history view shows scheduled time, derived delay, and attachment count so catch-up runs can be distinguished from on-time runs ([#6](https://github.com/aktsmm/vscode-copilot-scheduler/issues/6)).
- Re-registering or disposing prompt resource watchers now cancels queued prompt-preview paths and their debounce timer, preventing a stale refresh after a root change or extension deactivation.

## [1.5.1] - 2026-09-02

### Fixed

- `scheduler_update_task` now replaces the full saved model selection when only the model id changes, instead of silently keeping the previous model's name, family, and version ([#4](https://github.com/aktsmm/vscode-copilot-scheduler/issues/4)).

### Internal

- Model resolution now receives only model-selection fields on both create and update paths, keeping prompt content and other task data outside the resolver contract.

## [1.5.0] - 2026-08-18

### Added

- **Attachments on scheduled tasks** ([#1](https://github.com/aktsmm/vscode-copilot-scheduler/issues/1)). A task can carry up to 10 files that are attached to the chat request through `workbench.action.chat.open`, so instructions, prompt files, skills, or any other workspace file can be attached explicitly instead of being mentioned inside the prompt text.
- **Add attachment** opens a quick pick with a **Recommended** group (`AGENTS.md`, `.github/copilot-instructions.md`, `.github/prompts/`, `.github/instructions/`, `.github/skills/`) followed by the rest of the folder, and **Browse...** opens the regular file dialog. In a multi-root workspace the picker only offers the folder the task is actually bound to, so a picked file always resolves at run time. Attached files appear as chips with separate open and remove buttons, and the task list shows an attachment count.
- Attachments are also exposed through `scheduler_create_task` and `scheduler_update_task`, and the execution history records how many files were attached to a successful run.
- Duplicating a task copies its attachments, and **Test** in the edit form sends the attachments currently listed in the form.

### Security

- Attachment paths are stored relative to the workspace folder or the global prompts folder; absolute paths, `..` traversal, and symlinks that leave the root are rejected. Paths are re-validated at execution time, not only when the task is saved.
- Files such as `.env*`, `*.pem`, `*.key`, `id_rsa*` and anything under `secrets/` or `.ssh/` can never be attached. A path segment that ends with a dot or a space, or that contains a colon, is rejected as well, because Windows would open `.env.` and `secrets./x` as the denied target and a colon would address an alternate data stream.
- The `scheduler_create_task` and `scheduler_update_task` confirmations list every attachment path and its source instead of only a count or a field name, so an attachment added by an agent cannot slip through unread. An update that clears the list says so explicitly.
- Workspace-relative attachments are rejected for global-scoped tasks, because such a task runs in any window where the same relative path could resolve to a different file. For the same reason, a task that attaches workspace files cannot be moved to another workspace until its attachments are removed.
- A task whose attachment cannot be resolved is recorded as `blocked` and is not executed, and a task with attachments never falls back to the legacy chat path that cannot carry them. The warning is shown once per attachment set, so a repeated failure stays quiet but changing the attachments makes the next failure visible again.

### Fixed

- **`copilotScheduler.timezone` now also governs the allowed time window and the daily run counters.** Only cron used the configured timezone, so a task limited to `09:00`-`18:00` was gated by the machine clock while it was scheduled by another zone, and `Max Runs/Day` reset at the machine's midnight rather than the schedule's. An invalid timezone still falls back to local time.

### Internal

- Preferred workspace folder resolution moved into `src/workspaceRoots.ts`. Task creation, the attachment picker, and the workspace-name placeholder previously each had their own copy, so they could disagree about which folder a task binds to; a test now fails if the logic is duplicated again.

## [1.4.1] - 2026-08-18

### Fixed

- **A scheduled task no longer runs twice when several VS Code windows are open** ([#2](https://github.com/aktsmm/vscode-copilot-scheduler/issues/2)). A due occurrence is now reserved on disk before it runs, and a task records the due time it last fired, so a save that conflicts with another window can no longer roll the schedule back and let the next tick fire the same occurrence again.
- The last-run time of an executed task is re-applied and saved again when a conflicting save reloads the task store, instead of being rolled back to its pre-execution value.
- A task-store conflict during a scheduler tick is now reported as a debug message instead of failing the whole tick with `Scheduler tick failed`.

## [1.4.0] - 2026-08-15

### Added

- **Webview accessibility**: the panel tabs are now a real `tablist`/`tab`/`tabpanel` structure with `aria-selected`, form errors are announced through `role="alert"`, success toasts through `role="status"`, and the cron preset and cron expression controls have associated labels.

### Changed

- **File-backed prompts are no longer hand-editable in the panel**: when the prompt source is `Local` or `Global`, the edit form's prompt field is read-only and stays synchronized with the current prompt file. A task now becomes `Inline` only when the user explicitly selects the Inline source, instead of silently converting after a manual edit.

### Fixed

- Prompt-file metadata, **Load latest saved file**, and **Open prompt file** no longer describe or act on the task's previously stored prompt file while a different template is selected in the edit form.
- Form validation now marks the offending field with `aria-invalid`, links it to the error banner, and moves focus to it instead of only showing a detached banner.
- Switching panel tabs no longer leaves keyboard focus inside the panel that was just hidden.
- Agent frontmatter read failures no longer log the absolute prompt-file path.

### Internal

- The VSIX content gate now asserts that required runtime entries are present, so it can no longer pass on an empty or truncated package listing, and it rejects additional dev-only folders.

## [1.3.0] - 2026-08-07

### Added

- **Model selection from Copilot Chat**: `#scheduler_create_task` and `#scheduler_update_task` now accept `model` and `modelReasoningEffort`, so a scheduled task's AI model can be set without opening the Copilot Scheduler view.
- **`#scheduler_query` discovery kinds**: `kind=list_models` returns the selectable model ids with their `supportedReasoningEfforts`, and `kind=list_agents` returns the selectable agents. Agent entries intentionally omit file paths. The model list is filtered exactly like the Copilot Scheduler view's model picker, so Chat cannot pin a model the user is unable to see or change in the UI.
- **Execution controls in the write tools**: `autoMode`, `jitterSeconds`, `maxExecutionsPerDay`, `allowedTimeStart`, and `allowedTimeEnd` are now settable from Copilot Chat on create and update, and `scope` can now be changed via `#scheduler_update_task`.

### Changed

- `#scheduler_query` with `kind=list` no longer returns prompt bodies. Each task now carries `promptLength` and a short `promptPreview` instead, because a `local` or `global` task stores a snapshot of the entire prompt file and listing every task flooded the model context. `kind=get` still returns the full prompt, and the preview uses a separate key so a truncated body can never be written back through `#scheduler_update_task`.
- The success payloads of `#scheduler_create_task`, `#scheduler_update_task`, and `#scheduler_set_task_enabled` drop the prompt body the same way and set `promptTextOmitted`, so enabling or renaming a task no longer echoes a whole prompt file back to the model.
- A `model` id that does not exist in the live model catalog is now rejected with the list of valid ids instead of being saved and silently falling back to the default model at execution time. When the Language Model API is unavailable, the value is saved with a warning rather than blocked.
- A resolved model is now persisted with its full selection (id, name, vendor, family, version) so startup healing no longer has to rediscover it, and an empty `model` explicitly clears the selection back to the default model.
- Successful mutations can now return multiple warnings via a new `warnings` array; the existing `warning` string is kept and contains the same messages joined by newlines.

### Fixed

- `#scheduler_update_task` no longer silently ignores unknown fields inside `updates`; they are rejected with a validation error that names them.

## [1.2.1] - 2026-07-30

### Fixed

- Made the deleted prompt-file fallback regression test portable across filesystem realpath behavior (`readFailed` or `pathUnresolved`) so the Windows GitHub Actions release gate matches the runtime snapshot-fallback contract.

## [1.2.0] - 2026-07-30

### Added

- **Prompt file execution transparency**: execution history now records where the executed prompt came from (`inline` / `openDocument` / `file` / `snapshotFallback`), the resolved file path, a short content hash, and the resolution timestamp.
- **`copilotScheduler.promptFileFallback` setting**: choose what happens when a `local` or `global` prompt file cannot be read at execution time — `snapshot` (default, current behavior), `blockWhenResolvable`, or `blockAlways`. Inline prompts and tasks without a prompt path are never affected.
- **`blocked` execution status**: runs stopped by the fallback policy are recorded as `blocked` instead of `failed`, and do not consume the task's `lastRun` or daily execution budget.
- **Live prompt file state in the panel**: editing a prompt file now refreshes the task card and edit form with the latest saved file content, source path, last check time, and a badge when the file differs from the saved snapshot. The edit form explains runtime file resolution and provides explicit actions to load the latest saved content or open the source file without overwriting manual edits automatically.
- **Prompt audit details in execution history**: the history QuickPick now shows recorded prompt source, sanitized path, content hash, resolution time, and localized fallback reason. Malformed legacy timestamps no longer break the history view.
- **Explicit LM history pagination contract**: `scheduler_query kind=history` now returns `total` and `hasMore` alongside returned `count`, preserves newest-first order, and marks malformed legacy timestamps without inventing audit times.

### Fixed

- **Multi-root prompt resolution**: `local` prompt paths are now resolved against the task's own workspace folder first, and candidates are tried in order until one is actually readable. Previously the first syntactically valid path won even when the file only existed in another workspace folder.
- **Snapshot drift**: the stored prompt snapshot is now synchronized after a successful run whenever the prompt was read from disk, so the panel and TreeView stop showing stale text.
- **Daily prompt sync retry**: the daily sync no longer marks the day as complete when a prompt file could not be read, so transient failures are retried instead of skipped.
- **Prompt preview recovery and accessibility**: empty or unreadable prompt files now replace stale successful previews with an unavailable state, deleted/path-changed tasks are pruned from the client preview cache, prompt action buttons sit outside the live region, and keyboard focus returns to the prompt editor when an action disappears.
- **Execution history persistence healing**: history appends now normalize incoming and legacy entries, write only declared fields, canonicalize timezone-qualified ISO timestamps, mark ambiguous/malformed legacy dates without inventing audit times, sanitize display details, and prevent malformed optional timestamps from leaking through LM history responses.
- **Crash-safe task persistence**: task snapshots and revision metadata now use write/sync/rename replacement; empty/corrupt and meta-less revision-zero snapshots cannot erase valid legacy globalState tasks; revision-backed empty deletes remain valid; foreground/mirror writes share destination queues; heartbeat-backed atomic directory locks plus revision rechecks reject stale-window overwrites and reload the winning snapshot; and payloads finish before metadata advances or locks are released.
- Copying a prompt now reports when the saved snapshot was used because the prompt file could not be read.

### Tests

- Added multi-root prompt resolution regression coverage, prompt resolution metadata assertions, ordered candidate resolution tests, prompt hash stability tests, execution history normalization/writeback/truncation guards, QuickPick/LM query prompt-audit contract tests, and Webview regression coverage for prompt-file notices, stale/unavailable preview recovery, live-region semantics, focus recovery, initial preview loading, and explicit latest-content loading.

## [1.1.2] - 2026-07-09

### Added

- **VSIX content verification**: added `npm run verify:vsix` and wired it into the Marketplace publish workflow so release artifacts are checked for dev-only content before upload and publish.
- **LM Tool surface guards**: added regression coverage to keep scheduler tools prompt-referenceable and avoid unreviewed `languageModelToolSets` or tag changes while the VS Code tools picker duplicate-display investigation is pending.

### Changed

- Marketplace publishing now publishes the already packaged and verified VSIX via `--packagePath`, avoiding a second unverified package operation during publish.
- Local research, repro, script, and VSIX artifact folders are explicitly excluded from the shipped extension package.

### Tests

- Added package hygiene coverage for `.vscodeignore` exclusions and validated VSIX content verification against both expected and forbidden package entries.

## [1.1.1] - 2026-07-08

### Added

- **Configurable LM Tool confirmation mode**: added `copilotScheduler.lmTools.confirmationMode` with `always`, `destructiveOnly` (default), and `minimal` to control extension-provided custom confirmation messages for write tools while preserving VS Code / Copilot Chat approval behavior.
- **Natural-language Copilot Chat guidance**: README and README_ja now include agent-mode examples for creating, updating, pausing, and querying scheduled tasks, plus a query-first note for ambiguous task names across scopes.

### Changed

- LM Tool write descriptions now include natural-language intent triggers so Copilot Chat can better select scheduler tools for requests such as scheduling, changing, deleting, pausing, or resuming tasks.

### Tests

- Added regression coverage for confirmation-mode behavior, LM Tool intent wording, and README natural-language examples in English and Japanese.

## [1.1.0] - 2026-07-08

### Added

- **Copilot Chat integration via Language Model Tools** (5 new tools). Ask Copilot Chat / agent mode to inspect and manage scheduled tasks directly:
  - `#scheduler_query` — read-only query (kinds: `list`, `get`, `history`, `preview_cron`). Always available.
  - `#scheduler_create_task` — create a new scheduled task (confirmation required).
  - `#scheduler_update_task` — update an existing task (confirmation required; refuses `enabled` — use `#scheduler_set_task_enabled`).
  - `#scheduler_delete_task` — permanently delete a task (strong confirmation showing name / scope / workspace; re-fetches the task at invocation time to catch races).
  - `#scheduler_set_task_enabled` — toggle a task on / off.
- **`copilotScheduler.lmTools.enableWriteTools`** setting (default `true`). Set to `false` to disable the four write tools while keeping read access.
- Internal `taskMutationService` (LM Tool client) and `executionHistoryStore` modules to route LM Tool mutations through a single, non-interactive path with disclaimer / cron-warning / race-guard checks.

### Changed

- **Minimum required VS Code version raised to 1.95.0** (previously 1.80.0). This is required for the stable Language Model Tools API. Users on older VS Code versions will remain on 1.0.56 via Marketplace’s version compatibility handling.
- Execution history persistence is now provided by `src/executionHistoryStore.ts`. Behaviour, storage key, and entry shape are preserved.

### Security

- LM Tool write operations enforce three gates in order: (1) the `enableWriteTools` setting, (2) `workspace.isTrusted`, (3) VS Code Chat's built-in `prepareInvocation` confirmation. Each gate returns an actionable error to the LLM so users can see why an operation was rejected.

## [1.0.56] - 2026-07-07

### Fixed

- **Release workflow determinism**: `@vscode/vsce` is now installed as a dev dependency and the release workflow uses the local `vsce` binary, avoiding remote `npx` install prompts or long-running package-install steps during Marketplace publishing.

## [1.0.55] - 2026-07-07

### Fixed

- **Release workflow reliability**: Marketplace packaging and publishing now run `vsce` through non-interactive `npx --yes`, preventing GitHub Actions from waiting for an install confirmation prompt when `@vscode/vsce` is not already installed.

## [1.0.54] - 2026-07-07

### Changed

- **Friendly cron auto-apply**: The Webview friendly cron builder now applies selected helper values to the cron expression immediately, so saving a task no longer depends on pressing **Generate** after changing the friendly controls.

### Tests

- Added regression coverage for friendly cron expression building, auto-apply event wiring, and edit-mode stale selection handling.

## [1.0.53] - 2026-06-22

### Added

- **Agent definitions reload**: A dedicated reload button next to the agent picker re-scans agent definitions on demand, and file watchers now also cover workspace `*.agent.md` and `AGENTS.md` files so edits outside `.github/prompts` are picked up automatically.
- **Dedicated output channel**: Diagnostic logs are now written to a "Copilot Scheduler" output channel (in addition to the Debug Console), so the `chat.open` mode / model-selector / reasoning-effort trace is visible in the Output panel when `copilotScheduler.logLevel` is set to `debug`.
- **Picker guidance notes**: The agent picker and the thinking-effort field now show a short note explaining how the choices behave (subagent-only agents are hidden; reasoning effort is written to Copilot Chat's settings but applied at Copilot Chat's discretion).

### Changed

- **Only user-invocable agents are listed**: Agents with `user-invocable: false` in their frontmatter are subagent-only and cannot be selected as a chat mode, so they are now excluded from the agent picker. Agents without the field (the default) remain listed.
- **Agent list caching**: Agent discovery is now cached and shared between the execution path and the panel, with cache invalidation wired to the file watchers, relevant setting changes, and workspace-folder changes, plus a non-blocking warm-up at startup. The `*.agent.md` scan limit was raised from 100 to 1000 with a warning when the cap is reached.

### Fixed

- **Custom agent preserved when reasoning effort is rejected**: When `chat.open` fails for every attempt (for example a model that rejects the `reasoningEffort` model configuration), the Scheduler now retries with the reasoning effort dropped — first keeping the selected model, then as a last resort keeping only the agent mode — before falling back to the legacy text path. When one of these reasoning-free retries succeeds, the custom agent stays applied instead of losing both the agent and the reasoning effort; if every attempt still fails, it falls back to the legacy text path, which cannot apply a custom agent. Diagnostic logging now records the `mode` sent on each `chat.open` attempt.

### Tests

- Added coverage for the agent-list cache (hit/invalidate/force-refresh), for the `user-invocable` frontmatter parsing (default/true/false variants), and for the `chat.open` argument shape when the reasoning-effort model configuration is omitted.

### Notes

- **How reasoning effort and custom agents are applied**: The scheduler selects the custom agent via the `mode` field of `workbench.action.chat.open` and applies reasoning effort primarily by writing Copilot Chat's `chatLanguageModels.json` settings (the experimental model-quality sync). An inline `modelConfiguration` value is still sent as a best-effort hint, but VS Code's `IChatViewOpenOptions` has no `modelConfiguration` field, so the settings write is the only durable scheduler-controlled path. These are sent identically for every model. Whether the selected agent instructions and reasoning depth are actually honored in the response is decided by VS Code / GitHub Copilot Chat, which can treat Claude (Opus/Sonnet) models differently from GPT models (see the existing thinking-effort known limitation for 1.0.52). When an agent or reasoning depth does not appear to take effect for a Claude model, enable `copilotScheduler.logLevel: debug` and confirm the `Agent set:` / `Experimental model quality sync:` / `Trying workbench.action.chat.open` lines show the expected `mode` and `effective` values — if they do, the gap is on the Copilot Chat side rather than the scheduler.
- **Reasoning effort is best-effort (verified)**: The scheduler's reasoning-effort value is confirmed to be written correctly to `chatLanguageModels.json` (same file, model id, and format Copilot itself uses). In local testing the selected effort was still not reflected in Copilot Chat's response even after a window reload, so reaching the chosen depth ultimately depends on Copilot Chat (for Claude models, adaptive thinking can override it). The scheduler cannot force this beyond writing the setting.

## [1.0.52] - 2026-06-18

### Changed

- **Thinking effort picker parity**: Selectable thinking-effort options now mirror Copilot Chat's real per-model support. `Claude Opus 4.7` and `4.8` expose `Low` / `Medium` / `High` / `Xhigh` / `Max`, `Claude Opus 4.6` and `Claude Sonnet 4.6` expose `Low` / `Medium` / `High` / `Max`, `Claude Opus 4.7` is no longer treated as default-only, `MAI-Code-1-Flash` now offers `Low` / `Medium` / `High`, and `GPT-5 mini` drops the unsupported `Xhigh`. The explicit `High reasoning` / `Extra high reasoning` internal Opus 4.7 models stay as separate default-only entries.

### Known limitations

- **Claude upper-model thinking depth**: Claude Opus/Sonnet are adaptive-thinking models. Copilot Chat governs their effective thinking through adaptive thinking, and the only lever the extension can set is the per-model `reasoningEffort` in `chatLanguageModels.json` (the same key Copilot itself writes; no adaptive-thinking key exists). As a result Copilot Chat may still show/apply `Medium` for Claude even when a higher effort is selected. GPT-5 family models honor the selected effort directly.

### Tests

- Updated reasoning-effort variant coverage to the verified Copilot Chat capability matrix (Opus 4.6/4.7/4.8, Sonnet 4.6, MAI-Code-1-Flash, GPT-5 mini) and added supported/unsupported `modelReasoningEffort` normalization cases.

## [1.0.51] - 2026-06-18

### Fixed

- **Thinking effort handoff**: Chat execution now carries the selected reasoning effort in the `chat.open` model configuration payload while preserving the existing per-model `chatLanguageModels.json` sync fallback.

### Changed

- **Model catalog diagnostics**: The diagnostics command now includes picker variant keys, reasoning-effort values, safe per-model Copilot settings, and relevant reasoning-effort settings to make High/Medium drift easier to verify without exposing prompts or secrets.

### Tests

- Added regression coverage for Claude Opus thinking-effort variants, per-model `contextSize` preservation, and `chat.open` reasoning-effort payloads.

## [1.0.50] - 2026-06-01

### Fixed

- **Edit-save stability**: Task edits now diff against the values captured when the edit session started, so changing Scheduler defaults while a task form is open no longer saves untouched fields such as jitter as explicit overrides.
- **Notification setting validation**: Invalid persisted `notificationMode` values are now normalized safely at runtime while preserving the legacy `showNotifications = false` fallback to `silentStatus`.

### Tests

- Added regression coverage for invalid `notificationMode` normalization and for unchanged edit submissions after Scheduler defaults change during an active edit session.

## [1.0.49] - 2026-05-17

### Added

- **Task-level chat session overrides**: Webview create/edit forms now let each task use the global chat-session setting, force a new chat session, or continue the existing session.

### Changed

- **Execution routing parity**: Scheduled, manual, and test execution paths now preserve the task chat-session choice alongside structured model metadata.
- **Test runner isolation**: Extension tests now launch with isolated temporary VS Code user-data and extensions directories so they can run while a normal VS Code window is open.

### Fixed

- **TreeView task details**: Task tooltips now show task-level chat-session overrides so sidebar details match the Webview task card.
- **Documentation drift**: README command tables and the local full specification were synchronized with the extension manifest, and regression tests now guard command/settings documentation drift.

### Tests

- Added coverage for chat-session persistence, reset-to-default behavior, executor precedence, Webview payloads, TreeView tooltip display, README command-table alignment, and optional full-spec alignment.

## [1.0.48] - 2026-05-15

### Added

- **Readable saved schedules**: TreeView and Webview task cards now show human-readable schedule summaries such as `Every 20 minutes`, `Every hour`, and `Weekdays at 09:00` while keeping the raw cron expression available in details.

### Changed

- **Schedule display parity**: Webview task updates now receive the same schedule summary produced by the extension-side cron formatter, reducing drift between the sidebar, task list, and create/edit preview.
- **Webview maintainability**: Friendly cron select-option generation is split into small helpers without changing the rendered UI.

### Security

- **Dependency audit cleanup**: Updated test tooling and npm overrides for `serialize-javascript` and `diff` so full `npm audit` reports zero vulnerabilities.

### Tests

- Added TreeView schedule-display coverage and Webview/extension cron-summary parity coverage.

## [1.0.47] - 2026-05-09

### Added

- **Exact friendly intervals**: The friendly cron builder now offers exact interval choices, including 40-minute, 90-minute, and multi-hour schedules, and can generate multiple cron lines when a single standard cron expression would be inaccurate.

### Changed

- **Friendly cron fields**: Hourly, daily, weekly, and monthly helper fields now use bounded select controls, with monthly day choices limited to days that exist every month by default.

## [1.0.46] - 2026-05-08

### Fixed

- **Claude Opus 4.7 internal model picker parity**: The Scheduler now keeps `Claude Opus 4.7` itself at default-only, preserves the explicit `High reasoning` / `Extra high reasoning` internal models as separate entries, and exposes `Low` / `Medium` / `High` / `Xhigh` thinking effort options on `Claude Opus 4.7 (1M context)(Internal only)` to better mirror the current Copilot Chat picker.
- **Internal model visibility**: `Internal only` Copilot models now remain visible in the default picker instead of being filtered out entirely.

### Tests

- Added regression coverage for Claude Opus 4.7 internal picker grouping and the 1M internal thinking-effort allowlist.

## [1.0.45] - 2026-05-04

### Improved

- **Allowed time window clarity**: The Scheduler form now uses an explicit `Limit execution to a time window` checkbox, so leaving the time window off clearly means the task can run all day.
- **Time window reset behavior**: Turning the time window off disables and clears the start/end time inputs before saving, while editing an existing task restores the checkbox when saved time limits are present.

### Tests

- Added webview contract coverage for the explicit allowed-time-window checkbox and its script wiring.

## [1.0.44] - 2026-04-20

### Fixed

- **Claude Opus 4.7 default-only thinking effort**: The Scheduler now keeps Claude Opus 4.7 on `Default` only, even when the runtime model catalog reports coarse metadata such as `family: claude-opus` and only the model id or display name carries the `4.7` version.
- **Reasoning effort cleanup**: Unsupported saved `modelReasoningEffort` values for Claude Opus 4.7 are now normalized away before UI restore and experimental config sync, so stale `Low` / `Medium` / `High` selections no longer leak back into execution.

### Tests

- Added regression coverage for Claude Opus 4.7 with both precise and coarse runtime metadata, and revalidated the full suite with 212 passing tests.

## [1.0.43] - 2026-04-19

### Fixed

- **Custom agent selection**: The Scheduler now resolves saved custom agent ids such as `@fact-checker` through the agent frontmatter `name:` value at execution time, so custom agents launch with the correct Copilot Chat mode instead of falling back to a generic agent.
- **Routing edge cases**: Prompt routing now avoids the latent `startsWith("")` branch bug when only a runtime agent override is available.

### Tests

- Added coverage for quoted agent frontmatter names, missing frontmatter names, saved-id to runtime-name rewriting, and runtime-override routing edge cases, and revalidated the suite with 208 passing tests.

## [1.0.42] - 2026-04-19

### Fixed

- **Agent routing parity**: The Scheduler now opens built-in and custom agents through `chat.open.mode` while keeping participant-style agents such as `@workspace`, `@terminal`, and `@vscode` on the legacy prompt-prefix path.
- **Local integration test stability**: The extension test runner now defaults to a configurable VS Code 1.115.0 target so `npm test` no longer collides with a running local VS Code 1.116.0 instance during Marketplace release validation.

### Tests

- Added routing coverage for built-in modes, custom agents, participant-style agents, and prompt-prefix stripping, and revalidated the full suite with 202 passing tests.

## [1.0.41] - 2026-04-15

### Fixed

- **Webview repaint recovery**: The Scheduler webview now triggers a lightweight layout refresh on model changes, variant changes, tab switches, resize, and initial render so the panel no longer stays black until the window is resized.

## [1.0.40] - 2026-04-10

### Improved

- **Thinking effort preview**: The Scheduler now keeps a Copilot Chat-like thought-depth picker available for supported families, including GPT-5 and Claude Opus/Sonnet preview fallbacks such as `Low` / `Medium` / `High` / `Xhigh` when runtime variants are not exposed directly.
- **Model picker wording**: The Scheduler UI now labels the selector as `Thinking Effort` / `思考の負荷` and uses shorter preview guidance with a `Default` fallback hint.

### Added

- **Model catalog diagnostics**: Added the `Copilot Scheduler: Dump Model Catalog Diagnostics` command to inspect raw `selectChatModels()` output and the normalized picker catalog when model availability differs from Copilot Chat.

### Tests

- Added coverage for max-input-token-distinct model entries, Copilot Chat diagnostic command registration, and preview thinking-effort family rules.

## [1.0.39] - 2026-04-10

### Fixed

- **Default model variant visibility**: The Quality / Variant selector now stays visible for models that currently expose only a single variant, so the Default choice no longer disappears from the Scheduler form.
- **Variant availability messaging**: The model help text now makes it explicit that additional Low/Medium/High-style variants appear only when the current VS Code API session exposes them for the selected model.

### Tests

- Extended the webview contract coverage for single-variant picker rendering and the new default-only status message.

## [1.0.38] - 2026-04-10

### Fixed

- **Model variant picker restore**: The Scheduler now keeps Low/Medium/High-style runtime variants available for Copilot-exposed model groups again, even when those variants only appear in the broader VS Code model catalog.

### Tests

- Added coverage for merging vendor-scoped and discovered model catalogs, and for keeping runtime quality variants visible in the grouped picker payload.

## [1.0.37] - 2026-04-10

### Improved

- **GitHub Actions Node 24 migration**: Updated the publish workflow to Node 24 compatible action versions and enabled `FORCE_JAVASCRIPT_ACTIONS_TO_NODE24`, removing the Node 20 deprecation warning from Marketplace release runs.

## [1.0.36] - 2026-04-10

### Fixed

- **Webview model-picker hotfix**: Removed the remaining `showAllModelsInput` references from the webview script so the create/edit form no longer throws `Uncaught ReferenceError` after the model-toggle UI was removed.

### Tests

- Added a contract check that the Webview script no longer contains stale `showAllModelsInput` references, and clarified that expanded-filter helper tests now cover internal filtering behavior only.

## [1.0.35] - 2026-04-10

### Fixed

- **Copilot-only model picker**: The Scheduler model picker now uses the GitHub Copilot model catalog only, instead of exposing a secondary toggle for additional discovered providers.
- **Quality-only variant selection**: The variant selector now focuses on runtime quality variants such as `Low`, `Medium`, `High`, `Extra High`, and date-style versions. Hidden/internal context-specific entries are no longer surfaced as confusing quality choices.
- **Saved model migration**: Startup model healing now reconciles previously saved hidden model selections against the same visible picker catalog, so existing schedules move toward currently selectable Copilot Chat models when a safe match exists.

### Tests

- Added coverage for hidden-model migration, Copilot-only picker filtering, and removal of the expanded model-toggle Webview path.

## [1.0.34] - 2026-04-10

### Improved

- **Chat-like default model picker**: The Scheduler model picker now defaults to a narrower list closer to the GitHub Copilot Chat model picker, reducing noisy provider duplicates such as extra `claude-code` entries in the default view.
- **Expanded model discovery toggle**: An in-form option now reveals additional discovered providers and model variants when you need to access entries outside the default Copilot Chat-like list.
- **Dynamic quality / variant selection**: Model selection is now split into base model plus runtime quality/variant options, so entries such as `High`, `Low`, `Extra High`, and context-specific variants can be selected when the current environment exposes them.
- **Saved model restore resilience**: Existing saved model selections continue to restore correctly across default/expanded picker modes, and hidden or no-longer-listed variants are still preserved as unavailable selections until explicitly changed.

### Tests

- Added coverage for default-vs-expanded model filtering, grouped variant picker payloads, grouped Webview model UI contracts, and dynamic variant restore behavior.

## [1.0.33] - 2026-04-10

### Fixed

- **Prompt template safety**: `.instructions.md` files are now excluded from prompt-template discovery and validation, preventing instruction files from being loaded as runnable templates.
- **Create-task disclaimer rollback**: Declining the risk disclaimer during task creation now removes or disables the just-created task consistently instead of leaving partial state behind.
- **Execution guardrails**: Corrupted daily execution counters are normalized safely, decimal daily limits are floored, and overlapping manual/automatic runs of the same task are now blocked.
- **Prompt resolution failures**: Empty prompt-template files now raise a localized error instead of silently falling back to stale stored prompt text.

### Improved

- **Webview defaults sync**: The Webview now refreshes default scope, auto mode, and jitter settings in place when configuration changes, without requiring a rebuild.
- **Prompt template refresh resilience**: Template refresh failures now preserve the previous cache and show a bounded inline error instead of clearing the picker state.
- **Template discovery labels**: Duplicate template names are disambiguated with context-aware display labels, and recursive discovery now uses URI-based traversal for workspace and global prompt roots.
- **Task management feedback**: Task quick-pick entries now include scope/workspace metadata, and manual-run or move failures refresh task state more consistently.

### Tests

- Expanded coverage for Webview defaults/template refresh flows, prompt-template discovery, execution history queue recovery, overlapping run protection, empty template resolution, and path-escape validation using directory link/junction based tests.

## [1.0.32] - 2026-04-09

### Fixed

- **Structured model execution metadata**: Prompt execution now preserves model name, vendor, family, and version fields when resolving scheduled tasks and Webview test runs, avoiding accidental loss of exact model-selection context.
- **Copilot CLI model restore safety**: Saved tasks that still reference Copilot CLI model ids now remain healable and executable because CLI-only entries are filtered from the Webview picker instead of being removed from the shared runtime model catalog.

### Improved

- **Model label derivation**: Model picker labels now recognize `Extra High` variants and version-style path segments such as `.../versions/2025-02-19`, improving disambiguation across provider catalogs.
- **Duplicate label disambiguation**: When two models still collapse to the same display label, the picker now appends the raw model id so each option remains uniquely selectable.
- **Picker-only model filtering**: Webview model selection now hides Copilot CLI-only entries without changing the runtime catalog used for startup healing and strict model matching.
- **Release operation guidance**: Repository-local instructions now require deciding before every push whether the task is a normal sync or a release-complete operation, and require matching version/changelog/tag steps when publication is expected.

## [1.0.30] - 2026-04-09

### Fixed

- **Model variant matching**: Variant identifiers such as `high`, `medium`, and `low` are now inferred from model display names as well as explicit version fields, improving exact-model selection across providers.
- **Unresolved saved models**: When a previously saved model is not in the current model list, the Webview now keeps that selection visible and preserves its metadata instead of silently dropping it on edit/save.

### Improved

- **Model picker labels**: Provider suffixes such as `Copilot` and `Copilotcli` are treated as label details rather than base-name duplicates, reducing visually confusing duplicates in the picker.
- **Model list refresh resilience**: Once a real model catalog has been loaded, temporary fallback refreshes no longer replace it with a default-only list during language changes or transient API unavailability.
- **Legacy model selection**: Legacy chat execution now tries disambiguated model labels before raw ids, improving model selection when `chat.open` cannot apply structured selectors.

## [1.0.29] - 2026-04-09

### Improved

- **Release workflow documentation**: Repository instructions now clarify that Marketplace publishing and GitHub Release creation are triggered by `vX.Y.Z` tag pushes, and that manual workflow dispatch alone does not create a GitHub Release.
- **Retrospective learnings**: Added reusable project learnings for strict release trigger handling and for distinguishing Marketplace publishing from GitHub Release creation in workflow operations.

## [1.0.28] - 2026-04-09

### Fixed

- **Strict model variant selection**: Explicit model variants such as `high` and `low` are now selected only when that exact variant is available. The scheduler no longer silently falls back to a different variant.
- **Model picker availability**: When the Language Model API cannot enumerate models, the Webview now shows only the default model option instead of static placeholder model entries that may not be selectable in the current environment.

### Improved

- **Model picker labels**: Duplicate model entries are collapsed, and same-name variants are rendered with disambiguated labels such as `GPT-4o (High)`.

## [1.0.27] - 2026-04-08

### Added

- **Marketplace release automation**: Added a GitHub Actions workflow that builds, tests, packages, and publishes the extension on `vX.Y.Z` tags or manual workflow dispatch.
- **Model selection metadata**: Task execution requests and persisted scheduled tasks now retain model name, vendor, family, and version fields to improve matching across environments.

### Improved

- **Global custom agent discovery**: Global custom agents can now be discovered from both the VS Code user prompts folder and `~/.copilot/agents`.
- **Webview task management UI**: The scheduler Webview now uses sectioned create/edit forms, task list summaries, clearer task cards, and more explicit action labels.
- **Model healing on startup**: Saved model selections are normalized and healed against the currently available model catalog to reduce stale model references.

## [1.0.24] - 2026-03-01

### Fixed

- **Disclaimer rollback safety**: Declining the risk disclaimer now immediately disables the task across all enable/create/edit paths (Webview toggle, Webview create/edit, CLI create, tree-view enable). Previously, declining left the task enabled, effectively bypassing the safety mechanism.

### Improved

- **Agent prefix normalization**: `CopilotExecutor` now auto-prefixes agents with `@` or `/` based on a known slash-command list, avoiding silent failures when the prefix is omitted.
- **Multi-root workspace awareness**: `CopilotExecutor` and `ScheduleManager` now prefer the workspace folder of the active editor when resolving workspace root, improving reliability in multi-root setups.
- **Template loading guard**: Webview submit button is disabled while a template is loading, preventing submission of stale or incomplete prompt text. Consecutive template switches resolve to the last selection only.
- **Recursive template discovery**: Prompt template picker now scans subdirectories under `.github/prompts/` and the global prompts folder, surfacing templates in nested folders.
- **Duplicate task preserves workspacePath**: `duplicateTask` now copies `workspacePath` for workspace-scoped tasks, preventing the duplicate from binding to a different workspace.

### Added

- Agent prefix normalization unit tests (`CopilotExecutor Agent Prefix Tests`).
- Template loading guard and error feedback unit tests (`SchedulerWebview`).
- RunNow detailed result / rollback / history tests (`ScheduleManager RunNow Tests`).

## [1.0.23] - 2026-03-01

### Added

- **Execution History Viewer**: New command `Copilot Scheduler: Show Execution History` displays recent task executions (name, trigger, status, timestamp) in a Quick Pick list. History limit is configurable via `copilotScheduler.executionHistoryLimit`.
- **Per-task execution limits**: New per-task fields `maxExecutionsPerDay` and `allowedTimeStart` / `allowedTimeEnd` (HH:mm) control automatic execution frequency and time window. Scheduler silently skips tasks outside their allowed window or over their daily limit.
- **Webview: time window validation**: Time-window inputs now validate hour (0–23) and minute (0–59) ranges client-side before submission, giving immediate feedback without round-trip errors.

### Improved

- **Run notification**: Success/failure notifications now include task name, result status, and confirmed next-run time (resolved from persisted state after execution rather than a pre-run estimate).
- **History persistence safety**: Execution history writes are serialized through a queue; individual save failures are logged and do not block subsequent saves or affect manual-run success/failure reporting.

## [1.0.22] - 2026-03-01

### Improved

- **Auto-keep guidance**: Clarified that AI-applied edit auto-keep is controlled by VS Code setting `chat.editing.autoAcceptDelay`, and documented the recommended initial value (`5`) in README/README_ja.

### Changed

- Updated `copilotScheduler.autoModeDefault` setting description to `markdownDescription` so the settings UI can link users directly to `#chat.editing.autoAcceptDelay#`.

## [1.0.21] - 2026-03-01

### Improved

- **Language setting description**: Added reload behavior note to `copilotScheduler.language` in settings UI, README, and README_ja so users know extension Webview/Tree updates instantly while settings descriptions may require a window reload.

## [1.0.20] - 2026-02-28

### Improved

- **Auto Mode hint detection**: Refined duplicate detection to avoid suppressing insertion on generic natural-language mentions, while still preventing duplicate instruction injection.
- **Test coverage**: Added a frontmatter-preserved scenario test to validate insertion right after the closing frontmatter fence.

### Changed

- Synced settings table order in README/README_ja with the actual VS Code settings display order.

## [1.0.19] - 2026-02-28

### Improved

- **Auto Mode Hint**: Strengthened autonomous-execution instruction and changed insertion position to the beginning of the prompt (after frontmatter, if present) instead of appending to the end.
- **Settings order**: Reorganized settings UI order by logical category (Basic → Schedule → Execution → Notification → Safety → Paths → Debug).

### Changed

- Updated i18n descriptions, package.nls, and README to reflect the new auto mode behavior.

## [1.0.15] - 2026-02-28

### Fixed

- **Webview error feedback robustness**: Hardened webview-side error rendering and fallback behavior so empty/invalid payloads reliably resolve to localized unknown text.
- **Error detail sanitization**: Expanded sanitizer handling across extension/webview boundaries to reduce path/detail leakage risks while keeping actionable messages.
- **Command registration/test alignment**: Updated command coverage checks to keep extension command registration and test expectations in sync.

### Tests

- Added shared sanitizer assertion helpers and expanded contract tests for scheduler webview error handling and sanitization parity.

## [1.0.13] - 2026-02-25

### Security

- **Error log sanitization**: Added `errorSanitizer` module to strip absolute filesystem paths from error messages before logging, preventing accidental exposure of local directory structures in logs.
- Applied path sanitization across `scheduleManager`, `extension`, `promptResolver`, `copilotExecutor`, and `schedulerWebview`.

### Tests

- Expanded unit tests for `extension`, `promptResolver`, `templateValidation`, and `schedulerWebview` modules.
- Added `schedulerWebview.test.ts` covering webview message handling and serialization edge cases.

## [1.0.12] - 2026-02-25

### Fixed

- **Template prompt execution**: When a template file is open in the editor, task execution now prefers in-memory document text (supports unsaved edits).
- **Webview validation**: For `promptSource=local/global`, saving is blocked when no template is selected, with a localized error.
- **Create task UX**: The TreeView "+" action now always starts in "create new task" mode.

## [1.0.10] - 2026-02-24

### Fixed

- **Minimum interval warning**: `checkMinimumInterval()` now falls back to local time when the configured timezone is invalid, so short-interval cron warnings still work.

### Tests

- Added unit tests covering the invalid-timezone fallback behavior.

## [1.0.11] - 2026-02-24

### Fixed

- **Template prompt refresh on execution**: Healed legacy tasks where `promptPath` existed but `promptSource` was missing/incorrect, so template edits are reflected when tasks execute.

### Tests

- Added regression tests for promptSource migration from `promptPath`.

## [1.0.9] - 2026-02-24

### Fixed

- **Command error handling**: Wrapped remaining command handlers with consistent try/catch to avoid unhandled failures.
- **Template safety**: Prevented `.agent.md` files from being treated/loaded as prompt templates.
- **Path normalization edge cases**: Preserved filesystem root handling during normalization (avoids collapsing `/` to empty) and tightened containment checks.

### Improved

- **Webview consistency**: Added case-insensitive path compare support on Windows and localized success-toast prefix.
- **Resilience**: Healed corrupted/invalid persisted Date fields to avoid JSON serialization breakage.
- **Tooltip robustness**: Avoided Markdown code fence breakage when user content contains ```.

## [1.0.8] - 2026-02-24

### Fixed

- **Config change duplicate recalculation**: Consolidated timezone / enabled recalculation to avoid duplicate `recalculateAllNextRuns()` when both change in a single event (U22/U24).
- **Agent ID normalization**: AGENTS.md agents now use `@`-prefixed IDs consistent with `.agent.md` agents (U32).
- **Log safety**: Prompt text is no longer logged; only prompt length is shown to prevent secret exposure.

### Improved

- **i18n consolidation**: Moved all hard-coded agent/model descriptions in `copilotExecutor.ts` to `i18n.ts` messages (agentNoneName, agentModeDesc, modelDefaultName, etc.).
- **Dead code removal**: Removed unused `fs` imports, redundant `openingSettings` / `agentNone` / `agentAgent` messages, and consolidated duplicate notification guards.
- **Webview lifecycle**: Added explicit `SchedulerWebview.dispose()` in `deactivate()` for clean shutdown; promptSyncInterval cleanup via disposable.
- **Task copy suffix**: Duplicate-task name suffix now uses i18n (`taskCopySuffix`).
- **Review learnings**: Updated `.github/review-learnings.md` with new entries.

## [1.0.7] - 2026-02-24

### Fixed

- **Prompt placeholder safety**: Template variables (`{{workspace}}`, `{{file}}`, `{{filepath}}`) now use function replacers to prevent `$&`/`$'`/`` $` `` patterns in workspace/file names from corrupting prompt text.
- **Last run accuracy**: `lastRun` is now recorded only on successful execution; previously it was set even on failure, misleading users into thinking the task ran normally.
- **Cross-platform NLS**: Settings descriptions for `globalPromptsPath` / `globalAgentsPath` now list default paths for Windows, macOS, and Linux (was Windows-only).

### Improved

- **Code review hardening**: Tooltip markdown escaping (P4), duplicate field copy (P5), test command coverage (P6), CSS class definitions (P7), cross-platform path resolution (P8) — all addressed per review learnings.
- **Review learnings**: Added U14 (replace special patterns) and U15 (failed operation timestamps) to `.github/review-learnings.md`.

## [1.0.6] - 2026-02-24

### Fixed

- **Webview localization**: Localized the initial HTML select placeholders (Agent/Model/Template) to avoid hard-coded English in Japanese UI.
- **Template load validation**: Normalized resolved paths during allowlist checks to avoid Windows case-sensitivity mismatches.
- **Timezone resilience**: Invalid `copilotScheduler.timezone` now falls back to local time instead of breaking cron validation/next-run calculation.

### Changed

- **Jitter setting**: `copilotScheduler.jitterSeconds` minimum is now 0 (0 = off), aligned across schema and docs.
- **Lint ergonomics**: Added a minimal ESLint config so `npm run lint` is runnable.

## [1.0.5] - 2026-02-24

### Fixed

- **Missed executions after reload**: Preserve persisted `nextRun` on startup; compute it only when missing/invalid so tasks don't appear to "not run" after a window reload.
- **Manual run rescheduling**: Manual "Run Now" updates both `lastRun` and `nextRun` so `*/N * * * *` tasks count from the manual execution time.

### Changed

- **First run delay option**: "Run first execution" now schedules the first run in 3 minutes (was 1 minute).

## [1.0.3] - 2026-02-24

### Improved

- **Dead code removal**: Removed ~400 lines of unused code — `cronBuilder.ts` (entire file), `TaskExecutionResult` / `ExtensionConfig` types, `getAgentDisplayInfo()`, and `logInfo()`.
- **Prompt resolution**: Consolidated `getGlobalPromptsRoot` logic into `promptResolver.ts`, eliminating duplication between `extension.ts` and `schedulerWebview.ts`.
- **Webview message safety**: All Webview `postMessage` calls now go through the ready-check queue wrapper.

## [1.0.4] - 2026-02-24

### Improved

- **Workspace task clarity**: Workspace-scoped tasks are grouped into "This workspace" / "Other workspaces" in the TreeView for easier scanning.
- **Safety**: Workspace-scoped tasks that belong to a different workspace can no longer be deleted from the current workspace (TreeView + Webview + command guard).

## [1.0.2] - 2026-02-23

### Added

- **Reload prompt after update**: A notification with a "Reload Now" button is shown when the extension version changes, guiding users to reload VS Code.

## [1.0.1] - 2026-02-23

### Fixed

- **VSIX contents**: Excluded dev-only `research/` artifacts from the packaged extension.

## [1.0.0] - 2026-02-23

### Improved

- **Webview performance & maintainability**: Moved the large webview script to `media/schedulerWebview.js`.
- **Webview security**: Tightened CSP and restricted `localResourceRoots` to extension `media/` and `images/` only.
- **Prompt resolution consistency**: Local prompts are now resolved consistently in multi-root workspaces, restricted to `.github/prompts/*.md`.
- **Task persistence robustness**: Centralized revision-based store selection and healing behavior.

### Added

- **Regression tests** for template load validation, prompt path resolution, and task-store selection.

## [0.9.13] - 2026-02-23

### Fixed

- **Edit navigation on Windows**: Replaced unsafe `querySelector('option[value="..."]')` with a safe option-iteration helper (`selectHasOptionValue`) so that editing tasks with Windows-style template paths no longer breaks tab switching or form population.
- **Type alignment**: Added `editTask`, `showError`, and `switchToList.successMessage` to `ExtensionToWebviewMessage` union to match the actual messages sent from the extension host.

## [0.9.12] - 2026-02-22

### Improved

- **Scope clarity (Tree/Webview)**: Workspace-scoped tasks now show their target workspace and whether they apply to the current workspace.
- **One-click move to current workspace**: Added a move action for workspace-scoped tasks (Webview + TreeView context menu + inline button).
- **Manual run safety**: Running a workspace-scoped task from a different workspace now prompts for confirmation to prevent accidental execution.

## [0.9.11] - 2026-02-22

### Improved

- **Scheduler performance**: Config is now read once per tick instead of 3× in the hot loop, eliminating variable shadowing and redundant I/O.
- **Timer resource leak**: `saveTasksToGlobalState` timeout timer is now cleared on success, preventing a 10 s resource leak per save.
- **Webview panel reveal**: Re-opening the scheduler panel no longer triggers a full background re-scan — cached data is sent instantly for snappier UX.
- **Prompt execution speed**: Hardcoded delays reduced from 600 ms to 300 ms total for faster prompt submission.
- **Dead code removal**: Unused `taskName` variable and orphan `setDefaultScope` message type removed.

### Fixed

- **Integration tests on Windows**: Tests no longer fail with "Code is currently being updated" by patching the downloaded VS Code's `product.json` to disable the Inno Setup mutex check.

## [0.9.10] - 2026-02-22

### Fixed

- **Webview save reliability (Windows paths)**: Avoid unescaped CSS selectors in option restoration and guard the message handler so errors no longer break subsequent UI updates.

## [0.9.9] - 2026-02-22

### Fixed

- **Scheduler stability**: Prevent overlapping scheduler ticks to avoid duplicate executions when a tick runs long.
- **Webview robustness**: Safely restore prompt template selection without CSS selector edge cases.
- **Webview localization**: Localize titles and placeholder strings instead of hard-coded English.
- **Multi-root workspace**: Workspace-scoped tasks now match against any open folder.
- **Extension host responsiveness**: Avoid blocking sync file I/O during agent discovery.
- **Diagnostics**: Improve error logging and show a webview error when message handling fails.

## [0.9.8] - 2026-02-22

### Fixed

- **Task persistence fallback**: Tasks are now persisted to a JSON file under the extension's `globalStorage` as a fallback, so saves still succeed even if `globalState` storage is blocked or stalls.
- **Save responsiveness**: When file persistence succeeds, the UI no longer waits on slow/blocked `globalState.update()` calls (globalState sync is done in the background).

## [0.9.7] - 2026-02-22

### Fixed

- **Edit form: agent/model/template preservation**: Editing a task no longer loses agent, model, or prompt template selections when dropdown options haven't loaded yet (pending-value mechanism).
- **Edit form: enabled state**: Editing a disabled task no longer re-enables it on save.
- **Edit form: workspacePath stability**: Editing a workspace-scoped task from a different workspace no longer overwrites the original `workspacePath`.
- **Manual run (Run Now)**: Now correctly persists `lastRun` and refreshes the tree/webview after execution, without applying jitter or daily limits.

### Added

- **Logger utility** (`src/logger.ts`): All `console.log`/`console.error` output is now gated by the `copilotScheduler.logLevel` setting (`none` / `error` / `info` / `debug`).
- **Settings hot-reload**: Changing `globalPromptsPath` or `globalAgentsPath` now refreshes the agent/model/template caches and updates the webview **without rebuilding the HTML** (preserving form state).
- **Scheduler enabled/disabled toggle**: Changing `copilotScheduler.enabled` now starts or stops the scheduler timer immediately, instead of only checking at each tick.

## [0.9.6] - 2026-02-22

### Fixed

- **Task creation reliability**: Webview task creation no longer resets the form before the extension confirms success; validation errors are shown inline.
- **Windows Server stability**: Webview no longer blocks on agent/model/template refresh; background refresh reduces UI hangs.
- **Jitter runtime error**: Fixed a potential ReferenceError during jitter delay.
- **Tooltip safety**: Prompt preview tooltip no longer uses trusted Markdown.
- **Storage hang safeguard**: Added a timeout when saving tasks to extension storage to avoid indefinite hangs.

## [0.9.5] - 2026-02-21

### Changed

- **Allow unlimited daily executions**: `maxDailyExecutions` now accepts 0 (unlimited) again, with a warning that excessive usage may risk API rate-limiting. Use at your own risk.
- **Default raised to 24**: `maxDailyExecutions` default changed from 12 to 24.
- **Hard cap raised to 100**: `maxDailyExecutions` range changed from 1–48 to 0–100 (0 = unlimited).
- **Unlimited warning**: A warning message is shown when setting `maxDailyExecutions` to 0.

## [0.9.4] - 2026-02-17

### Changed

- **Jitter max raised**: `jitterSeconds` maximum raised from 600 to 1800 (30 min), allowing users to add more randomization.

## [0.9.3] - 2026-02-17

### Changed

- **Remove unlimited bypass**: `maxDailyExecutions` no longer accepts 0 (unlimited). Enforced range: 1–48 (default: 12).
- **Hard cap raised**: `maxDailyExecutions` hard cap changed from 24 to 48 for flexibility.

## [0.9.2] - 2026-02-17

### Changed

- **Safety-first defaults**: `jitterSeconds` default changed from 0 to 600 (10 min max random delay enabled by default).
- **Jitter hard minimum**: `jitterSeconds` minimum raised from 0 to 60 seconds.
- **Daily execution limit tightened**: `maxDailyExecutions` default changed from 50 to 12, with a hard cap of 24/day.

## [0.9.1] - 2026-02-17

### Documentation

- Added primary source URLs to disclaimer sections (AUP §4, ToS §H, Copilot Additional Terms, Community Discussion #160013)

## [0.9.0] - 2026-02-17

### Added

- **Per-task jitter (random delay)**: Each task can set a max random delay (0–600s) before execution to reduce machine-like patterns. A global default is also available via `copilotScheduler.jitterSeconds`.
- **Daily execution limit**: Configurable cap on scheduled executions per day (default: 50, `copilotScheduler.maxDailyExecutions`). A one-time notification is shown when the limit is reached.
- **Minimum cron interval warning**: Warns when a cron expression runs more often than every 30 minutes. Can be toggled via `copilotScheduler.minimumIntervalWarning`.
- **Disclaimer notification**: A one-time informational message about GitHub ToS/AUP risks is shown when the first enabled task is created or activated.
- **Prompt template sync**: Tasks using local/global prompt templates now have their cached prompt text synced at startup and once daily, so UI displays stay up to date.

### Changed

- Daily execution counter now uses local date instead of UTC.
- README settings table fixed from `copilotSchedule.*` to correct `copilotScheduler.*` prefix.

### Documentation

- Added disclaimer about GitHub Acceptable Use Policies and automation risks to README (EN/JA).
- Documented new settings: `jitterSeconds`, `maxDailyExecutions`, `minimumIntervalWarning`.

## [0.1.0] - 2026-02-01

### Added

- Initial release of Copilot Scheduler
- Cron-based scheduling for Copilot prompts
- Support for built-in agents (@workspace, @terminal, @vscode, agent, ask, edit)
- Support for multiple AI models (GPT-4o, Claude Sonnet 4, etc.)
- English and Japanese localization with auto-detection
- Sidebar TreeView for task management
- Webview GUI for creating and editing tasks
- Task scoping (global vs workspace-specific)
- Prompt template support (local and global)
- Prompt placeholders ({{date}}, {{time}}, {{workspace}}, etc.)
- Commands:
  - Create task (CLI and GUI)
  - List tasks
  - Edit task
  - Delete task
  - Toggle task (enable/disable)
  - Run now
  - Copy prompt
  - Duplicate task
  - Open settings
  - Show version
- Configuration options:
  - Enable/disable scheduling
  - Notification settings
  - Log level
  - Language preference
  - Timezone settings
  - Chat session behavior
  - Default scope
  - Global prompts path

### Security

- Webview CSP with nonce for script protection
- Path traversal prevention for prompt templates
- No sensitive data stored in globalState
