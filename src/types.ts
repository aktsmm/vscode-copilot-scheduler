/**
 * Copilot Scheduler - Type Definitions
 */

import type { AgentHostClientToolProvider } from "./agentHostClientTools";

/**
 * Task scope type
 * - "global": Task runs in all workspaces
 * - "workspace": Task runs only in the specified workspace
 */
export type TaskScope = "global" | "workspace";

/**
 * Prompt source type
 * - "inline": Prompt text stored directly in task
 * - "local": Prompt loaded from workspace file
 * - "global": Prompt loaded from global templates
 */
export type PromptSource = "inline" | "local" | "global";

/**
 * Root an attachment path is stored relative to.
 * - "local": the task's workspace folder
 * - "global": the resolved global prompts root
 */
export type AttachmentSource = "local" | "global";

/**
 * A file attached to the chat request when the task runs.
 * Paths are always relative to the source root; absolute paths are never stored.
 */
export interface TaskAttachment {
  source: AttachmentSource;
  path: string;
}

/**
 * Latest prompt-file state pushed to the Webview for a file-backed task.
 * Display only: receiving a preview never rewrites the stored snapshot.
 */
export interface PromptPreview {
  taskId: string;
  /** Prompt path stored on the task, used to reject stale previews. */
  promptPath: string;
  /** Sanitized path of the file that was read. */
  promptPathDisplay: string;
  source: "inline" | "openDocument" | "file" | "snapshotFallback";
  hash: string;
  resolvedAt: string;
  /** Whether the extension can safely open the currently resolved file. */
  canOpenPromptFile: boolean;
  /** True when the file content differs from the task's stored prompt. */
  hasSnapshotDiff: boolean;
  /** Latest file content, present only when the file was readable. */
  prompt?: string;
}

/**
 * Log level type
 */
export type LogLevel = "none" | "error" | "info" | "debug";

/**
 * Chat session behavior
 */
export type ChatSessionBehavior = "new" | "continue";

/**
 * Task-level chat session mode
 * - "default": Use the global extension setting
 * - "new" / "continue": Override per task
 */
export type TaskChatSessionMode = "default" | ChatSessionBehavior;

export type AgentHostWorkspaceMode = "folder" | "worktree";

export type AgentHostWorkspaceApplication =
  | "new_session_config_confirmed"
  | "not_applied_resumed";

/**
 * Structured model selection fields.
 * `model` remains the primary persisted identifier for backward compatibility.
 */
export type ModelConfigurationValue = string | number;

export type ModelConfigurationKey =
  | "mode"
  | "reasoningEffort"
  | "speedMode"
  | "contextSize";

export type ModelConfiguration = Partial<
  Record<ModelConfigurationKey, ModelConfigurationValue>
>;

export interface ModelConfigurationOption {
  key: ModelConfigurationKey;
  label: string;
  choices: Array<{ value: ModelConfigurationValue; label: string }>;
  defaultValue?: ModelConfigurationValue;
}

/**
 * Timeout of one task for Agent Host and Copilot CLI runs. `off` never stops the
 * run; `on` stops it after `minutes` (the configured minutes when omitted).
 * Inheriting the settings is the absence of the field.
 */
export interface TaskTimeout {
  mode: "inherit" | "off" | "on";
  minutes?: number;
}

export interface ModelFallbackPolicy {
  strategy: "diverse" | "similar";
  chatModel?: { id: string; vendor: string };
  agentHostModelId?: string;
}

export interface ModelSelectionFields {
  /** Preferred model identifier */
  model?: string;

  /** Preferred display name captured at save time */
  modelName?: string;

  /** Preferred vendor captured at save time */
  modelVendor?: string;

  /** Preferred family captured at save time */
  modelFamily?: string;

  /** Preferred version captured at save time */
  modelVersion?: string;

  /** Exact Agent Host catalog ID selected for this model. */
  agentHostModelId?: string;

  /** Experimental reasoning effort captured at save time */
  modelReasoningEffort?: string;
  modelConfiguration?: ModelConfiguration;
}

/**
 * Scheduled task definition
 */
export interface ScheduledTask {
  /** Unique identifier (e.g., "task_1700000000000_abc123") */
  id: string;

  /** Task name */
  name: string;

  /** Cron expression, or multiple newline-separated expressions. */
  cronExpression: string;

  /** Absolute one-time execution instant (ISO 8601 with timezone offset). */
  runAt?: string;

  /** Action after a one-time task is dispatched. */
  afterRun?: "disable" | "delete";

  /** Prompt text to send to Copilot (when promptSource is "inline") */
  prompt: string;

  /** Whether the task is enabled */
  enabled: boolean;

  /** Agent to use (@workspace, @terminal, agent, ask, edit, etc.) */
  agent?: string;

  /** AI model to use (gpt-4o, claude-sonnet-4, etc.) */
  model?: string;

  /** Saved model display name for migration/healing */
  modelName?: string;

  /** Saved model vendor for migration/healing */
  modelVendor?: string;

  /** Saved model family for migration/healing */
  modelFamily?: string;

  /** Saved model version for migration/healing */
  modelVersion?: string;

  /** Exact Agent Host catalog ID selected for this model. */
  agentHostModelId?: string;

  /** Experimental reasoning effort for eligible Copilot models */
  modelReasoningEffort?: string;
  modelConfiguration?: ModelConfiguration;

  /** Task scope */
  scope: TaskScope;

  /** Workspace path (when scope is "workspace") */
  workspacePath?: string;

  /** Prompt source type */
  promptSource: PromptSource;

  /** Path to prompt file (when promptSource is not "inline") */
  promptPath?: string;

  /** Files attached to the chat request at execution time. */
  attachments?: TaskAttachment[];

  /** Whether to append an auto-mode hint to the runtime prompt. */
  autoMode?: boolean;

  /** Use a replacement when the selected model is absent before dispatch. */
  modelFallback?: boolean;
  modelFallbackPolicy?: ModelFallbackPolicy;

  /** Stop instead of switching from Agent Host to the chat route. */
  preventAgentHostFallback?: boolean;

  /**
   * Run through the GitHub Copilot CLI instead of a chat session, so the saved model
   * and reasoning effort are applied. Opt-in; the chat route stays the default.
   */
  useCopilotCli?: boolean;

  /**
   * Offer the Scheduler's own tools (read all tasks, create one-time tasks) to the
   * Agent Host session this task runs in. Opt-in; only the task editor can set it.
   */
  allowSchedulerTools?: boolean;

  /** Timeout of this task; omitted = the global settings apply. */
  timeout?: TaskTimeout;

  /**
   * Skill this task's prompt invokes (`/<name> ...`). Advisory: the prompt text is
   * what runs; this only lets Scheduler check the skill still exists before a run.
   */
  skillRef?: TaskSkillRef;

  /** Task-specific chat session override. Undefined means use the global setting. */
  chatSession?: ChatSessionBehavior;

  /** Workspace isolation requested only when creating an Agent Host session. */
  agentHostWorkspaceMode?: AgentHostWorkspaceMode;

  /** Opaque Agent Host chat binding selected from scheduler_query or the task picker. */
  targetChatId?: string;

  /** Cached display title for the bound chat; never used to resolve the target. */
  targetChatTitle?: string;

  /** Max random delay in seconds applied before execution (0 = off). */
  jitterSeconds?: number;

  /** Per-task max executions per day (0 = unlimited). */
  maxExecutionsPerDay?: number;

  /** Overlapping scheduled occurrences of this recurring task: unset = allowed, false = off. */
  allowOverlappingRuns?: boolean;

  /** Allowed execution start time in local clock (HH:mm). */
  allowedTimeStart?: string;

  /** Allowed execution end time in local clock (HH:mm). */
  allowedTimeEnd?: string;

  /** Last execution time */
  lastRun?: Date;

  /** Next scheduled execution time */
  nextRun?: Date;

  /**
   * Scheduled time of the most recently claimed automatic run.
   * Persisted before execution so a rolled-back save cannot re-fire the same occurrence.
   */
  lastFiredDueAt?: Date;

  /** Unique reservation of the most recently claimed one-time occurrence. */
  lastFiredClaimId?: string;

  /** Creation timestamp */
  createdAt: Date;

  /** Last update timestamp */
  updatedAt: Date;
}

/**
 * Input for creating a new task
 */
export interface CreateTaskInput {
  /** Task name */
  name: string;

  /** Cron expression */
  cronExpression: string;

  /** Absolute one-time execution instant (ISO 8601 with timezone offset). */
  runAt?: string;

  /** Action after a one-time task is dispatched. */
  afterRun?: "disable" | "delete";

  /** Prompt text */
  prompt: string;

  /** Whether the task is enabled (default: true) */
  enabled?: boolean;

  /** Agent to use */
  agent?: string;

  /** AI model to use */
  model?: string;

  /** Saved model display name for migration/healing */
  modelName?: string;

  /** Saved model vendor for migration/healing */
  modelVendor?: string;

  /** Saved model family for migration/healing */
  modelFamily?: string;

  /** Saved model version for migration/healing */
  modelVersion?: string;

  /** Exact Agent Host catalog ID selected for this model. */
  agentHostModelId?: string;

  /** Experimental reasoning effort for eligible Copilot models */
  modelReasoningEffort?: string;
  modelConfiguration?: ModelConfiguration;

  /** Task scope (default: "workspace") */
  scope?: TaskScope;

  /**
   * Whether to schedule the first execution soon after creation.
   * Despite the legacy name, the actual delay is FIRST_RUN_DELAY_MINUTES (3 min).
   * Kept as-is to avoid breaking the Webview ↔ Extension message contract.
   */
  runFirstInOneMinute?: boolean;

  /** Prompt source type (default: "inline") */
  promptSource?: PromptSource;

  /** Path to prompt file */
  promptPath?: string;

  /** Files attached to the chat request at execution time. */
  attachments?: TaskAttachment[];

  /** Whether to append an auto-mode hint to the runtime prompt. */
  autoMode?: boolean;

  /** Use a replacement when the selected model is absent before dispatch. */
  modelFallback?: boolean;
  modelFallbackPolicy?: ModelFallbackPolicy;

  /** Stop instead of switching from Agent Host to the chat route. */
  preventAgentHostFallback?: boolean;

  /** Run through the GitHub Copilot CLI so the saved model is applied. */
  useCopilotCli?: boolean;

  /** Offer the Scheduler's own tools to the task's Agent Host session; false clears it on update. */
  allowSchedulerTools?: boolean;

  /** Timeout of this task: omitted = inherit the settings; mode "inherit" clears it on update. */
  timeout?: TaskTimeout;

  /** Skill invoked by the prompt; `null` clears it on update. */
  skillRef?: TaskSkillRef | null;

  /** Per-task chat session override. "default" uses the global setting. */
  chatSession?: TaskChatSessionMode;

  /** New Agent Host session isolation; "default" clears the saved override. */
  agentHostWorkspaceMode?: AgentHostWorkspaceMode | "default";

  /** Opaque ID returned by scheduler_query kind=list_sessions. Empty clears the binding on update. */
  targetChatId?: string;

  /** Display-only chat title populated after the binding is resolved. */
  targetChatTitle?: string;

  /** Max random delay in seconds applied before execution (0 = off; undefined = use configured default). */
  jitterSeconds?: number;

  /** Per-task max executions per day (0 = unlimited). */
  maxExecutionsPerDay?: number;

  /** Overlapping scheduled occurrences of this recurring task: omitted = allowed, false = off. */
  allowOverlappingRuns?: boolean;

  /** Allowed execution start time in local clock (HH:mm). */
  allowedTimeStart?: string;

  /** Allowed execution end time in local clock (HH:mm). */
  allowedTimeEnd?: string;
}

/**
 * Agent definition
 */
export interface AgentInfo {
  /** Agent ID (e.g., "@workspace", "agent") */
  id: string;

  /** Display name */
  name: string;

  /** Description */
  description: string;

  /** Whether this is a custom agent */
  isCustom: boolean;

  /** Actual runtime agent name/mode when it differs from the persisted id */
  invocationName?: string;

  /**
   * Whether the agent can be invoked directly by the user. Agents with
   * `user-invocable: false` in their frontmatter are subagent-only and cannot
   * be selected as a chat mode, so they are excluded from the picker.
   */
  userInvocable?: boolean;

  /** File path for custom agents */
  filePath?: string;
}

/**
 * Model definition
 */
export interface ModelInfo {
  /** Model ID (e.g., "gpt-4o") */
  id: string;

  /** Display name */
  name: string;

  /** Optional UI label used to disambiguate variants in pickers */
  label?: string;

  /** Description */
  description: string;

  /** Vendor name */
  vendor: string;

  /** Model family identifier when available */
  family?: string;

  /** Model version when available */
  version?: string;

  /** Max input tokens when exposed by the VS Code API */
  maxInputTokens?: number;
  supportsToolCalling?: boolean;
  supportsImageInput?: boolean;

  configurationOptions?: ModelConfigurationOption[];
  configurationStatus?: "available" | "unsupported" | "unavailable" | "invalid";
}

/**
 * Payload for prompt execution and test runs.
 */
export interface PromptExecutionRequest extends ModelSelectionFields {
  /** Prompt text */
  prompt: string;

  /** Agent to use */
  agent?: string;

  /** Chat session behavior override */
  chatSession?: ChatSessionBehavior;

  /** Workspace isolation requested only when creating an Agent Host session. */
  agentHostWorkspaceMode?: AgentHostWorkspaceMode;

  /** Opaque ID of an existing Agent Host chat to receive the task. */
  targetChatId?: string;

  /** Files attached to the chat request, in their stored (relative) form. */
  attachments?: TaskAttachment[];

  /** Use a replacement when the selected model is absent before dispatch. */
  modelFallback?: boolean;
  modelFallbackPolicy?: ModelFallbackPolicy;

  /** Stop instead of switching from Agent Host to the chat route. */
  preventAgentHostFallback?: boolean;

  /** Run through the GitHub Copilot CLI so the model is applied. */
  useCopilotCli?: boolean;

  /** Offer the Scheduler's own tools to the Agent Host session of a test run. */
  allowSchedulerTools?: boolean;

  /** Timeout of this task; omitted = the global settings apply. */
  timeout?: TaskTimeout;
}

/**
 * Where a skill was found. `root` is the skills folder relative to its base
 * (for example ".github/skills" or ".copilot/skills").
 */
export type SkillScope = "workspace" | "user";

export interface TaskSkillRef {
  name: string;
  scope: SkillScope;
  root: string;
}

/** A skill the task form can insert into a prompt as `/<name>`. */
export interface SkillTemplate extends TaskSkillRef {
  description: string;
  argumentHint?: string;
  /** True when the skill sets `disable-model-invocation: true`, i.e. runs only when invoked. */
  explicit: boolean;
}

/**
 * Prompt template definition
 */
export interface PromptTemplate {
  /** Template file path */
  path: string;

  /** Template name (derived from filename) */
  name: string;

  /** Optional UI label used to disambiguate templates with the same name */
  displayName?: string;

  /** Source type */
  source: "local" | "global";

  /** File content (loaded on demand) */
  content?: string;
}

/**
 * Cron preset definition
 */
export interface CronPreset {
  /** Preset ID */
  id: string;

  /** Display name */
  name: string;

  /** Cron expression */
  expression: string;

  /** Description */
  description: string;
}

/**
 * Task action from Webview
 */
export interface TaskAction {
  /** Action type */
  action:
    | "run"
    | "toggle"
    | "delete"
    | "edit"
    | "copy"
    | "duplicate"
    | "moveToCurrentWorkspace";

  /** Task ID */
  taskId: string;

  /** Additional data for the action */
  data?: Partial<CreateTaskInput>;
}

/**
 * Execute options for CopilotExecutor
 */
export interface ExecuteOptions extends ModelSelectionFields {
  /** Agent to use */
  agent?: string;

  /** Chat session behavior override */
  chatSession?: ChatSessionBehavior;

  /** Workspace isolation requested only when creating an Agent Host session. */
  agentHostWorkspaceMode?: AgentHostWorkspaceMode;

  /** Opaque ID of an existing Agent Host chat to receive the task. */
  targetChatId?: string;

  /** Stable task identifier used to coalesce its pending message in the target chat. */
  taskId?: string;

  /** Display name for execution warnings; never used to resolve a task. */
  taskName?: string;

  /** Stable scheduled occurrence identifier when overlapping runs are enabled. */
  queueOccurrenceId?: string;

  /** Absolute paths of attachment files, already resolved and validated. */
  attachFilePaths?: string[];

  /** Use a replacement when the selected model is absent before dispatch. */
  modelFallback?: boolean;
  modelFallbackPolicy?: ModelFallbackPolicy;

  /** Stop instead of switching from Agent Host to the chat route. */
  preventAgentHostFallback?: boolean;

  /** Run through the GitHub Copilot CLI so the model is applied. */
  useCopilotCli?: boolean;

  /** Creates the tools offered to this run's Agent Host session; the run needs the Agent Host. */
  schedulerTools?: () => AgentHostClientToolProvider;

  /** Timeout of this task; omitted = the global settings apply. */
  timeout?: TaskTimeout;

  /** Folder the Copilot CLI runs in (CLI runs only). */
  workingDirectory?: string;

  /** Verify a reservation while starting the Agent Host dispatch. */
  dispatchGuard?: (dispatch: () => void) => Promise<void>;
  /** Preserve legacy fallback for recurring tasks whose guard only applies to Agent Host. */
  allowUnguardedFallback?: boolean;
  /** Report correlated Agent Host input requests without exposing their contents. */
  onAgentHostInputNeeded?: (
    ref: { sessionUri: string; chatUri: string },
    change: import("./agentHostInputObserver").AgentHostInputChange,
  ) => void;
  /** Report a confirmed pending queue after an earlier turn fails or is cancelled. */
  onAgentHostQueueBlocked?: (
    ref: { sessionUri: string; chatUri: string },
    change: import("./agentHostInputObserver").AgentHostQueueBlockedChange,
  ) => void;
}

/** Records that a fallback model replaced an unavailable requested model. */
export interface ModelFallbackInfo {
  /** Display label of the model the task asked for. */
  from: string;
  /** Display label of the replacement model requested. */
  to: string;
  route?: "chat" | "agentHost";
  fromId?: string;
  toId?: string;
  fromProvider?: string;
  toProvider?: string;
  reason?: "modelAbsent";
}

/** What a Copilot CLI run reported, for the execution history. */
export interface CopilotCliRunInfo {
  /** Model id passed to the CLI (`auto` for Auto). */
  requestedModel?: string;
  /** Model id the CLI reported on its answer, when it reported one. */
  appliedModel?: string;
  /** Premium requests the run used, when reported. */
  premiumRequests?: number;
}

export type AgentHostTurnOutcome =
  | "queued"
  | "completed"
  | "failed"
  | "cancelled"
  | "unknown";

export type AgentHostResponseTextObservation =
  | "observed"
  | "not_observed"
  | "unknown";

export type ModelReportVerification =
  | "reported_match"
  | "reported_mismatch"
  | "unverified";

export interface ModelExecutionObservation {
  route: "agentHost" | "chat" | "local" | "remote" | "copilotCli";
  requestedModel?: string;
  reportedModel?: string;
  verification: ModelReportVerification;
}

/** What an Agent Host run reported, for the execution history. */
export interface AgentHostRunInfo {
  /** Model id sent to the Agent Host. */
  requestedModel?: string;
  /** Model id reported by the Agent Host; not independent backend verification. */
  appliedModel?: string;
  /** Why the task ran through the chat route instead of the Agent Host. */
  fallbackReason?: string;
  /** Stable identifier of a message accepted into an existing chat queue. */
  messageId?: string;
  /** Requested workspace mode; application is reported separately. */
  workspaceMode?: AgentHostWorkspaceMode;
  workspaceModeApplication?: AgentHostWorkspaceApplication;
  turnOutcome?: AgentHostTurnOutcome;
  responseText?: AgentHostResponseTextObservation;
}

export interface ExecutePromptResult {
  modelFallback?: ModelFallbackInfo;
  cliRun?: CopilotCliRunInfo;
  agentHostRun?: AgentHostRunInfo;
  modelExecution?: ModelExecutionObservation;
}

/**
 * Webview message types (Webview → Extension)
 */
export type WebviewToExtensionMessage =
  | { type: "createTask"; data: CreateTaskInput }
  | { type: "updateTask"; taskId: string; data: Partial<CreateTaskInput> }
  | ({ type: "testPrompt" } & PromptExecutionRequest)
  | { type: "duplicateTask"; taskId: string }
  | { type: "refreshAgents" }
  | { type: "refreshAgentHostChats" }
  | { type: "refreshAgentHostModels" }
  | { type: "openModelRuntimeArguments" }
  | { type: "applyModelRuntimeArguments" }
  | { type: "openAutoEnableSettings" }
  | { type: "openReleaseChannel" }
  | { type: "refreshPrompts" }
  | { type: "runTask"; taskId: string }
  | { type: "toggleTask"; taskId: string }
  | { type: "deleteTask"; taskId: string }
  | { type: "moveTaskToCurrentWorkspace"; taskId: string }
  | { type: "copyTask"; taskId: string }
  | { type: "requestPromptPreview"; taskId: string }
  | { type: "openPromptFile"; taskId: string }
  | {
      type: "confirmUnsavedFormChanges";
      kind: "openTask" | "replacePrompt";
      requestId: number;
    }
  | {
      type: "loadPromptTemplate";
      path: string;
      source: "local" | "global";
      formGeneration?: number;
      templateRequestId?: number;
    }
  | {
      type: "pickAttachments";
      scope: TaskScope;
      existing: TaskAttachment[];
      browse?: boolean;
      taskId?: string;
      formGeneration?: number;
    }
  | {
      type: "openAttachment";
      attachment: TaskAttachment;
      scope: TaskScope;
      taskId?: string;
    }
  | { type: "webviewReady" };

/**
 * TreeView context values
 */
export type TreeContextValue =
  | "scopeGroup"
  | "workspaceGroup"
  | "enabledTask"
  | "disabledTask"
  | "enabledWorkspaceTask"
  | "disabledWorkspaceTask"
  | "enabledOtherWorkspaceTask"
  | "disabledOtherWorkspaceTask";
