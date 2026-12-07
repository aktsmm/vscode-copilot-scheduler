/**
 * Copilot Scheduler - Scheduler Webview
 * Provides GUI for task creation, editing, and listing
 */

import * as vscode from "vscode";
import * as path from "path";
import type {
  ChatSessionBehavior,
  ScheduledTask,
  CreateTaskInput,
  TaskAction,
  TaskAttachment,
  AgentInfo,
  ModelInfo,
  PromptPreview,
  PromptTemplate,
  SkillTemplate,
  TaskScope,
  WebviewToExtensionMessage,
  PromptExecutionRequest,
} from "./types";
import { CopilotExecutor } from "./copilotExecutor";
import {
  messages,
  isJapanese,
  getCronPresets,
  formatCronForDisplay,
} from "./i18n";
import { logDebug, logError } from "./logger";
import {
  applyEnableProposedApi,
  planEnableProposedApi,
  readRuntimeArguments,
  resolveRuntimeArgumentsPath,
} from "./runtime-arguments";
import {
  discoverWorkspaceSkills,
  getSkillTemplateMode,
} from "./skillResolver";
import { validateTemplateLoadRequest } from "./templateValidation";
import {
  getPromptTemplateDisplayName,
  isPromptTemplateMarkdownFile,
  normalizeForCompare,
  resolveGlobalPromptsRoot,
} from "./promptResolver";
import { getPreferredWorkspaceRootPath } from "./workspaceRoots";
import { sanitizeAbsolutePathDetails } from "./errorSanitizer";
import { effectiveTaskTimeout } from "./agentHostTimeout";
import { isExperimentalModelQualityEnabled } from "./modelQualityExperiment";
import { migrateLegacyModelConfiguration } from "./model-configuration";
import {
  hasSystemMessageDeclaration,
  supportsConfiguredModelExecution,
  supportsSystemMessageForwarding,
} from "./configured-model-provider";
import {
  MAX_TASK_ATTACHMENTS,
  getAttachmentDisplayName,
  isDeniedAttachmentPath,
  normalizeAttachmentPath,
} from "./attachmentResolver";
import {
  buildModelPickerGroups,
  filterPickerModelCatalog,
} from "./modelSelection";

type OutgoingWebviewMessage = { type: string; [key: string]: unknown };
type WebviewScheduledTask = ScheduledTask & { scheduleSummary: string };

/** A root an attachment path may be stored relative to. */
interface AttachmentRoot {
  source: TaskAttachment["source"];
  label: string;
  uri: vscode.Uri;
}

const FRIENDLY_INTERVAL_MINUTES = [
  1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 15, 16, 18, 20, 24, 30, 32, 36, 40, 45, 48,
  60, 72, 80, 90, 96, 120, 180, 240, 360, 480, 720, 1440,
];

/**
 * Manages the Webview panel for task management
 */
export class SchedulerWebview {
  private static panel: vscode.WebviewPanel | undefined;
  private static cachedAgents: AgentInfo[] = [];
  private static cachedModels: ModelInfo[] = [];
  private static chatFallbackModels: Pick<ModelInfo, "id" | "vendor" | "name">[] = [];
  private static modelRefreshGeneration = 0;
  /** While the model list is the fallback, retry at this interval, up to MODEL_RETRY_MAX times. */
  private static modelRetryIntervalMs = 30_000;
  private static readonly MODEL_RETRY_MAX = 5;
  private static modelRetryTimer: ReturnType<typeof setTimeout> | undefined;
  private static modelRetryCount = 0;
  private static webviewGeneration = 0;
  private static cachedPromptTemplates: PromptTemplate[] = [];
  private static cachedSkills: SkillTemplate[] = [];
  private static hasShownPromptTemplateRefreshError = false;
  private static onTaskActionCallback:
    | ((action: TaskAction) => void)
    | undefined;
  private static onTestPromptCallback:
    | ((request: PromptExecutionRequest) => void)
    | undefined;
  private static onPromptPreviewRequestCallback:
    | ((taskId: string) => void)
    | undefined;
  private static onOpenPromptFileCallback:
    | ((taskId: string) => void)
    | undefined;
  private static extensionUri: vscode.Uri;
  private static currentTasks: ScheduledTask[] = [];
  private static webviewReady = false;
  private static pendingMessages: OutgoingWebviewMessage[] = [];
  private static promptPreviews = new Map<string, PromptPreview>();

  private static readonly MAX_ATTACHMENT_CANDIDATES = 1000;
  private static readonly RECOMMENDED_ATTACHMENT_GLOB =
    "{AGENTS.md,.github/copilot-instructions.md,.github/prompts/**/*.md,.github/instructions/**/*.md,.github/skills/**/*.md}";
  private static readonly ATTACHMENT_EXCLUDE_GLOB =
    "**/{node_modules,.git,out,dist,build,coverage,.vscode-test,.next,target}/**";

  private static getFormDefaults(): {
    defaultScope: TaskScope;
    defaultAutoMode: boolean;
    defaultChatSession: ChatSessionBehavior;
    defaultChatSessionNote: string;
    defaultJitterSeconds: number;
  } {
    const config = vscode.workspace.getConfiguration("copilotScheduler");
    const defaultScope = config.get<TaskScope>("defaultScope", "workspace");
    const defaultAutoMode = config.get<boolean>("autoModeDefault", false);
    const defaultChatSession =
      config.get<ChatSessionBehavior>("chatSession", "new") === "continue"
        ? "continue"
        : "new";
    const defaultJitterSecondsRaw = config.get<number>("jitterSeconds", 600);
    const defaultJitterSeconds = (() => {
      const n =
        typeof defaultJitterSecondsRaw === "number"
          ? defaultJitterSecondsRaw
          : Number(defaultJitterSecondsRaw);
      if (!Number.isFinite(n)) return 600;
      const i = Math.floor(n);
      return Math.min(Math.max(i, 0), 1800);
    })();

    return {
      defaultScope,
      defaultAutoMode,
      defaultChatSession,
      defaultChatSessionNote: messages.webviewChatSessionNote(
        defaultChatSession === "continue"
          ? messages.labelChatSessionContinue()
          : messages.labelChatSessionNew(),
      ),
      defaultJitterSeconds,
    };
  }

  private static getDisplaySettings(): { showCopilotCliControls: boolean } {
    const config = vscode.workspace.getConfiguration("copilotScheduler");
    return {
      showCopilotCliControls:
        config.get<boolean>("showCopilotCliControls", false) === true,
    };
  }

  private static resetWebviewReadyState(): void {
    this.webviewGeneration++;
    this.webviewReady = false;
    this.pendingMessages = [];
    this.hasShownPromptTemplateRefreshError = false;
  }

  private static hasResolvedModelCatalog(
    models: readonly ModelInfo[],
  ): boolean {
    return models.some(
      (model) => typeof model.id === "string" && model.id.trim().length > 0,
    );
  }

  private static localizeCachedModels(
    models: readonly ModelInfo[],
  ): ModelInfo[] {
    if (!Array.isArray(models) || models.length === 0) {
      return CopilotExecutor.getFallbackModels();
    }

    return models.map((model) => {
      if ((model.id || "").trim().length > 0) {
        return model;
      }

      return {
        ...model,
        name: messages.modelDefaultName(),
        label: messages.modelDefaultName(),
        description: messages.modelDefaultDesc(),
        vendor: "",
      };
    });
  }

  private static async applyModelRuntimeArguments(): Promise<void> {
    const target = resolveRuntimeArgumentsPath(
      vscode.env.appName,
      process.env,
      undefined,
      vscode.env.remoteName,
    );
    try {
      if (!target) throw new Error("unsupported application");
      const initial = planEnableProposedApi(await readRuntimeArguments(target));
      if (initial.status === "unchanged") {
        await vscode.window.showInformationMessage(
          messages.runtimeArgumentsAlreadyEnabled(),
        );
        return;
      }
      if (initial.status === "invalid") throw new Error("unsupported content");

      const confirmed = await vscode.window.showInformationMessage(
        messages.runtimeArgumentsConfirm(target),
        { modal: true },
        messages.actionConfirmRuntimeArguments(),
      );
      if (confirmed !== messages.actionConfirmRuntimeArguments()) return;

      // Writes through the same re-read-before-replace path as the startup hook.
      const result = await applyEnableProposedApi(target);
      if (result === "invalid") throw new Error("unsupported content");
      await vscode.window.showInformationMessage(
        messages.runtimeArgumentsApplied(),
      );
    } catch (error) {
      logError("[CopilotScheduler] Runtime arguments update failed:", {
        reason: this.sanitizeErrorDetailsForUser(
          error instanceof Error ? error.message : "",
        ),
      });
      await vscode.window.showWarningMessage(
        messages.runtimeArgumentsAutoFailed(),
      );
    }
  }

  private static buildModelPickerPayload(models: readonly ModelInfo[]): {
    modelPickerDefault: ReturnType<typeof buildModelPickerGroups>;
    experimentalModelQualityEnabled: boolean;
    experimentalModelQualityNote: string;
    modelConfigurationExecutionEnabled: boolean;
    modelConfigurationSetupAvailable: boolean;
    modelConfigurationSetupNote: string;
  } {
    const hostSupported = supportsConfiguredModelExecution();
    const systemAllowed = supportsSystemMessageForwarding();
    const systemDeclared = hasSystemMessageDeclaration();
    const experimentalModelQualityEnabled =
      systemDeclared && isExperimentalModelQualityEnabled();
    const modelConfigurationExecutionEnabled =
      systemDeclared && hostSupported && systemAllowed;
    const modelConfigurationSetupAvailable =
      hostSupported && systemDeclared && !systemAllowed;
    const modelConfigurationSetupNote = !hostSupported
      ? messages.modelOptionsHostUnsupported()
      : !systemDeclared
        ? messages.modelOptionsDeclarationMissing()
        : !systemAllowed
          ? messages.modelOptionsEnableInstructions()
          : "";
    const relabelDefaultVariant = (
      groups: ReturnType<typeof buildModelPickerGroups>,
    ) =>
      groups.map((group) => ({
        ...group,
        variants: group.variants.map((variant) => ({
          ...variant,
          legacyModelConfiguration: modelConfigurationExecutionEnabled
            ? migrateLegacyModelConfiguration(
                { modelReasoningEffort: variant.reasoningEffort },
                variant.model,
                supportsSystemMessageForwarding(),
              ).modelConfiguration
            : undefined,
          label:
            variant.label === "Default"
              ? messages.labelModelVariantDefault()
              : variant.label,
        })),
      }));

    return {
      modelPickerDefault: relabelDefaultVariant(
        buildModelPickerGroups(filterPickerModelCatalog(models), {
          includeExperimentalModelQualityVariants:
            experimentalModelQualityEnabled,
        }),
      ),
      experimentalModelQualityEnabled,
      modelConfigurationExecutionEnabled,
      modelConfigurationSetupAvailable,
      modelConfigurationSetupNote,
      experimentalModelQualityNote: experimentalModelQualityEnabled
        ? messages.labelModelExperimentalNote()
        : "",
    };
  }

  private static buildUpdateModelsMessage(): OutgoingWebviewMessage {
    return {
      type: "updateModels",
      models: this.cachedModels,
      chatFallbackModels: this.chatFallbackModels,
      ...this.buildModelPickerPayload(this.cachedModels),
    };
  }

  /**
   * Dispose the webview panel (e.g., on extension deactivation)
   */
  static dispose(): void {
    this.cancelModelRetry();
    if (this.panel) {
      this.panel.dispose();
      // onDidDispose handler will reset panel & readyState
    }
    this.promptPreviews.clear();
  }

  private static cancelModelRetry(): void {
    if (this.modelRetryTimer) {
      clearTimeout(this.modelRetryTimer);
      this.modelRetryTimer = undefined;
    }
  }

  /**
   * The model list can be empty right after startup, before Copilot Chat has
   * registered its models. While the panel is open and the list is still the
   * fallback, ask again a few times instead of waiting for a manual reload.
   */
  private static updateModelRetry(source: "api" | "fallback"): void {
    if (source === "api") {
      this.cancelModelRetry();
      this.modelRetryCount = 0;
      return;
    }
    if (
      !this.panel ||
      this.modelRetryTimer ||
      this.modelRetryCount >= this.MODEL_RETRY_MAX
    ) {
      return;
    }
    this.modelRetryTimer = setTimeout(() => {
      this.modelRetryTimer = undefined;
      if (!this.panel) return;
      this.modelRetryCount++;
      void this.refreshCachesAndNotifyPanel(true, true).catch(() => undefined);
    }, this.modelRetryIntervalMs);
  }

  private static prunePromptPreviews(tasks: readonly ScheduledTask[]): void {
    const promptPaths = new Map(
      tasks.map((task) => [
        task.id,
        typeof task.promptPath === "string" ? task.promptPath.trim() : "",
      ]),
    );
    for (const [taskId, preview] of this.promptPreviews) {
      if (promptPaths.get(taskId) !== preview.promptPath) {
        this.promptPreviews.delete(taskId);
      }
    }
  }

  private static enqueueMessage(message: OutgoingWebviewMessage): void {
    const existingIndex = this.pendingMessages.findIndex(
      (m) => m.type === message.type,
    );
    if (existingIndex >= 0) {
      this.pendingMessages[existingIndex] = message;
      return;
    }
    this.pendingMessages.push(message);
  }

  private static postMessage(message: OutgoingWebviewMessage): void {
    if (!this.panel) return;
    // Skills ride on the template refresh so every existing refresh path carries them.
    if (message.type === "updatePromptTemplates" && message.skills === undefined) {
      message = { ...message, skills: this.cachedSkills };
    }
    if (!this.webviewReady) {
      this.enqueueMessage(message);
      return;
    }
    void this.panel.webview.postMessage(message);
  }

  private static flushPendingMessages(): void {
    if (!this.panel || !this.webviewReady) return;
    if (this.pendingMessages.length === 0) return;
    const queue = this.pendingMessages;
    this.pendingMessages = [];
    for (const message of queue) {
      // Route through the wrapper to keep all sending logic consistent (U2).
      this.postMessage(message);
    }
  }

  /**
   * Show or reveal the webview panel
   */
  static async show(
    extensionUri: vscode.Uri,
    tasks: ScheduledTask[],
    onTaskAction: (action: TaskAction) => void,
    onTestPrompt?: (request: PromptExecutionRequest) => void,
    onPromptPreviewRequest?: (taskId: string) => void,
    onOpenPromptFile?: (taskId: string) => void,
  ): Promise<void> {
    this.extensionUri = extensionUri;
    this.currentTasks = tasks;
    this.prunePromptPreviews(tasks);
    this.onTaskActionCallback = onTaskAction;
    this.onTestPromptCallback = onTestPrompt;
    this.onPromptPreviewRequestCallback = onPromptPreviewRequest;
    this.onOpenPromptFileCallback = onOpenPromptFile;

    // Ensure we have baseline data for the first render (do not block the UI)
    if (this.cachedAgents.length === 0) {
      this.cachedAgents = CopilotExecutor.getBuiltInAgents();
    }
    if (this.cachedModels.length === 0) {
      this.cachedModels = CopilotExecutor.getFallbackModels();
    } else {
      this.cachedModels = this.localizeCachedModels(this.cachedModels);
    }

    const refreshInBackground = (forcePromptRefresh: boolean): void => {
      void this.refreshAgentsAndModels(true)
        .then(() => {
          this.postMessage({
            type: "updateAgents",
            agents: this.cachedAgents,
          });
          this.postMessage(this.buildUpdateModelsMessage());
        })
        .catch((error) => {
          const rawMessage =
            error instanceof Error ? error.message : String(error ?? "");
          logError(
            "[CopilotScheduler] Failed to refresh agents/models:",
            this.sanitizeErrorDetailsForUser(rawMessage),
          );
        });

      void this.refreshPromptTemplates(forcePromptRefresh)
        .then(() => {
          this.postMessage({
            type: "updatePromptTemplates",
            templates: this.cachedPromptTemplates,
          });
        })
        .catch((error) => {
          const rawMessage =
            error instanceof Error ? error.message : String(error ?? "");
          logError(
            "[CopilotScheduler] Failed to refresh prompt templates:",
            this.sanitizeErrorDetailsForUser(rawMessage),
          );
        });
    };

    if (this.panel) {
      // Reveal existing panel — send cached data immediately, then refresh in background.
      this.panel.reveal(vscode.ViewColumn.One);
      this.updateTasks(tasks);
      // Send already-cached agents/models/templates without rescanning
      this.postMessage({
        type: "updateAgents",
        agents: this.cachedAgents,
      });
      this.postMessage(this.buildUpdateModelsMessage());
      this.postMessage({
        type: "updatePromptTemplates",
        templates: this.cachedPromptTemplates,
      });
      // Keep reveal responsive while still syncing template file changes.
      refreshInBackground(true);
    } else {
      // Create new panel
      this.panel = vscode.window.createWebviewPanel(
        "copilotScheduler",
        messages.webviewTitle(),
        vscode.ViewColumn.One,
        {
          enableScripts: true,
          retainContextWhenHidden: true,
          localResourceRoots: [
            vscode.Uri.joinPath(extensionUri, "media"),
            vscode.Uri.joinPath(extensionUri, "images"),
          ],
        },
      );

      // New webview instance (or re-created panel) starts as not-ready.
      this.resetWebviewReadyState();
      const displaySettingsWatcher = vscode.workspace.onDidChangeConfiguration(
        (event) => {
          if (event.affectsConfiguration("copilotScheduler.showCopilotCliControls")) {
            this.postMessage({
              type: "updateDisplaySettings",
              ...this.getDisplaySettings(),
            });
          }
        },
      );

      // Set icon
      this.panel.iconPath = {
        light: vscode.Uri.joinPath(extensionUri, "images", "sidebar-icon.svg"),
        dark: vscode.Uri.joinPath(extensionUri, "images", "sidebar-icon.svg"),
      };

      // Set HTML content
      const htmlContent = this.getWebviewContent(
        this.panel.webview,
        tasks,
        this.cachedAgents,
        this.cachedModels,
        this.cachedPromptTemplates,
      );

      // Handle messages from webview (register before setting HTML to avoid races)
      this.panel.webview.onDidReceiveMessage(
        async (message: WebviewToExtensionMessage) => {
          try {
            await this.handleMessage(message);
          } catch (error) {
            const rawDetails =
              error instanceof Error ? error.message : String(error ?? "");
            const detailsForLog = this.sanitizeErrorDetailsForUser(rawDetails);
            const detailsForUser = this.resolveDisplayErrorMessage(rawDetails);
            logError("[CopilotScheduler] Webview message handling failed:", {
              type: (message as { type?: unknown } | undefined)?.type,
              error: detailsForLog,
            });
            this.showError(
              messages.webviewMessageHandlingFailed(detailsForUser),
            );
          }
        },
      );

      // Set HTML content
      this.panel.webview.html = htmlContent;

      // Handle panel disposal
      this.panel.onDidDispose(() => {
        displaySettingsWatcher.dispose();
        this.cancelModelRetry();
        this.panel = undefined;
        this.resetWebviewReadyState();
      });

      // First open: populate caches from source files.
      refreshInBackground(true);
    }
  }

  /**
   * Update tasks in the webview
   */
  private static getCurrentWorkspacePaths(): string[] {
    return (vscode.workspace.workspaceFolders ?? [])
      .map((f) => f.uri.fsPath)
      .filter(Boolean);
  }

  private static buildTaskViewModels(
    tasks: readonly ScheduledTask[],
  ): WebviewScheduledTask[] {
    return tasks.map((task) => ({
      ...task,
      scheduleSummary: task.runAt
        ? `${messages.labelRunOnceAt()}: ${new Date(task.runAt).toLocaleString()}`
        : formatCronForDisplay(task.cronExpression),
    }));
  }

  static updateTasks(tasks: ScheduledTask[]): void {
    this.currentTasks = tasks;
    this.prunePromptPreviews(tasks);
    this.postMessage({
      type: "updateTasks",
      tasks: this.buildTaskViewModels(tasks),
      workspacePaths: this.getCurrentWorkspacePaths(),
    });
  }

  static isPanelOpen(): boolean {
    return this.panel !== undefined;
  }

  /**
   * Push latest prompt-file state for file-backed tasks.
   *
   * Previews are merged by task id and always sent as the full set, because
   * `enqueueMessage` coalesces by message type while the webview is not ready.
   */
  static updatePromptPreviews(previews: PromptPreview[]): void {
    if (!this.panel) return;
    if (!Array.isArray(previews) || previews.length === 0) return;

    for (const preview of previews) {
      if (!preview || typeof preview.taskId !== "string") continue;
      const existing = this.promptPreviews.get(preview.taskId);
      if (
        existing &&
        Date.parse(existing.resolvedAt) > Date.parse(preview.resolvedAt)
      ) {
        continue;
      }
      this.promptPreviews.set(preview.taskId, preview);
    }

    this.postMessage({
      type: "updatePromptPreviews",
      previews: Array.from(this.promptPreviews.values()),
    });
  }

  /**
   * Show an error message inside the webview
   */
  static showError(errorMessage: string): void {
    const text = this.resolveDisplayErrorMessage(errorMessage);
    this.postMessage({
      type: "showError",
      text,
    });
  }

  private static sanitizeErrorDetailsForUser(message: string): string {
    const sanitized = sanitizeAbsolutePathDetails(
      message,
      messages.redactedPlaceholder(),
    );
    return sanitized.trim() ? sanitized : messages.webviewUnknown();
  }

  private static resolveDisplayErrorMessage(message: string): string {
    const safe = this.sanitizeErrorDetailsForUser(message);
    const firstLine = safe.split(/\r?\n/)[0] ?? "";
    return firstLine.trim() ? firstLine : messages.webviewUnknown();
  }

  /**
   * Refresh language in the webview
   */
  static refreshLanguage(tasks: ScheduledTask[]): void {
    if (this.panel) {
      // Re-rendering HTML resets the webview context; wait for the new instance to become ready.
      this.resetWebviewReadyState();

      // Synchronously rebuild built-in agents/models so the initial HTML
      // already reflects the new language (U17: avoid stale localized names).
      this.cachedAgents = CopilotExecutor.getBuiltInAgents();
      this.cachedModels = this.hasResolvedModelCatalog(this.cachedModels)
        ? this.localizeCachedModels(this.cachedModels)
        : CopilotExecutor.getFallbackModels();

      // Regenerate HTML with new language
      this.panel.webview.html = this.getWebviewContent(
        this.panel.webview,
        tasks,
        this.cachedAgents,
        this.cachedModels,
        this.cachedPromptTemplates,
      );

      // Re-send cached data once the webview is ready again.
      this.postMessage({
        type: "updateAgents",
        agents: this.cachedAgents,
      });
      this.postMessage(this.buildUpdateModelsMessage());
      this.postMessage({
        type: "updatePromptTemplates",
        templates: this.cachedPromptTemplates,
      });

      // Re-fetch agents/models/templates so that localized names reflect the new language
      void this.refreshCachesAndNotifyPanel(true).catch(() => {});
    }
  }

  /**
   * Refresh cached agents/models/templates and notify the webview without rebuilding HTML.
   * Use this for settings changes (e.g., global paths) to avoid resetting form state.
   */
  static async refreshCachesAndNotifyPanel(
    force = true,
    isModelRetry = false,
  ): Promise<void> {
    try {
      await this.refreshAgentsAndModels(force, isModelRetry);
    } catch {
      this.cachedAgents = CopilotExecutor.getBuiltInAgents();
      this.cachedModels = this.hasResolvedModelCatalog(this.cachedModels)
        ? this.localizeCachedModels(this.cachedModels)
        : CopilotExecutor.getFallbackModels();
    }

    const previousPromptTemplates = this.cachedPromptTemplates;
    try {
      await this.refreshPromptTemplates(force);
      this.hasShownPromptTemplateRefreshError = false;
    } catch (error) {
      this.cachedPromptTemplates = previousPromptTemplates;
      const rawMessage =
        error instanceof Error ? error.message : String(error ?? "");
      logError(
        "[CopilotScheduler] Failed to refresh prompt templates:",
        this.sanitizeErrorDetailsForUser(rawMessage),
      );
      if (this.panel && !this.hasShownPromptTemplateRefreshError) {
        this.hasShownPromptTemplateRefreshError = true;
        this.showError(messages.templateLoadError());
      }
    }

    if (!this.panel) return;

    this.postMessage({
      type: "updateAgents",
      agents: this.cachedAgents,
    });
    this.postMessage(this.buildUpdateModelsMessage());
    this.postMessage({
      type: "updatePromptTemplates",
      templates: this.cachedPromptTemplates,
    });
  }

  /**
   * Refresh settings-backed defaults in the existing webview without rebuilding HTML.
   */
  static refreshFormDefaults(): void {
    if (!this.panel) return;
    this.postMessage({
      type: "updateDefaults",
      ...this.getFormDefaults(),
    });
  }

  /**
   * Switch to the list tab, optionally showing a success toast
   */
  static switchToList(successMessage?: string): void {
    this.postMessage({ type: "switchToList", successMessage });
  }

  /**
   * Force the webview into "create new task" mode (clears edit state and form).
   */
  static startCreateTask(): void {
    this.postMessage({ type: "startCreateTask" });
  }

  /**
   * Focus on a specific task
   */
  static focusTask(taskId: string): void {
    if (!taskId) return;
    this.postMessage({
      type: "focusTask",
      taskId: taskId,
    });
  }

  /**
   * Start editing a specific task (opens edit mode in the webview)
   */
  static editTask(taskId?: string, protectUnsavedForm = false): void {
    if (!taskId) return;
    this.postMessage({
      type: "editTask",
      taskId: taskId,
      protectUnsavedForm,
    });
  }

  /**
   * Handle messages from webview
   */
  private static async handleMessage(
    message: WebviewToExtensionMessage,
  ): Promise<void> {
    switch (message.type) {
      case "confirmUnsavedFormChanges": {
        if (
          !Number.isSafeInteger(message.requestId) ||
          message.requestId < 1 ||
          (message.kind !== "openTask" && message.kind !== "replacePrompt")
        ) {
          logError("[CopilotScheduler] Invalid form confirmation request");
          this.showError(messages.webviewUnknown());
          break;
        }
        const panel = this.panel;
        const generation = this.webviewGeneration;
        if (!panel) {
          logDebug("[CopilotScheduler] Form confirmation has no webview panel");
          break;
        }
        const isOpenTask = message.kind === "openTask";
        const action = isOpenTask
          ? messages.actionDiscardAndOpen()
          : messages.actionReplacePrompt();
        const choice = await vscode.window.showWarningMessage(
          isOpenTask
            ? messages.confirmDiscardTaskFormEdits()
            : messages.confirmReplacePromptEdits(),
          { modal: true },
          action,
        );
        if (this.panel === panel && this.webviewGeneration === generation) {
          this.postMessage({
            type: "confirmUnsavedFormChangesResult",
            requestId: message.requestId,
            confirmed: choice === action,
          });
        }
        break;
      }

      case "createTask":
        if (this.onTaskActionCallback) {
          // Use a special action for create
          this.onTaskActionCallback({
            action: "edit",
            taskId: "__create__",
            data: message.data,
          });
        }
        break;

      case "updateTask":
        if (this.onTaskActionCallback) {
          this.onTaskActionCallback({
            action: "edit",
            taskId: message.taskId,
            data: message.data,
          });
        }
        break;

      case "testPrompt":
        if (this.onTestPromptCallback) {
          this.onTestPromptCallback({
            prompt: message.prompt,
            agent: message.agent,
            model: message.model,
            modelName: message.modelName,
            modelVendor: message.modelVendor,
            modelFamily: message.modelFamily,
            modelVersion: message.modelVersion,
            agentHostModelId: message.agentHostModelId,
            agentHostWorkspaceMode: message.agentHostWorkspaceMode,
            chatSession: message.chatSession,
            attachments: message.attachments,
            modelReasoningEffort: message.modelReasoningEffort,
            modelConfiguration: message.modelConfiguration,
            targetChatId: message.targetChatId,
            ...(message.modelFallback === true
              ? {
                  modelFallback: true,
                  ...(message.modelFallbackPolicy !== undefined
                    ? { modelFallbackPolicy: message.modelFallbackPolicy }
                    : {}),
                }
              : {}),
            ...(message.preventAgentHostFallback === true
              ? { preventAgentHostFallback: true }
              : {}),
            ...(message.useCopilotCli === true ? { useCopilotCli: true } : {}),
            ...(message.allowSchedulerTools === true
              ? { allowSchedulerTools: true }
              : {}),
            ...(effectiveTaskTimeout(message.timeout)
              ? { timeout: effectiveTaskTimeout(message.timeout) }
              : {}),
          });
        }
        break;

      case "openReleaseChannel":
        // The extension details page hosts the Pre-Release/Release switch.
        try {
          await vscode.commands.executeCommand(
            "extension.open",
            "yamapan.copilot-scheduler",
          );
        } catch {
          await vscode.env.openExternal(
            vscode.Uri.parse(
              "https://marketplace.visualstudio.com/items?itemName=yamapan.copilot-scheduler",
            ),
          );
        }
        break;

      case "openModelRuntimeArguments":
        if (
          !supportsConfiguredModelExecution() ||
          !hasSystemMessageDeclaration() ||
          supportsSystemMessageForwarding()
        )
          break;
        try {
          await vscode.commands.executeCommand(
            "workbench.action.configureRuntimeArguments",
          );
        } catch {
          await vscode.window.showWarningMessage(
            messages.modelRuntimeArgumentsUnavailable(),
          );
        }
        break;

      case "applyModelRuntimeArguments":
        if (
          !supportsConfiguredModelExecution() ||
          !hasSystemMessageDeclaration() ||
          supportsSystemMessageForwarding()
        )
          break;
        await this.applyModelRuntimeArguments();
        break;

      case "openAutoEnableSettings":
        await vscode.commands.executeCommand(
          "workbench.action.openSettings",
          "copilotScheduler.autoEnableProposedApi",
        );
        break;

      case "refreshAgents":
        await this.refreshAgentsAndModels(true);
        this.postMessage({
          type: "updateAgents",
          agents: this.cachedAgents,
        });
        this.postMessage(this.buildUpdateModelsMessage());
        break;

      case "refreshAgentHostChats":
        try {
          const chats = await CopilotExecutor.listAvailableAgentHostChats();
          this.postMessage({
            type: "updateAgentHostChats",
            chats: chats.map((chat) => ({
              bindingId: chat.bindingId,
              title: chat.title,
              workingDirectoryNames: chat.workingDirectories.map(
                (directory) => path.basename(directory),
              ),
            })),
          });
        } catch (error) {
          logDebug(
            `[CopilotScheduler] Could not load Agent Host chats: ${sanitizeAbsolutePathDetails(error instanceof Error ? error.message : String(error ?? ""))}`,
          );
          this.postMessage({
            type: "updateAgentHostChats",
            chats: [],
            error: messages.targetChatLoadFailed(),
          });
        }
        break;

      case "refreshAgentHostModels": {
        const generation = this.webviewGeneration;
        try {
          const models = await CopilotExecutor.listAvailableAgentHostModels();
          if (generation !== this.webviewGeneration) break;
          this.postMessage({
            type: "updateAgentHostModels",
            models: models.map((model) => ({ id: model.id, name: model.name })),
          });
        } catch (error) {
          if (generation !== this.webviewGeneration) break;
          logDebug(
            `[CopilotScheduler] Could not load Agent Host models: ${sanitizeAbsolutePathDetails(error instanceof Error ? error.message : String(error ?? ""))}`,
          );
          this.postMessage({
            type: "updateAgentHostModels",
            models: [],
            error: messages.agentHostModelsLoadFailed(),
          });
        }
        break;
      }

      case "refreshPrompts":
        {
          const previousPromptTemplates = this.cachedPromptTemplates;
          try {
            await this.refreshPromptTemplates(true);
            this.hasShownPromptTemplateRefreshError = false;
          } catch (error) {
            this.cachedPromptTemplates = previousPromptTemplates;
            const rawMessage =
              error instanceof Error ? error.message : String(error ?? "");
            logError(
              "[CopilotScheduler] Failed to refresh prompt templates:",
              this.sanitizeErrorDetailsForUser(rawMessage),
            );
            this.showError(messages.templateLoadError());
          }
        }
        this.postMessage({
          type: "updatePromptTemplates",
          templates: this.cachedPromptTemplates,
        });
        break;

      case "runTask":
        if (this.onTaskActionCallback) {
          this.onTaskActionCallback({
            action: "run",
            taskId: message.taskId,
          });
        }
        break;

      case "toggleTask":
        if (this.onTaskActionCallback) {
          this.onTaskActionCallback({
            action: "toggle",
            taskId: message.taskId,
          });
        }
        break;

      case "deleteTask":
        if (this.onTaskActionCallback) {
          this.onTaskActionCallback({
            action: "delete",
            taskId: message.taskId,
          });
        }
        break;

      case "duplicateTask":
        if (this.onTaskActionCallback) {
          this.onTaskActionCallback({
            action: "duplicate",
            taskId: message.taskId,
          });
        }
        break;

      case "moveTaskToCurrentWorkspace":
        if (this.onTaskActionCallback) {
          this.onTaskActionCallback({
            action: "moveToCurrentWorkspace",
            taskId: message.taskId,
          });
        }
        break;

      case "copyTask":
        if (this.onTaskActionCallback) {
          this.onTaskActionCallback({
            action: "copy",
            taskId: message.taskId,
          });
        }
        break;

      case "loadPromptTemplate":
        await this.loadPromptTemplateContent(
          message.path,
          message.source,
          message.formGeneration,
          message.templateRequestId,
        );
        break;

      case "requestPromptPreview":
        this.onPromptPreviewRequestCallback?.(message.taskId);
        break;

      case "openPromptFile":
        this.onOpenPromptFileCallback?.(message.taskId);
        break;

      case "pickAttachments":
        await this.pickAttachments(
          message.scope,
          message.existing,
          message.browse === true,
          message.taskId,
          message.formGeneration,
        );
        break;

      case "openAttachment":
        await this.openAttachment(
          message.attachment,
          message.scope,
          message.taskId,
        );
        break;

      case "webviewReady":
        this.webviewReady = true;
        // Flush any messages that were queued while the webview was not ready.
        // Cached agents/models/templates are already enqueued by refreshLanguage
        // or show(), so we only need to flush here to avoid duplicates.
        this.flushPendingMessages();
        for (const task of this.currentTasks) {
          if (
            task.promptSource !== "inline" &&
            typeof task.promptPath === "string" &&
            task.promptPath.trim()
          ) {
            this.onPromptPreviewRequestCallback?.(task.id);
          }
        }
        break;
    }
  }

  /**
   * Refresh agents and models cache
   */
  private static async refreshAgentsAndModels(
    force = false,
    isModelRetry = false,
  ): Promise<void> {
    if (
      !force &&
      this.cachedAgents.length > 0 &&
      this.cachedModels.length > 0
    ) {
      return;
    }
    if (force && !isModelRetry) {
      this.modelRetryCount = 0;
    }

    try {
      // When the user (or a file watcher) forces a refresh, bypass the
      // executor-level agent cache so freshly edited *.agent.md / AGENTS.md
      // files are picked up.
      this.cachedAgents = await CopilotExecutor.getAllAgents(force);
    } catch {
      this.cachedAgents = CopilotExecutor.getBuiltInAgents();
    }

    const generation = ++this.modelRefreshGeneration;
    try {
      const result = await CopilotExecutor.getAvailableModelsWithSource();
      if (generation !== this.modelRefreshGeneration) return;
      this.chatFallbackModels = filterPickerModelCatalog(result.liveFallbackModels ?? [])
        .map(({ id, vendor, name }) => ({ id, vendor, name }));
      if (
        result.source === "fallback" &&
        this.hasResolvedModelCatalog(this.cachedModels)
      ) {
        this.cachedModels = this.localizeCachedModels(this.cachedModels).map(
          (model) => ({
            ...model,
            configurationStatus: "unavailable",
            configurationOptions: [],
          }),
        );
      } else {
        this.cachedModels = this.localizeCachedModels(result.models);
      }
      this.updateModelRetry(result.source);
    } catch {
      if (generation !== this.modelRefreshGeneration) return;
      this.chatFallbackModels = [];
      this.cachedModels = this.hasResolvedModelCatalog(this.cachedModels)
        ? this.localizeCachedModels(this.cachedModels).map((model) => ({
            ...model,
            configurationStatus: "unavailable",
            configurationOptions: [],
          }))
        : CopilotExecutor.getFallbackModels();
      this.updateModelRetry("fallback");
    }

    // Ensure we always have at least fallback data
    if (this.cachedAgents.length === 0) {
      this.cachedAgents = CopilotExecutor.getBuiltInAgents();
    }
    if (this.cachedModels.length === 0) {
      this.cachedModels = CopilotExecutor.getFallbackModels();
    } else {
      this.cachedModels = this.localizeCachedModels(this.cachedModels);
    }
  }

  /**
   * Refresh prompt templates cache
   */
  private static async refreshPromptTemplates(force = false): Promise<void> {
    if (!force && this.cachedPromptTemplates.length > 0) {
      return;
    }

    this.cachedPromptTemplates = await this.getPromptTemplates();
    await this.refreshSkills();
  }

  /** Skill discovery must never break template refresh, so failures leave an empty list. */
  private static async refreshSkills(): Promise<void> {
    try {
      const discovered = await discoverWorkspaceSkills();
      this.cachedSkills = discovered.skills;
      if (discovered.ambiguous.length > 0) {
        logDebug(
          `[CopilotScheduler] Skills left out because the name exists in several places: ${discovered.ambiguous.join(", ")}`,
        );
      }
    } catch (error) {
      this.cachedSkills = [];
      logDebug(
        "[CopilotScheduler] Skill discovery failed:",
        this.sanitizeErrorDetailsForUser(
          error instanceof Error ? error.message : String(error ?? ""),
        ),
      );
    }
  }

  private static buildPromptTemplateContextLabel(
    templatePath: string,
    source: "local" | "global",
    workspaceFolders: readonly vscode.WorkspaceFolder[],
    globalPath?: string,
  ): string {
    const resolvedTemplatePath = path.resolve(templatePath);

    if (source === "local") {
      for (const folder of workspaceFolders) {
        const promptsRoot = path.join(folder.uri.fsPath, ".github", "prompts");
        const relativePath = path.relative(promptsRoot, resolvedTemplatePath);
        if (
          !relativePath ||
          relativePath.startsWith("..") ||
          path.isAbsolute(relativePath)
        ) {
          continue;
        }

        const relativeDir = path.dirname(relativePath);
        const sourceLabel = messages.labelPromptLocalFile();
        if (relativeDir && relativeDir !== ".") {
          return `${sourceLabel}: ${folder.name}/${relativeDir}`;
        }
        return workspaceFolders.length > 1
          ? `${sourceLabel}: ${folder.name}`
          : sourceLabel;
      }

      return messages.labelPromptLocalFile();
    }

    if (globalPath) {
      const relativePath = path.relative(globalPath, resolvedTemplatePath);
      if (
        relativePath &&
        !relativePath.startsWith("..") &&
        !path.isAbsolute(relativePath)
      ) {
        const relativeDir = path.dirname(relativePath);
        if (relativeDir && relativeDir !== ".") {
          return `${messages.labelPromptGlobalFile()}: ${relativeDir}`;
        }
      }
    }

    return messages.labelPromptGlobalFile();
  }

  private static applyPromptTemplateDisplayNames(
    templates: PromptTemplate[],
    workspaceFolders: readonly vscode.WorkspaceFolder[],
    globalPath?: string,
  ): PromptTemplate[] {
    const nameCounts = new Map<string, number>();
    for (const template of templates) {
      nameCounts.set(template.name, (nameCounts.get(template.name) ?? 0) + 1);
    }

    return templates.map((template) => {
      if ((nameCounts.get(template.name) ?? 0) <= 1) {
        return template;
      }

      return {
        ...template,
        displayName: `${template.name} (${this.buildPromptTemplateContextLabel(template.path, template.source, workspaceFolders, globalPath)})`,
      };
    });
  }

  private static async collectMarkdownTemplatePaths(
    rootDir: vscode.Uri,
  ): Promise<string[]> {
    const files: string[] = [];
    const dirsToScan: vscode.Uri[] = [rootDir];

    while (dirsToScan.length > 0) {
      const currentDir = dirsToScan.pop();
      if (!currentDir) {
        continue;
      }

      let entries: [string, vscode.FileType][];
      try {
        entries = await vscode.workspace.fs.readDirectory(currentDir);
      } catch {
        continue;
      }

      for (const [name, fileType] of entries) {
        const entryUri = vscode.Uri.joinPath(currentDir, name);

        if (fileType === vscode.FileType.Directory) {
          dirsToScan.push(entryUri);
          continue;
        }

        if (fileType !== vscode.FileType.File) {
          continue;
        }

        if (!isPromptTemplateMarkdownFile(name)) {
          continue;
        }

        files.push(entryUri.fsPath);
      }
    }

    return files;
  }

  /**
   * Get prompt templates from local and global locations
   */
  private static async getPromptTemplates(): Promise<PromptTemplate[]> {
    const templates: PromptTemplate[] = [];
    const workspaceFolders = vscode.workspace.workspaceFolders ?? [];

    // Get local templates (.github/prompts/*.md)
    for (const folder of workspaceFolders) {
      const localPromptDir = vscode.Uri.joinPath(
        folder.uri,
        ".github",
        "prompts",
      );
      const templatePaths =
        await this.collectMarkdownTemplatePaths(localPromptDir);
      for (const templatePath of templatePaths) {
        templates.push({
          path: templatePath,
          name: getPromptTemplateDisplayName(templatePath),
          source: "local",
        });
      }
    }

    // Get global templates
    const globalPath = this.getGlobalPromptsPath();
    if (globalPath) {
      const templatePaths = await this.collectMarkdownTemplatePaths(
        vscode.Uri.file(globalPath),
      );
      for (const templatePath of templatePaths) {
        templates.push({
          path: templatePath,
          name: getPromptTemplateDisplayName(templatePath),
          source: "global",
        });
      }
    }

    const templatesWithDisplayNames = this.applyPromptTemplateDisplayNames(
      templates,
      workspaceFolders,
      globalPath,
    );
    templatesWithDisplayNames.sort((a, b) =>
      (a.displayName || a.name).localeCompare(b.displayName || b.name),
    );
    return templatesWithDisplayNames;
  }

  /**
   * Let the user pick files to attach, then push the result back to the webview.
   */
  private static async pickAttachments(
    scope: TaskScope,
    existing: TaskAttachment[],
    browse: boolean,
    taskId: string | undefined,
    formGeneration?: number,
  ): Promise<void> {
    const panel = this.panel;
    const webviewGeneration = this.webviewGeneration;
    const existingKeys = new Set(
      (Array.isArray(existing) ? existing : [])
        .filter((item) => item && typeof item.path === "string")
        .map((item) => `${item.source}:${item.path.toLowerCase()}`),
    );

    const roots = this.getAttachmentRoots(scope, taskId);
    if (roots.length === 0) {
      void vscode.window.showWarningMessage(
        messages.pickAttachmentNoCandidates(),
      );
      return;
    }

    const picked = browse
      ? await this.pickAttachmentsWithOpenDialog(scope, roots)
      : await this.pickAttachmentsWithQuickPick(roots, existingKeys, scope);

    const added = picked.filter(
      (item) => !existingKeys.has(`${item.source}:${item.path.toLowerCase()}`),
    );
    if (added.length === 0) {
      return;
    }

    if (this.panel !== panel || this.webviewGeneration !== webviewGeneration) {
      return;
    }
    this.postMessage({
      type: "attachmentsPicked",
      attachments: added,
      scope,
      formGeneration,
    });
  }

  private static async pickAttachmentsWithQuickPick(
    roots: AttachmentRoot[],
    existingKeys: Set<string>,
    scope: TaskScope,
  ): Promise<TaskAttachment[]> {
    const candidates = await this.collectAttachmentCandidates(roots, scope);
    const selectable = candidates.filter(
      (item) =>
        !item.attachment ||
        !existingKeys.has(
          `${item.attachment.source}:${item.attachment.path.toLowerCase()}`,
        ),
    );

    if (!selectable.some((item) => item.attachment)) {
      void vscode.window.showInformationMessage(
        messages.pickAttachmentNoCandidates(),
      );
      return [];
    }

    const selection = await vscode.window.showQuickPick(selectable, {
      canPickMany: true,
      matchOnDescription: true,
      matchOnDetail: true,
      title: messages.pickAttachmentTitle(),
      placeHolder: messages.pickAttachmentTitle(),
    });

    return (selection ?? [])
      .map((item) => item.attachment)
      .filter((item): item is TaskAttachment => Boolean(item));
  }

  private static async pickAttachmentsWithOpenDialog(
    scope: TaskScope,
    roots: AttachmentRoot[],
  ): Promise<TaskAttachment[]> {
    const defaultUri = roots[0]?.uri;
    const selected = await vscode.window.showOpenDialog({
      canSelectMany: true,
      canSelectFolders: false,
      canSelectFiles: true,
      defaultUri,
      openLabel: messages.actionAddAttachment(),
      title: messages.pickAttachmentTitle(),
    });

    const attachments: TaskAttachment[] = [];
    for (const uri of selected ?? []) {
      const attachment = this.toAttachment(uri.fsPath, roots);
      if (attachment) {
        attachments.push(attachment);
      } else {
        void vscode.window.showWarningMessage(
          scope === "global"
            ? messages.attachmentLocalOnGlobalScope()
            : messages.attachmentOutsideRoot(path.basename(uri.fsPath)),
        );
      }
    }
    return attachments;
  }

  /**
   * Roots the picker may offer. A workspace-scoped task binds to exactly one
   * folder, so offering every folder would let the user pick a file that always
   * fails to resolve at run time.
   */
  private static getAttachmentRoots(
    scope: TaskScope,
    taskId?: string,
  ): AttachmentRoot[] {
    const roots: AttachmentRoot[] = [];

    if (scope !== "global") {
      const boundPath = this.resolveBoundWorkspacePath(taskId);
      const folder = boundPath
        ? (vscode.workspace.workspaceFolders ?? []).find(
            (candidate) =>
              normalizeForCompare(candidate.uri.fsPath) ===
              normalizeForCompare(boundPath),
          )
        : undefined;
      if (folder) {
        roots.push({ source: "local", label: folder.name, uri: folder.uri });
      }
    }

    const globalPath = this.getGlobalPromptsPath();
    if (globalPath) {
      roots.push({
        source: "global",
        label: messages.pickAttachmentGlobalFiles(),
        uri: vscode.Uri.file(globalPath),
      });
    }

    return roots;
  }

  /** Workspace folder the edited task is bound to, or the one a new task would bind to. */
  private static resolveBoundWorkspacePath(
    taskId?: string,
  ): string | undefined {
    if (taskId) {
      const task = this.currentTasks.find((item) => item.id === taskId);
      if (task) {
        return task.scope === "workspace" ? task.workspacePath : undefined;
      }
    }
    return getPreferredWorkspaceRootPath();
  }

  /** Convert an absolute path into a stored attachment, or undefined when out of bounds. */
  private static toAttachment(
    fsPath: string,
    roots: AttachmentRoot[],
  ): TaskAttachment | undefined {
    for (const root of roots) {
      const relative = path.relative(root.uri.fsPath, fsPath);
      const normalized = normalizeAttachmentPath(relative);
      if (!normalized || isDeniedAttachmentPath(normalized)) {
        continue;
      }
      return { source: root.source, path: normalized };
    }
    return undefined;
  }

  private static async collectAttachmentCandidates(
    roots: AttachmentRoot[],
    scope: TaskScope,
  ): Promise<Array<vscode.QuickPickItem & { attachment?: TaskAttachment }>> {
    const items: Array<vscode.QuickPickItem & { attachment?: TaskAttachment }> =
      [];
    const seen = new Set<string>();

    const push = (
      group: string,
      fsPath: string,
      isRecommended: boolean,
    ): void => {
      const attachment = this.toAttachment(fsPath, roots);
      if (!attachment) {
        return;
      }
      const key = `${attachment.source}:${attachment.path.toLowerCase()}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      items.push({
        label: getAttachmentDisplayName(attachment),
        description: attachment.path,
        detail: isRecommended ? undefined : group,
        attachment,
      });
    };

    const recommended: Array<{ group: string; paths: string[] }> = [];
    const others: Array<{ group: string; paths: string[] }> = [];

    for (const root of roots) {
      if (root.source === "local") {
        recommended.push({
          group: root.label,
          paths: (
            await vscode.workspace.findFiles(
              new vscode.RelativePattern(
                root.uri,
                SchedulerWebview.RECOMMENDED_ATTACHMENT_GLOB,
              ),
              undefined,
              SchedulerWebview.MAX_ATTACHMENT_CANDIDATES,
            )
          ).map((uri) => uri.fsPath),
        });
        others.push({
          group: root.label,
          paths: (
            await vscode.workspace.findFiles(
              new vscode.RelativePattern(root.uri, "**/*"),
              SchedulerWebview.ATTACHMENT_EXCLUDE_GLOB,
              SchedulerWebview.MAX_ATTACHMENT_CANDIDATES,
            )
          ).map((uri) => uri.fsPath),
        });
      } else {
        others.push({
          group: root.label,
          paths: await this.collectFilesInDirectory(
            root.uri,
            SchedulerWebview.MAX_ATTACHMENT_CANDIDATES,
          ),
        });
      }
    }

    const recommendedCount = recommended.reduce(
      (total, entry) => total + entry.paths.length,
      0,
    );
    if (recommendedCount > 0) {
      items.push({
        label: messages.pickAttachmentRecommended(),
        kind: vscode.QuickPickItemKind.Separator,
      });
      for (const entry of recommended) {
        for (const fsPath of entry.paths) {
          push(entry.group, fsPath, true);
        }
      }
    }

    items.push({
      label:
        scope === "global"
          ? messages.pickAttachmentGlobalFiles()
          : messages.pickAttachmentWorkspaceFiles(),
      kind: vscode.QuickPickItemKind.Separator,
    });
    for (const entry of others) {
      for (const fsPath of entry.paths) {
        push(entry.group, fsPath, false);
      }
    }

    return items;
  }

  private static async collectFilesInDirectory(
    dir: vscode.Uri,
    limit: number,
  ): Promise<string[]> {
    const results: string[] = [];
    const queue: vscode.Uri[] = [dir];

    while (queue.length > 0 && results.length < limit) {
      const current = queue.shift();
      if (!current) {
        break;
      }
      let entries: Array<[string, vscode.FileType]>;
      try {
        entries = await vscode.workspace.fs.readDirectory(current);
      } catch {
        continue;
      }
      for (const [name, fileType] of entries) {
        if (results.length >= limit) {
          break;
        }
        const child = vscode.Uri.joinPath(current, name);
        if (fileType === vscode.FileType.Directory) {
          queue.push(child);
        } else if (fileType === vscode.FileType.File) {
          results.push(child.fsPath);
        }
      }
    }

    return results;
  }

  private static async openAttachment(
    attachment: TaskAttachment,
    scope: TaskScope,
    taskId?: string,
  ): Promise<void> {
    const normalized = normalizeAttachmentPath(attachment?.path);
    if (!normalized) {
      return;
    }

    for (const root of this.getAttachmentRoots(scope, taskId)) {
      if (root.source !== attachment.source) {
        continue;
      }
      const target = vscode.Uri.joinPath(root.uri, ...normalized.split("/"));
      const resolved = this.toAttachment(target.fsPath, [root]);
      if (!resolved) {
        continue;
      }
      try {
        await vscode.window.showTextDocument(target, { preview: true });
        return;
      } catch {
        // Try the next root; the file may live in another workspace folder.
      }
    }

    void vscode.window.showWarningMessage(
      messages.attachmentsMissingAtExecution(normalized),
    );
  }

  /**
   * Get global prompts path
   */
  private static getGlobalPromptsPath(): string | undefined {
    const config = vscode.workspace.getConfiguration("copilotScheduler");
    return resolveGlobalPromptsRoot(
      config.get<string>("globalPromptsPath", ""),
    );
  }

  /**
   * Load prompt template content
   */
  private static async loadPromptTemplateContent(
    templatePath: string,
    source: "local" | "global",
    formGeneration?: number,
    templateRequestId?: number,
  ): Promise<void> {
    const panel = this.panel;
    const webviewGeneration = this.webviewGeneration;
    try {
      const validation = validateTemplateLoadRequest({
        templatePath,
        source,
        cachedTemplates: this.cachedPromptTemplates,
        workspaceFolderPaths: (vscode.workspace.workspaceFolders ?? [])
          .map((f) => f.uri.fsPath)
          .filter(Boolean),
        globalPromptsPath: this.getGlobalPromptsPath(),
      });

      if (!validation.ok) {
        throw new Error(`Template load rejected: ${validation.reason}`);
      }

      const resolvedPath = path.resolve(templatePath);
      const bytes = await vscode.workspace.fs.readFile(
        vscode.Uri.file(resolvedPath),
      );
      const content = Buffer.from(bytes).toString("utf8");
      if (this.panel !== panel || this.webviewGeneration !== webviewGeneration) {
        return;
      }
      this.postMessage({
        type: "promptTemplateLoaded",
        content: content,
        path: templatePath,
        formGeneration,
        templateRequestId,
      });
    } catch (error) {
      const templateFile = path.basename(templatePath);
      const rawError =
        error instanceof Error ? error.message : String(error ?? "");
      const safeError = this.sanitizeErrorDetailsForUser(rawError);
      logError("[CopilotScheduler] Template load failed:", {
        templateFile,
        source,
        error: safeError,
      });
      const message = messages.templateLoadError();
      if (this.panel === panel && this.webviewGeneration === webviewGeneration) {
        this.postMessage({
          type: "showError",
          text: this.resolveDisplayErrorMessage(message),
          formGeneration,
          templateRequestId,
        });
      }
    }
  }

  /**
   * Generate nonce for CSP
   */
  private static getNonce(): string {
    let text = "";
    const possible =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    for (let i = 0; i < 32; i++) {
      text += possible.charAt(Math.floor(Math.random() * possible.length));
    }
    return text;
  }

  private static serializeForWebview(value: unknown): string {
    const json = JSON.stringify(value ?? null) ?? "null";
    // Escape < and U+2028/U+2029 to avoid breaking the surrounding <script>
    return json
      .replace(/</g, "\\u003c")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029");
  }

  private static escapeHtmlAttr(str: string): string {
    return str
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  private static escapeHtml(str: string): string {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  private static buildFriendlyIntervalOptions(
    strings: Record<string, string>,
    escapeHtml: (value: string) => string,
  ): string {
    return FRIENDLY_INTERVAL_MINUTES.map((minutes) => {
      const label =
        minutes % 60 === 0
          ? strings.cronPreviewEveryNHours.replace("{n}", String(minutes / 60))
          : strings.cronPreviewEveryNMinutes.replace("{n}", String(minutes));
      return `<option value="${minutes}"${minutes === 20 ? " selected" : ""}>${escapeHtml(label)}</option>`;
    }).join("");
  }

  private static buildNumberOptions(
    length: number,
    selected: number,
    formatLabel: (value: number) => string,
  ): string {
    return Array.from(
      { length },
      (_, value) =>
        `<option value="${value}"${value === selected ? " selected" : ""}>${formatLabel(value)}</option>`,
    ).join("");
  }

  private static buildDayOfMonthOptions(): string {
    return Array.from({ length: 28 }, (_, index) => {
      const day = index + 1;
      return `<option value="${day}"${day === 1 ? " selected" : ""}>${day}</option>`;
    }).join("");
  }

  /**
   * Generate webview HTML content
   */
  private static getWebviewContent(
    webview: vscode.Webview,
    tasks: ScheduledTask[],
    agents: AgentInfo[],
    models: ModelInfo[],
    promptTemplates: PromptTemplate[],
  ): string {
    const nonce = this.getNonce();
    const isJa = isJapanese();
    const presets = getCronPresets();
    const {
      defaultScope,
      defaultAutoMode,
      defaultChatSession,
      defaultChatSessionNote,
      defaultJitterSeconds,
    } = this.getFormDefaults();
    const initialTasks = Array.isArray(tasks) ? tasks : [];
    const initialAgents = Array.isArray(agents) ? agents : [];
    const initialModels = Array.isArray(models) ? models : [];
    const initialTemplates = Array.isArray(promptTemplates)
      ? promptTemplates
      : [];
    const initialModelPickerPayload =
      this.buildModelPickerPayload(initialModels);

    // Localized strings
    const strings = {
      title: messages.webviewTitle(),
      tabCreate: messages.tabCreate(),
      tabEdit: messages.tabEdit(),
      tabList: messages.tabList(),
      labelTaskName: messages.labelTaskName(),
      labelPromptType: messages.labelPromptType(),
      labelPromptInline: messages.labelPromptInline(),
      labelPromptLocal: messages.labelPromptLocal(),
      labelPromptGlobal: messages.labelPromptGlobal(),
      labelPromptLocalFile: messages.labelPromptLocalFile(),
      labelPromptGlobalFile: messages.labelPromptGlobalFile(),
      labelPromptFile: messages.labelPromptFile(),
      skillListEmpty: messages.skillListEmpty(),
      skillOrTemplateRequired: messages.skillOrTemplateRequired(),
      labelPromptFileSource: messages.labelPromptFileSource(),
      labelPromptFileSynced: messages.labelPromptFileSynced(),
      labelPromptFileDiff: messages.labelPromptFileDiff(),
      labelPromptFileUnavailable: messages.labelPromptFileUnavailable(),
      promptFileExecutionNote: messages.promptFileExecutionNote(),
      promptFileNotLoadedNote: messages.promptFileNotLoadedNote(),
      promptFileStaleHint: messages.promptFileStaleHint(),
      actionLoadLatestPrompt: messages.actionLoadLatestPrompt(),
      actionOpenPromptFile: messages.actionOpenPromptFile(),
      labelAttachments: messages.labelAttachments(),
      labelAttachmentsNote: messages.labelAttachmentsNote(),
      labelNoAttachments: messages.labelNoAttachments(),
      actionAddAttachment: messages.actionAddAttachment(),
      actionBrowseAttachment: messages.actionBrowseAttachment(),
      actionOpenAttachment: messages.actionOpenAttachment(),
      actionRemoveAttachment: messages.actionRemoveAttachment(),
      attachmentAdded: messages.attachmentAdded(),
      attachmentRemoved: messages.attachmentRemoved(),
      attachmentMissingLabel: messages.attachmentMissingLabel(),
      attachmentAlreadyAdded: messages.attachmentAlreadyAdded(),
      attachmentLocalOnGlobalScope: messages.attachmentLocalOnGlobalScope(),
      attachmentLimitExceeded:
        messages.attachmentLimitExceeded(MAX_TASK_ATTACHMENTS),
      taskFormChangedDuringConfirmation:
        messages.taskFormChangedDuringConfirmation(),
      taskFormSaveInProgress: messages.taskFormSaveInProgress(),
      taskFormFileResultOutdated: messages.taskFormFileResultOutdated(),
      taskNotFound: messages.taskNotFound(),
      labelPrompt: messages.labelPrompt(),
      labelSchedule: messages.labelSchedule(),
      labelCronExpression: messages.labelCronExpression(),
      labelRunOnceAt: messages.labelRunOnceAt(),
      labelAfterRun: messages.labelAfterRun(),
      labelAfterRunDisable: messages.labelAfterRunDisable(),
      labelAfterRunDelete: messages.labelAfterRunDelete(),
      labelPreset: messages.labelPreset(),
      labelCustom: messages.labelCustom(),
      labelAgent: messages.labelAgent(),
      labelAgentNote: messages.labelAgentNote(),
      labelSharedModel: messages.labelSharedModel(),
      labelDynamicModelOptions: messages.labelDynamicModelOptions(),
      actionOpenModelRuntimeArguments:
        messages.actionOpenModelRuntimeArguments(),
      actionApplyModelRuntimeArguments:
        messages.actionApplyModelRuntimeArguments(),
      actionLearnMoreRuntimeArguments:
        messages.actionLearnMoreRuntimeArguments(),
      actionOpenReleaseChannel: hasSystemMessageDeclaration()
        ? messages.actionOpenStableRelease()
        : messages.actionOpenPreviewRelease(),
      labelInheritModelOptions: messages.labelInheritModelOptions(),
      labelDynamicModelOptionsBlocked:
        messages.labelDynamicModelOptionsBlocked(),
      labelModelSchemaUnavailable: messages.labelModelSchemaUnavailable(),
      labelInvalidModelConfiguration: messages.labelInvalidModelConfiguration(),
      actionInheritModelConfiguration:
        messages.actionInheritModelConfiguration(),
      labelModelVariant: messages.labelModelVariant(),
      labelModelVariantDefault: messages.labelModelVariantDefault(),
      labelModelNote: messages.labelModelNote(),
      labelModelExperimentalNote: messages.labelModelExperimentalNote(),
      labelModelVariantNote: messages.labelModelVariantNote(),
      labelModelDefaultOnlyNote: messages.labelModelDefaultOnlyNote(),
      labelScope: messages.labelScope(),
      labelTaskScope: messages.labelTaskScope(),
      labelScopeGlobal: messages.labelScopeGlobal(),
      labelScopeWorkspace: messages.labelScopeWorkspace(),
      labelEnabled: messages.labelEnabled(),
      labelDisabled: messages.labelDisabled(),
      labelStatus: messages.labelStatus(),
      labelNextRun: messages.labelNextRun(),
      labelLastRun: messages.labelLastRun(),
      labelNever: messages.labelNever(),
      labelRunFirstInOneMinute: messages.labelRunFirstInOneMinute(),
      labelAutoMode: messages.labelAutoMode(),
      labelSkill: messages.labelSkill(),
      placeholderSelectSkill: messages.placeholderSelectSkill(),
      labelSkillShowAll: messages.labelSkillShowAll(),
      skillScopeWorkspace: messages.skillScopeWorkspace(),
      skillScopeUser: messages.skillScopeUser(),
      skillGroupExplicit: messages.skillGroupExplicit(),
      skillGroupAuto: messages.skillGroupAuto(),
      skillKindExplicit: messages.skillKindExplicit(),
      skillKindAuto: messages.skillKindAuto(),
      labelModelFallback: messages.labelModelFallback(),
      labelModelFallbackStrategy: messages.labelModelFallbackStrategy(),
      modelFallbackDiverse: messages.modelFallbackDiverse(),
      modelFallbackSimilar: messages.modelFallbackSimilar(),
      labelChatFallbackModel: messages.labelChatFallbackModel(),
      labelHostFallbackModel: messages.labelHostFallbackModel(),
      modelFallbackAutomatic: messages.modelFallbackAutomatic(),
      labelAgentHostModel: messages.labelAgentHostModel(),
      agentHostModelUnpinned: messages.agentHostModelUnpinned(),
      agentHostModelNote: messages.agentHostModelNote(),
      agentHostModelsLoading: messages.agentHostModelsLoading(),
      agentHostModelsLoadFailed: messages.agentHostModelsLoadFailed(),
      agentHostModelsEmpty: messages.agentHostModelsEmpty(),
      agentHostModelsDuplicate: messages.agentHostModelsDuplicate(),
      agentHostModelSavedUnverified: messages.agentHostModelSavedUnverified(),
      labelPreventAgentHostFallback: messages.labelPreventAgentHostFallback(),
      webviewPreventAgentHostFallbackNote:
        messages.webviewPreventAgentHostFallbackNote(),
      labelAllowSchedulerTools: messages.labelAllowSchedulerTools(),
      webviewAllowSchedulerToolsNote: messages.webviewAllowSchedulerToolsNote(),
      labelUseCopilotCli: messages.labelUseCopilotCli(),
      labelTaskTimeout: messages.labelTaskTimeout(),
      taskTimeoutInherit: messages.taskTimeoutInherit(),
      taskTimeoutOff: messages.taskTimeoutOff(),
      taskTimeoutOn: messages.taskTimeoutOn(),
      labelTaskTimeoutMinutes: messages.labelTaskTimeoutMinutes(),
      webviewTaskTimeoutNote: messages.webviewTaskTimeoutNote(),
      webviewUseCopilotCliNote: messages.webviewUseCopilotCliNote(),
      webviewCopilotCliConfigured: messages.webviewCopilotCliConfigured(),
      labelChatSession: messages.labelChatSession(),
      labelAgentHostWorkspaceMode: messages.labelAgentHostWorkspaceMode(),
      agentHostWorkspaceModeDefault: messages.agentHostWorkspaceModeDefault(),
      agentHostWorkspaceModeFolder: messages.agentHostWorkspaceModeFolder(),
      agentHostWorkspaceModeWorktree: messages.agentHostWorkspaceModeWorktree(),
      agentHostWorkspaceModeNote: messages.webviewAgentHostWorkspaceModeNote(),
      agentHostWorkspaceModeInactive: messages.agentHostWorkspaceModeInactive(),
      agentHostWorkspaceModeInvalid: messages.agentHostWorkspaceModeInvalid(),
      labelChatSessionDefault: messages.labelChatSessionDefault(),
      labelChatSessionNew: messages.labelChatSessionNew(),
      labelChatSessionContinue: messages.labelChatSessionContinue(),
      labelTargetChat: messages.labelTargetChat(),
      labelTargetChatDefault: messages.labelTargetChatDefault(),
      targetChatLoadNote: messages.targetChatLoadNote(),
      targetChatLoading: messages.targetChatLoading(),
      targetChatLoadFailed: messages.targetChatLoadFailed(),
      labelJitterSeconds: messages.labelJitterSeconds(),
      labelMaxExecutionsPerDay: messages.labelMaxExecutionsPerDay(),
      labelAllowOverlappingRuns: messages.labelAllowOverlappingRuns(),
      webviewAllowOverlappingRunsNote: messages.webviewAllowOverlappingRunsNote(),
      labelAllowedTimeWindow: messages.labelAllowedTimeWindow(),
      labelAllowedTimeWindowEnabled: messages.labelAllowedTimeWindowEnabled(),
      labelAllowedTimeStart: messages.labelAllowedTimeStart(),
      labelAllowedTimeEnd: messages.labelAllowedTimeEnd(),
      placeholderTaskName: messages.placeholderTaskName(),
      placeholderPrompt: messages.placeholderPrompt(),
      placeholderCron: messages.placeholderCron(),
      invalidCronExpression: messages.invalidCronExpression(),
      invalidTimeWindowFormat: messages.invalidTimeWindowFormat(),
      invalidRunAt: messages.invalidRunAt(),
      taskNameRequired: messages.taskNameRequired(),
      promptRequired: messages.promptRequired(),
      templateRequired: messages.templateRequired(),
      templateLoadingInProgress: messages.templateLoadingInProgress(),
      cronExpressionRequired: messages.cronExpressionRequired(),
      actionCreate: messages.actionCreate(),
      actionSave: messages.actionSave(),
      actionNewTask: messages.actionNewTask(),
      actionTestRun: messages.actionTestRun(),
      actionRun: messages.actionRun(),
      actionEdit: messages.actionEdit(),
      actionDelete: messages.actionDelete(),
      actionRefresh: messages.actionRefresh(),
      actionRefreshAgents: messages.actionRefreshAgents(),
      actionRefreshTemplates: messages.actionRefreshTemplates(),
      actionRefreshAll: messages.actionRefreshAll(),
      actionCopyPrompt: messages.actionCopyPrompt(),
      actionDuplicate: messages.actionDuplicate(),
      actionMoveToCurrentWorkspace: messages.actionMoveToCurrentWorkspace(),
      actionEnable: messages.actionEnable(),
      actionDisable: messages.actionDisable(),
      noTasksFound: messages.noTasksFound(),
      emptyStateDescription: messages.emptyStateDescription(),
      labelAdvanced: messages.labelAdvanced(),
      labelFrequency: messages.labelFrequency(),
      labelFrequencyMinute: messages.labelFrequencyMinute(),
      labelFrequencyHourly: messages.labelFrequencyHourly(),
      labelFrequencyDaily: messages.labelFrequencyDaily(),
      labelFrequencyWeekly: messages.labelFrequencyWeekly(),
      labelFrequencyMonthly: messages.labelFrequencyMonthly(),
      labelSelectDays: messages.labelSelectDays(),
      labelSelectTime: messages.labelSelectTime(),
      labelInterval: messages.labelInterval(),
      daySun: messages.daySun(),
      dayMon: messages.dayMon(),
      dayTue: messages.dayTue(),
      dayWed: messages.dayWed(),
      dayThu: messages.dayThu(),
      dayFri: messages.dayFri(),
      daySat: messages.daySat(),
      labelFriendlyBuilder: messages.labelFriendlyBuilder(),
      labelFriendlyGenerate: messages.labelFriendlyGenerate(),
      labelFriendlyPreview: messages.labelFriendlyPreview(),
      labelFriendlyFallback: messages.labelFriendlyFallback(),
      labelFriendlySelect: messages.labelFriendlySelect(),
      labelEveryNMinutes: messages.labelEveryNMinutes(),
      labelHourlyAtMinute: messages.labelHourlyAtMinute(),
      labelDailyAtTime: messages.labelDailyAtTime(),
      labelWeeklyAtTime: messages.labelWeeklyAtTime(),
      labelMonthlyAtTime: messages.labelMonthlyAtTime(),
      labelMinute: messages.labelMinute(),
      labelHour: messages.labelHour(),
      labelDayOfMonth: messages.labelDayOfMonth(),
      labelDayOfWeek: messages.labelDayOfWeek(),
      labelOpenInGuru: messages.labelOpenInGuru(),
      labelUnsupportedInterval: messages.labelUnsupportedInterval(),

      cronPreviewEveryNMinutes: messages.cronPreviewEveryNMinutes(),
      cronPreviewEveryHour: messages.cronPreviewEveryHour(),
      cronPreviewEveryNHours: messages.cronPreviewEveryNHours(),
      cronPreviewMultipleExpressions: messages.cronPreviewMultipleExpressions(),
      cronPreviewHourlyAtMinute: messages.cronPreviewHourlyAtMinute(),
      cronPreviewDailyAt: messages.cronPreviewDailyAt(),
      cronPreviewWeekdaysAt: messages.cronPreviewWeekdaysAt(),
      cronPreviewWeeklyOnAt: messages.cronPreviewWeeklyOnAt(),
      cronPreviewMonthlyOnAt: messages.cronPreviewMonthlyOnAt(),
      placeholderSelectAgent: messages.webviewSelectAgentPlaceholder(),
      placeholderNoAgents: messages.webviewNoAgentsAvailable(),
      placeholderSelectModel: messages.webviewSelectModelPlaceholder(),
      placeholderSelectModelVariant:
        messages.webviewSelectModelVariantPlaceholder(),
      placeholderNoModels: messages.webviewNoModelsAvailable(),
      placeholderSelectTemplate: messages.webviewSelectTemplatePlaceholder(),
      labelModelUnavailableNote: messages.labelModelUnavailableNote(),
      labelModelUnavailableSuffix: messages.labelModelUnavailableSuffix(),

      // Webview JS error text
      webviewScriptErrorPrefix: messages.webviewScriptErrorPrefix(),
      webviewUnhandledErrorPrefix: messages.webviewUnhandledErrorPrefix(),
      webviewLinePrefix: messages.webviewLinePrefix(),
      webviewLineSuffix: messages.webviewLineSuffix(),
      webviewUnknown: messages.webviewUnknown(),
      redactedPlaceholder: messages.redactedPlaceholder(),
      webviewApiUnavailable: messages.webviewApiUnavailable(),
      webviewClientErrorPrefix: messages.webviewClientErrorPrefix(),
      webviewSuccessPrefix: messages.webviewSuccessPrefix(),

      // Webview notes
      webviewAutoModeNote: messages.webviewAutoModeNote(),
      webviewSkillNote: messages.webviewSkillNote(),
      webviewModelFallbackNote: messages.webviewModelFallbackNote(),
      webviewModelHarnessNote: messages.webviewModelHarnessNote(),
      webviewChatSessionNote: defaultChatSessionNote,
      webviewJitterNote: messages.webviewJitterNote(),
      webviewMaxExecutionsPerDayNote: messages.webviewMaxExecutionsPerDayNote(),
      webviewAllowedTimeWindowNote: messages.webviewAllowedTimeWindowNote(),

      pageSubtitle: messages.pageSubtitle(),
      listSubtitle: messages.listSubtitle(),
      sectionBasics: messages.sectionBasics(),
      sectionTarget: messages.sectionTarget(),
      sectionGuardrails: messages.sectionGuardrails(),
      sectionScopeLocation: messages.sectionScopeLocation(),
      summaryTotalTasks: messages.summaryTotalTasks(),
      summaryEnabledTasks: messages.summaryEnabledTasks(),
      summaryPausedTasks: messages.summaryPausedTasks(),

      labelThisWorkspaceShort: messages.labelThisWorkspaceShort(),
      labelOtherWorkspaceShort: messages.labelOtherWorkspaceShort(),
    };

    const allPresets = presets;

    const serializeForWebview = this.serializeForWebview;
    const escapeHtmlAttr = this.escapeHtmlAttr;
    const escapeHtml = this.escapeHtml;
    const friendlyIntervalOptions = this.buildFriendlyIntervalOptions(
      strings,
      escapeHtml,
    );
    const minuteOptions = this.buildNumberOptions(60, 0, (minute) =>
      String(minute).padStart(2, "0"),
    );
    const hourOptions = this.buildNumberOptions(24, 9, (hour) =>
      String(hour).padStart(2, "0"),
    );
    const dayOfMonthOptions = this.buildDayOfMonthOptions();

    const initialData = {
      tasks: this.buildTaskViewModels(initialTasks),
      agents: initialAgents,
      models: initialModels,
      chatFallbackModels: this.chatFallbackModels,
      modelPickerDefault: initialModelPickerPayload.modelPickerDefault,
      modelConfigurationExecutionEnabled:
        initialModelPickerPayload.modelConfigurationExecutionEnabled,
      modelConfigurationSetupAvailable:
        initialModelPickerPayload.modelConfigurationSetupAvailable,
      modelConfigurationSetupNote:
        initialModelPickerPayload.modelConfigurationSetupNote,
      experimentalModelQualityEnabled:
        initialModelPickerPayload.experimentalModelQualityEnabled,
      experimentalModelQualityNote:
        initialModelPickerPayload.experimentalModelQualityNote,
      promptTemplates: initialTemplates,
      skills: this.cachedSkills,
      skillShowAll: getSkillTemplateMode() === "all",
      skillsEnabled: getSkillTemplateMode() !== "off",
      workspacePaths: this.getCurrentWorkspacePaths(),
      caseInsensitivePaths: process.platform === "win32",
      friendlyIntervalMinutes: FRIENDLY_INTERVAL_MINUTES,
      defaultScope,
      defaultAutoMode,
      defaultChatSession,
      defaultChatSessionNote,
      defaultJitterSeconds,
      ...this.getDisplaySettings(),
      maxAttachments: MAX_TASK_ATTACHMENTS,
      locale: isJa ? "ja-JP" : "en-US",
      strings,
    };

    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "media", "schedulerWebview.js"),
    );

    const rawHtml = `<!DOCTYPE html>
<html lang="${isJa ? "ja" : "en"}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource}; font-src ${webview.cspSource};">
  <title>${escapeHtmlAttr(strings.title)}</title>
  <style>
    * {
      box-sizing: border-box;
    }
    
    body {
      font-family: var(--vscode-font-family);
      margin: 0;
      padding: 24px;
      color: var(--vscode-foreground);
      background:
        radial-gradient(circle at top right, color-mix(in srgb, var(--vscode-textLink-foreground) 12%, transparent) 0%, transparent 32%),
        linear-gradient(180deg, color-mix(in srgb, var(--vscode-editorWidget-background) 72%, transparent), transparent 180px),
        var(--vscode-editor-background);
      line-height: 1.5;
    }

    .page-shell {
      max-width: 1160px;
      margin: 0 auto;
    }

    .page-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 16px;
      margin-bottom: 18px;
    }

    .page-title-block h1 {
      margin: 0;
      font-size: 24px;
      font-weight: 700;
      line-height: 1.2;
    }

    .page-title-block p {
      margin: 6px 0 0;
      color: var(--vscode-descriptionForeground);
      font-size: 13px;
      max-width: 72ch;
    }
    
    .tabs {
      display: inline-flex;
      gap: 4px;
      margin-bottom: 18px;
      padding: 4px;
      border: 1px solid var(--vscode-panel-border);
      border-radius: 999px;
      background: color-mix(in srgb, var(--vscode-editorWidget-background) 82%, transparent);
    }
    
    .tab-button {
      padding: 10px 18px;
      border: none;
      background: transparent;
      color: var(--vscode-foreground);
      cursor: pointer;
      border-bottom: 2px solid transparent;
      font-size: 14px;
      border-radius: 999px;
      transition: background-color 0.15s ease, color 0.15s ease;
    }
    
    .tab-button:hover {
      background-color: var(--vscode-list-hoverBackground);
    }
    
    .tab-button.active {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border-bottom-color: transparent;
    }
    
    .tab-content {
      display: none;
    }
    
    .tab-content.active {
      display: block;
    }

    .surface {
      border: 1px solid var(--vscode-panel-border);
      border-radius: 14px;
      background: color-mix(in srgb, var(--vscode-editorWidget-background) 90%, transparent);
      box-shadow: 0 10px 24px rgba(0, 0, 0, 0.08);
    }

    .feedback-banner {
      padding: 10px 14px;
      border-radius: 10px;
      font-size: 13px;
      margin-bottom: 14px;
      border: 1px solid transparent;
    }

    .feedback-banner-error {
      background: var(--vscode-inputValidation-errorBackground);
      color: var(--vscode-inputValidation-errorForeground);
      border-color: var(--vscode-inputValidation-errorBorder);
    }

    .feedback-banner-success {
      background: color-mix(in srgb, var(--vscode-testing-iconPassed) 18%, transparent);
      color: var(--vscode-foreground);
      border-color: color-mix(in srgb, var(--vscode-testing-iconPassed) 45%, transparent);
      opacity: 1;
      transition: opacity 0.5s ease-out;
    }

    .prompt-file-notice {
      margin-top: 8px;
      padding: 8px 10px;
      border-left: 3px solid var(--vscode-textLink-foreground);
      background: color-mix(in srgb, var(--vscode-textLink-foreground) 10%, transparent);
      color: var(--vscode-foreground);
      font-size: 12px;
      line-height: 1.45;
    }

    .prompt-file-notice.warning {
      border-left-color: var(--vscode-editorWarning-foreground);
      background: color-mix(in srgb, var(--vscode-editorWarning-foreground) 10%, transparent);
    }

    .prompt-file-notice-meta {
      margin-top: 4px;
      color: var(--vscode-descriptionForeground);
    }

    .prompt-file-notice-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 8px;
    }

    .prompt-file-notice-actions .btn-secondary {
      min-height: 28px;
      padding: 3px 9px;
    }

    .form-layout {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .form-section {
      padding: 18px;
    }

    .advanced-settings > summary {
      cursor: pointer;
    }

    .advanced-settings[open] > summary {
      margin-bottom: 14px;
    }

    .form-section-header {
      margin-bottom: 14px;
    }

    .form-section-header h2 {
      margin: 0;
      font-size: 13px;
      font-weight: 700;
      letter-spacing: 0.02em;
      text-transform: uppercase;
      color: var(--vscode-foreground);
    }

    .form-grid {
      display: grid;
      grid-template-columns: repeat(12, minmax(0, 1fr));
      gap: 16px;
    }

    .col-12 {
      grid-column: span 12;
    }

    .col-8 {
      grid-column: span 8;
    }

    .col-6 {
      grid-column: span 6;
    }

    .col-4 {
      grid-column: span 4;
    }
    
    .form-group {
      margin-bottom: 0;
    }
    
    .form-group label {
      display: block;
      margin-bottom: 6px;
      font-weight: 500;
    }

    .schedule-mode {
      display: flex;
      flex-wrap: wrap;
      gap: 16px;
      margin-bottom: 10px;
    }

    .schedule-mode label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    #once-fields[hidden], #cron-fields[hidden] {
      display: none;
    }

    #once-fields select {
      margin-bottom: 10px;
    }
    
    input[type="text"],
    input[type="number"],
    input[type="datetime-local"],
    textarea,
    select {
      width: 100%;
      padding: 8px 10px;
      border: 1px solid var(--vscode-input-border);
      background-color: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border-radius: 4px;
      font-family: inherit;
      font-size: 13px;
      min-height: 36px;
    }
    
    textarea {
      min-height: 120px;
      resize: vertical;
    }

    textarea[readonly] {
      cursor: default;
      opacity: 0.85;
      border-style: dashed;
    }
    
    input:focus,
    textarea:focus,
    select:focus {
      outline: none;
      border-color: var(--vscode-focusBorder);
    }
    
    .checkbox-group {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 36px;
    }
    
    .checkbox-group input[type="checkbox"] {
      width: auto;
    }
    
    .button-group {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
    }

    .form-actions {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 16px 18px;
    }

    .form-actions .button-group {
      margin-top: 0;
    }
    
    button {
      padding: 8px 16px;
      border: none;
      border-radius: 8px;
      cursor: pointer;
      font-size: 13px;
      font-family: inherit;
      min-height: 36px;
    }
    
    .btn-primary {
      background-color: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
    }
    
    .btn-primary:hover {
      background-color: var(--vscode-button-hoverBackground);
    }
    
    .btn-secondary {
      background-color: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    
    .btn-secondary:hover {
      background-color: var(--vscode-button-secondaryHoverBackground);
    }
    
    .btn-danger {
      background-color: var(--vscode-inputValidation-errorBackground);
      color: var(--vscode-inputValidation-errorForeground);
    }

    .btn-danger:hover {
      background-color: color-mix(in srgb, var(--vscode-inputValidation-errorBackground) 82%, black);
    }
    
    .btn-icon {
      padding: 0 12px;
    }
    
    .task-list {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .list-toolbar {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
    }

    .summary-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 16px;
    }

    .summary-card {
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .summary-label {
      font-size: 12px;
      color: var(--vscode-descriptionForeground);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    .summary-value {
      font-size: 24px;
      font-weight: 700;
      color: var(--vscode-foreground);
    }
    
    .task-card {
      padding: 18px;
      border: 1px solid var(--vscode-panel-border);
      border-radius: 12px;
      background-color: var(--vscode-editor-background);
    }

    .task-card.other-workspace {
      border-left-width: 5px;
      border-left-color: var(--vscode-inputValidation-warningBorder);
    }
    
    .task-card.disabled {
      background-color: color-mix(in srgb, var(--vscode-editorWidget-background) 88%, transparent);
    }

    .task-section {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .task-section-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 2px;
    }

    .task-section-title {
      font-size: 14px;
      font-weight: 700;
      margin: 0;
    }

    .task-section-count {
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
    }
    
    .task-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      margin-bottom: 12px;
    }

    .task-header-main {
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-width: 0;
      flex: 1;
    }
    
    .task-name {
      font-weight: 700;
      font-size: 16px;
    }

    .task-title-button {
      padding: 0;
      border: none;
      background: transparent;
      color: var(--vscode-foreground);
      text-align: left;
      min-height: auto;
    }

    .task-title-button:hover {
      color: var(--vscode-textLink-foreground);
    }
    
    .task-status-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    
    .task-status {
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    
    .task-status.enabled {
      background-color: var(--vscode-testing-iconPassed);
      color: var(--vscode-button-foreground);
    }
    
    .task-status.disabled {
      background-color: var(--vscode-disabledForeground);
      color: var(--vscode-button-foreground);
    }

    .scope-badge {
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 11px;
      background: color-mix(in srgb, var(--vscode-textLink-foreground) 16%, transparent);
      color: var(--vscode-foreground);
      border: 1px solid color-mix(in srgb, var(--vscode-textLink-foreground) 36%, transparent);
    }

    .task-next-run {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 2px;
      min-width: 180px;
      text-align: right;
    }

    .task-next-run-label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--vscode-descriptionForeground);
    }

    .task-next-run strong {
      font-size: 13px;
      color: var(--vscode-foreground);
    }
    
    .task-info {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 8px;
      margin-bottom: 12px;
    }
    
    .task-info span {
      margin-right: 0;
      padding: 7px 10px;
      border-radius: 8px;
      background: color-mix(in srgb, var(--vscode-editorWidget-background) 82%, transparent);
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
    }
    
    .task-prompt {
      padding: 12px;
      background-color: var(--vscode-textBlockQuote-background);
      border-radius: 10px;
      font-size: 12px;
      white-space: pre-wrap;
      max-height: 84px;
      overflow: hidden;
      margin-bottom: 14px;
      border-left: 3px solid color-mix(in srgb, var(--vscode-textLink-foreground) 55%, transparent);
    }
    
    .task-actions {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }

    .action-chip {
      padding: 0 12px;
      font-size: 12px;
      font-weight: 600;
    }

    .task-group-collapsible {
      border: 1px solid var(--vscode-panel-border);
      border-radius: 12px;
      background-color: color-mix(in srgb, var(--vscode-editorWidget-background) 90%, transparent);
      padding: 0 14px 14px;
    }

    .task-group-collapsible summary {
      cursor: pointer;
      padding: 14px 0;
      font-weight: 700;
      color: var(--vscode-foreground);
    }

    .task-group-inner {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    
    .empty-state {
      text-align: center;
      padding: 28px;
      color: var(--vscode-descriptionForeground);
    }

    .empty-state-title {
      font-size: 16px;
      font-weight: 700;
      color: var(--vscode-foreground);
      margin-bottom: 8px;
    }

    .empty-state-description {
      margin: 0 0 16px;
    }
    
    .radio-group {
      display: flex;
      gap: 16px;
      flex-wrap: wrap;
    }
    
    .radio-group label {
      display: flex;
      align-items: center;
      gap: 6px;
      font-weight: normal;
    }
    
    .preset-select {
      margin-bottom: 8px;
    }
    
    .section-title {
      font-size: 13px;
      font-weight: 600;
      margin-bottom: 12px;
      color: var(--vscode-foreground);
    }
    
    .inline-group {
      display: flex;
      gap: 16px;
      flex-wrap: wrap;
    }
    
    .inline-group .form-group {
      flex: 1;
    }

    .template-row {
      display: flex;
      gap: 8px;
      align-items: center;
    }

    .attachment-actions {
      display: flex;
      gap: 8px;
      align-items: center;
      margin-bottom: 8px;
    }

    .attachment-list {
      list-style: none;
      margin: 0 0 8px 0;
      padding: 0;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .attachment-item {
      display: flex;
      align-items: center;
      gap: 2px;
      border: 1px solid var(--vscode-panel-border);
      border-radius: 10px;
      background-color: var(--vscode-editorWidget-background);
      overflow: hidden;
    }

    .attachment-item.is-missing {
      border-color: var(--vscode-inputValidation-warningBorder);
    }

    .attachment-open,
    .attachment-remove {
      background: none;
      border: none;
      color: var(--vscode-foreground);
      cursor: pointer;
      font: inherit;
      padding: 4px 8px;
    }

    .attachment-open {
      display: flex;
      align-items: baseline;
      gap: 6px;
      text-align: left;
    }

    .attachment-open:hover,
    .attachment-remove:hover {
      background-color: var(--vscode-list-hoverBackground);
    }

    .attachment-open:focus-visible,
    .attachment-remove:focus-visible {
      outline: 1px solid var(--vscode-focusBorder);
      outline-offset: -1px;
    }

    .attachment-name {
      font-weight: 600;
    }

    .attachment-path,
    .attachment-warning {
      opacity: 0.75;
      font-size: 0.85em;
    }

    .attachment-warning {
      color: var(--vscode-inputValidation-warningForeground, var(--vscode-foreground));
    }

    .template-row select {
      flex: 1;
      min-width: 0;
    }

    .friendly-cron {
      margin-top: 10px;
      padding: 14px;
      border: 1px dashed var(--vscode-panel-border);
      border-radius: 10px;
      background-color: var(--vscode-editorWidget-background);
    }

    .friendly-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
    }

    .friendly-grid .form-group {
      flex: 1 1 160px;
      margin-bottom: 8px;
    }

    .friendly-field {
      display: none;
    }

    .friendly-field.visible {
      display: block;
    }

    .friendly-actions {
      display: flex;
      gap: 8px;
      align-items: center;
      margin-top: 6px;
    }

    .cron-preview {
      margin-top: 8px;
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      color: var(--vscode-descriptionForeground);
      flex-wrap: wrap;
    }

    .cron-preview strong {
      color: var(--vscode-foreground);
    }

    .note {
      font-size: 12px;
      color: var(--vscode-descriptionForeground);
      margin-top: 4px;
      margin-bottom: 0;
    }

    .time-window-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }

    .time-window-grid.disabled {
      opacity: 0.6;
    }

    @media (max-width: 860px) {
      body {
        padding: 16px;
      }

      .page-header,
      .form-actions {
        flex-direction: column;
        align-items: stretch;
      }

      .summary-grid,
      .time-window-grid {
        grid-template-columns: 1fr;
      }

      .col-8,
      .col-6,
      .col-4 {
        grid-column: span 12;
      }

      .task-header {
        flex-direction: column;
      }

      .task-next-run {
        min-width: 0;
        align-items: flex-start;
        text-align: left;
      }
    }
  </style>
</head>
<body>
  <div class="page-shell">
    <div class="tabs" role="tablist">
      <button type="button" id="create-tab-button" class="tab-button active" data-tab="create" role="tab" aria-selected="true" aria-controls="create-tab" tabindex="0">${escapeHtml(strings.tabCreate)}</button>
      <button type="button" id="list-tab-button" class="tab-button" data-tab="list" role="tab" aria-selected="false" aria-controls="list-tab" tabindex="-1">${escapeHtml(strings.tabList)}</button>
    </div>
    
    <div id="create-tab" class="tab-content active" role="tabpanel" aria-labelledby="create-tab-button" tabindex="-1">
      <div class="page-header">
        <div class="page-title-block">
          <h1>${escapeHtml(strings.tabCreate)}</h1>
          <p>${escapeHtml(strings.pageSubtitle)}</p>
        </div>
      </div>
      <form id="task-form" class="form-layout">
        <div id="form-error" class="feedback-banner feedback-banner-error" role="alert" aria-atomic="true" style="display:none;"></div>
        <input type="hidden" id="edit-task-id" value="">

        <section class="surface form-section">
          <div class="form-section-header">
            <h2>${escapeHtml(strings.sectionBasics)}</h2>
          </div>
          <div class="form-grid">
            <div class="form-group col-12">
              <label for="task-name">${escapeHtml(strings.labelTaskName)}</label>
              <input type="text" id="task-name" placeholder="${escapeHtmlAttr(strings.placeholderTaskName)}" required>
            </div>
          </div>
        </section>

        <section class="surface form-section">
          <div class="form-section-header">
            <h2>${escapeHtml(strings.labelSchedule)}</h2>
          </div>
          <div class="form-grid">
            <div class="form-group col-12">
              <div class="schedule-mode" role="group" aria-label="${escapeHtmlAttr(strings.labelSchedule)}">
                <label><input type="radio" name="schedule-mode" value="cron" checked> ${escapeHtml(strings.labelCronExpression)}</label>
                <label><input type="radio" name="schedule-mode" value="once"> ${escapeHtml(strings.labelRunOnceAt)}</label>
              </div>
              <div id="once-fields" hidden>
                <label for="run-at">${escapeHtml(strings.labelRunOnceAt)}</label>
                <input id="run-at" type="datetime-local" step="60">
                <label for="after-run">${escapeHtml(strings.labelAfterRun)}</label>
                <select id="after-run">
                  <option value="disable">${escapeHtml(strings.labelAfterRunDisable)}</option>
                  <option value="delete">${escapeHtml(strings.labelAfterRunDelete)}</option>
                </select>
              </div>
              <div id="cron-fields">
              <label for="cron-preset">${escapeHtml(strings.labelPreset)}</label>
              <div class="preset-select">
                <select id="cron-preset">
                  <option value="">${escapeHtml(strings.labelCustom)}</option>
                  ${allPresets.map((p) => `<option value="${escapeHtmlAttr(p.expression)}">${escapeHtml(p.name)}</option>`).join("")}
                </select>
              </div>
              <label for="cron-expression">${escapeHtml(strings.labelCronExpression)}</label>
              <textarea id="cron-expression" placeholder="${escapeHtmlAttr(strings.placeholderCron)}" required rows="2"></textarea>
              <div class="cron-preview">
                <strong>${escapeHtml(strings.labelFriendlyPreview)}:</strong>
                <span id="cron-preview-text">${escapeHtml(strings.labelFriendlyFallback)}</span>
                <button type="button" class="btn-secondary btn-icon" id="open-guru-btn">${escapeHtml(strings.labelOpenInGuru)}</button>
              </div>
              <div class="friendly-cron">
                <div class="section-title">${escapeHtml(strings.labelFriendlyBuilder)}</div>
                <div class="friendly-grid">
                  <div class="form-group">
                    <label for="friendly-frequency">${escapeHtml(strings.labelFrequency)}</label>
                    <select id="friendly-frequency">
                      <option value="">${escapeHtml(strings.labelFriendlySelect)}</option>
                      <option value="every-n">${escapeHtml(strings.labelEveryNMinutes)}</option>
                      <option value="hourly">${escapeHtml(strings.labelHourlyAtMinute)}</option>
                      <option value="daily">${escapeHtml(strings.labelDailyAtTime)}</option>
                      <option value="weekly">${escapeHtml(strings.labelWeeklyAtTime)}</option>
                      <option value="monthly">${escapeHtml(strings.labelMonthlyAtTime)}</option>
                    </select>
                  </div>
                  <div class="form-group friendly-field" data-field="interval">
                    <label for="friendly-interval">${escapeHtml(strings.labelInterval)}</label>
                    <select id="friendly-interval">
                      ${friendlyIntervalOptions}
                    </select>
                  </div>
                  <div class="form-group friendly-field" data-field="minute">
                    <label for="friendly-minute">${escapeHtml(strings.labelMinute)}</label>
                    <select id="friendly-minute">
                      ${minuteOptions}
                    </select>
                  </div>
                  <div class="form-group friendly-field" data-field="hour">
                    <label for="friendly-hour">${escapeHtml(strings.labelHour)}</label>
                    <select id="friendly-hour">
                      ${hourOptions}
                    </select>
                  </div>
                  <div class="form-group friendly-field" data-field="dow">
                    <label for="friendly-dow">${escapeHtml(strings.labelDayOfWeek)}</label>
                    <select id="friendly-dow">
                      <option value="0">${escapeHtml(strings.daySun)}</option>
                      <option value="1">${escapeHtml(strings.dayMon)}</option>
                      <option value="2">${escapeHtml(strings.dayTue)}</option>
                      <option value="3">${escapeHtml(strings.dayWed)}</option>
                      <option value="4">${escapeHtml(strings.dayThu)}</option>
                      <option value="5">${escapeHtml(strings.dayFri)}</option>
                      <option value="6">${escapeHtml(strings.daySat)}</option>
                    </select>
                  </div>
                  <div class="form-group friendly-field" data-field="dom">
                    <label for="friendly-dom">${escapeHtml(strings.labelDayOfMonth)}</label>
                    <select id="friendly-dom">
                      ${dayOfMonthOptions}
                    </select>
                  </div>
                </div>
                <div class="friendly-actions">
                  <button type="button" class="btn-secondary" id="friendly-generate">${escapeHtml(strings.labelFriendlyGenerate)}</button>
                </div>
              </div>
              <div class="checkbox-group">
                <input type="checkbox" id="run-first">
                <label for="run-first">${escapeHtml(strings.labelRunFirstInOneMinute)}</label>
              </div>
              </div>
            </div>
          </div>
        </section>

        <section class="surface form-section">
          <div class="form-section-header">
            <h2>${escapeHtml(strings.sectionScopeLocation)}</h2>
          </div>
          <div class="form-grid">
            <div class="form-group col-6">
              <label>${escapeHtml(strings.labelTaskScope)}</label>
              <div class="radio-group">
                <label>
                  <input type="radio" name="scope" value="workspace" ${defaultScope === "workspace" ? "checked" : ""}>
                  ${escapeHtml(strings.labelScopeWorkspace)}
                </label>
                <label>
                  <input type="radio" name="scope" value="global" ${defaultScope === "global" ? "checked" : ""}>
                  ${escapeHtml(strings.labelScopeGlobal)}
                </label>
              </div>
            </div>
            <div class="form-group col-6">
              <label for="agent-host-workspace-mode">${escapeHtml(strings.labelAgentHostWorkspaceMode)}</label>
              <select id="agent-host-workspace-mode" aria-describedby="agent-host-workspace-mode-note agent-host-workspace-mode-status">
                <option value="default">${escapeHtml(strings.agentHostWorkspaceModeDefault)}</option>
                <option value="folder">${escapeHtml(strings.agentHostWorkspaceModeFolder)}</option>
                <option value="worktree">${escapeHtml(strings.agentHostWorkspaceModeWorktree)}</option>
              </select>
              <p class="note" id="agent-host-workspace-mode-note">${escapeHtml(strings.agentHostWorkspaceModeNote)}</p>
              <p class="note" id="agent-host-workspace-mode-status" role="status"></p>
            </div>
            <p class="note col-12" id="copilot-cli-configured" role="status" hidden>${escapeHtml(strings.webviewCopilotCliConfigured)}</p>
          </div>
        </section>

        <section class="surface form-section">
          <div class="form-section-header">
            <h2>${escapeHtml(strings.labelPrompt)}</h2>
          </div>
          <div class="form-grid">
            <div class="form-group col-12">
              <label>${escapeHtml(strings.labelPromptType)}</label>
              <div class="radio-group">
                <label>
                  <input type="radio" name="prompt-source" value="inline" checked>
                  ${escapeHtml(strings.labelPromptInline)}
                </label>
                <label>
                  <input type="radio" name="prompt-source" value="local">
                  ${escapeHtml(strings.labelPromptLocal)}
                </label>
                <label>
                  <input type="radio" name="prompt-source" value="global">
                  ${escapeHtml(strings.labelPromptGlobal)}
                </label>
              </div>
            </div>
            <div class="form-group col-12" id="template-select-group" style="display: none;">
              <label for="template-select">${escapeHtml(strings.labelPromptFile)}</label>
              <div class="template-row">
                <select id="template-select">
                  <option value="">${escapeHtml(strings.placeholderSelectTemplate)}</option>
                </select>
                <button type="button" class="btn-secondary" id="template-refresh-btn" title="${escapeHtmlAttr(strings.actionRefreshTemplates)}">${escapeHtml(strings.actionRefresh)}</button>
              </div>
            </div>
            <div class="form-group col-12" id="skill-select-group" style="display: none;">
              <label for="skill-select">${escapeHtml(strings.labelSkill)}</label>
              <div class="template-row">
                <select id="skill-select" aria-describedby="skill-detail">
                  <option value="">${escapeHtml(strings.placeholderSelectSkill)}</option>
                </select>
              </div>
              <div class="checkbox-group">
                <input type="checkbox" id="skill-show-all">
                <label for="skill-show-all">${escapeHtml(strings.labelSkillShowAll)}</label>
              </div>
              <p class="note" id="skill-detail" role="status" aria-live="polite" aria-atomic="true" style="display:none;"></p>
              <p class="note">${escapeHtml(strings.webviewSkillNote)}</p>
            </div>
            <div class="form-group col-12" id="prompt-group">
              <div id="prompt-inline-fields">
                <label for="prompt-text">${escapeHtml(strings.labelPrompt)}</label>
                <textarea id="prompt-text" placeholder="${escapeHtmlAttr(strings.placeholderPrompt)}" required></textarea>
              </div>
              <div id="prompt-file-notice" class="prompt-file-notice" style="display:none;">
                <div id="prompt-file-notice-live" role="status" aria-live="polite" aria-atomic="true">
                  <div id="prompt-file-notice-message"></div>
                  <div id="prompt-file-notice-meta" class="prompt-file-notice-meta"></div>
                </div>
                <div class="prompt-file-notice-actions">
                  <button type="button" class="btn-secondary" id="load-latest-prompt-btn" style="display:none;">${escapeHtml(strings.actionLoadLatestPrompt)}</button>
                  <button type="button" class="btn-secondary" id="open-prompt-file-btn" style="display:none;">${escapeHtml(strings.actionOpenPromptFile)}</button>
                </div>
              </div>
            </div>
            <div class="form-group col-12" id="attachments-group">
              <label id="attachments-label">${escapeHtml(strings.labelAttachments)}</label>
              <div class="attachment-actions">
                <button type="button" class="btn-secondary" id="add-attachment-btn">${escapeHtml(strings.actionAddAttachment)}</button>
                <button type="button" class="btn-secondary" id="browse-attachment-btn">${escapeHtml(strings.actionBrowseAttachment)}</button>
              </div>
              <ul id="attachment-list" class="attachment-list" aria-labelledby="attachments-label"></ul>
              <p id="attachment-empty" class="note">${escapeHtml(strings.labelNoAttachments)}</p>
              <p id="attachment-status" class="note" role="status" aria-live="polite" aria-atomic="true"></p>
              <p class="note">${escapeHtml(strings.labelAttachmentsNote)}</p>
            </div>
          </div>
        </section>

        <section class="surface form-section">
          <div class="form-section-header">
            <h2>${escapeHtml(strings.sectionTarget)}</h2>
          </div>
          <div class="form-grid">
            <div class="form-group col-12">
              <label for="agent-select">${escapeHtml(strings.labelAgent)}</label>
              <div class="template-row">
                <select id="agent-select">
                  ${initialAgents.length > 0 ? `<option value="">${escapeHtml(strings.placeholderSelectAgent)}</option>` + initialAgents.map((a) => `<option value="${escapeHtmlAttr(a.id || "")}">${escapeHtml(a.name || "")}</option>`).join("") : `<option value="">${escapeHtml(strings.placeholderNoAgents)}</option>`}
                </select>
                <button type="button" class="btn-secondary" id="agent-refresh-btn" title="${escapeHtmlAttr(strings.actionRefreshAgents)}">${escapeHtml(strings.actionRefresh)}</button>
              </div>
              <p class="note">${escapeHtml(strings.labelAgentNote)}</p>
            </div>

            <div class="form-group col-6">
              <label for="model-select">${escapeHtml(strings.labelSharedModel)}</label>
              <select id="model-select">
                <option value="">${escapeHtml(initialModelPickerPayload.modelPickerDefault.length > 0 ? strings.placeholderSelectModel : strings.placeholderNoModels)}</option>
              </select>
              <p class="note" id="model-experimental-note" style="display:none;"></p>
              <p class="note" id="model-selection-status" style="display:none;"></p>
              <p class="note">${escapeHtml(strings.webviewModelHarnessNote)}</p>
            </div>

            <div class="form-group col-6">
              <label for="agent-host-model">${escapeHtml(strings.labelAgentHostModel)}</label>
              <div class="template-row">
                <select id="agent-host-model" aria-describedby="agent-host-model-note agent-host-model-status">
                  <option value="">${escapeHtml(strings.agentHostModelUnpinned)}</option>
                </select>
                <button type="button" class="btn-secondary" id="agent-host-model-refresh" aria-label="${escapeHtmlAttr(`${strings.actionRefresh}: ${strings.labelAgentHostModel}`)}">${escapeHtml(strings.actionRefresh)}</button>
              </div>
              <p class="note" id="agent-host-model-note">${escapeHtml(strings.agentHostModelNote)}</p>
              <p class="note" id="agent-host-model-status" role="status"></p>
            </div>

            <div class="form-group col-6" id="model-variant-group" style="display:none;">
              <label for="model-variant-select">${escapeHtml(strings.labelModelVariant)}</label>
              <select id="model-variant-select">
                <option value="">${escapeHtml(strings.placeholderSelectModelVariant)}</option>
              </select>
              <p class="note">${escapeHtml(strings.labelModelVariantNote)}</p>
            </div>

            <div class="form-group col-12" id="model-configuration-group" style="display:none;">
              <div class="form-grid" id="model-configuration-controls"></div>
              <p class="note" id="model-configuration-note"></p>
              <div id="model-configuration-setup" style="display:none;">
                <p class="note" id="model-configuration-setup-note"></p>
                <code id="model-configuration-setup-code" style="display:none;white-space:pre-wrap;overflow-wrap:anywhere;">${escapeHtml('"enable-proposed-api": ["yamapan.copilot-scheduler"]')}</code>
                <button type="button" class="btn-primary" id="model-configuration-apply-button" style="display:none;">${escapeHtml(strings.actionApplyModelRuntimeArguments)}</button>
                <button type="button" class="btn-secondary" id="model-configuration-setup-button" style="display:none;">${escapeHtml(strings.actionOpenModelRuntimeArguments)}</button>
                <button type="button" class="btn-secondary" id="model-configuration-help-button" style="display:none;">${escapeHtml(strings.actionLearnMoreRuntimeArguments)}</button>
              </div>
              <button type="button" class="btn-secondary" id="model-configuration-reset" style="display:none;">${escapeHtml(strings.actionInheritModelConfiguration)}</button>
            </div>
            <div class="form-group col-12">
              <div class="checkbox-group">
                <input type="checkbox" id="model-fallback" aria-describedby="model-fallback-note" checked>
                <label for="model-fallback">${escapeHtml(strings.labelModelFallback)}</label>
              </div>
              <p class="note" id="model-fallback-note">${escapeHtml(strings.webviewModelFallbackNote)}</p>
              <div class="form-grid">
                <div class="form-group col-12">
                  <label for="model-fallback-strategy">${escapeHtml(strings.labelModelFallbackStrategy)}</label>
                  <select id="model-fallback-strategy" aria-describedby="model-fallback-note">
                    <option value="diverse">${escapeHtml(strings.modelFallbackDiverse)}</option>
                    <option value="similar">${escapeHtml(strings.modelFallbackSimilar)}</option>
                  </select>
                </div>
                <div class="form-group col-6">
                  <label for="chat-fallback-model">${escapeHtml(strings.labelChatFallbackModel)}</label>
                  <select id="chat-fallback-model" aria-describedby="model-fallback-note">
                    <option value="">${escapeHtml(strings.modelFallbackAutomatic)}</option>
                  </select>
                </div>
                <div class="form-group col-6">
                  <label for="host-fallback-model">${escapeHtml(strings.labelHostFallbackModel)}</label>
                  <select id="host-fallback-model" aria-describedby="model-fallback-note agent-host-model-status">
                    <option value="">${escapeHtml(strings.modelFallbackAutomatic)}</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        </section>

        <details id="advanced-settings" class="surface form-section advanced-settings">
          <summary id="advanced-summary" class="section-title">${escapeHtml(strings.labelAdvanced)}</summary>
          <div class="form-grid">
            <div class="form-group col-12">
              <div class="checkbox-group">
                <input type="checkbox" id="prevent-agent-host-fallback">
                <label for="prevent-agent-host-fallback">${escapeHtml(strings.labelPreventAgentHostFallback)}</label>
              </div>
              <p class="note">${escapeHtml(strings.webviewPreventAgentHostFallbackNote)}</p>
            </div>

            <div class="form-group col-12">
              <div class="checkbox-group">
                <input type="checkbox" id="allow-scheduler-tools" aria-describedby="allow-scheduler-tools-note" checked>
                <label for="allow-scheduler-tools">${escapeHtml(strings.labelAllowSchedulerTools)}</label>
              </div>
              <p class="note" id="allow-scheduler-tools-note">${escapeHtml(strings.webviewAllowSchedulerToolsNote)}</p>
            </div>

            <div class="form-group col-12" id="copilot-cli-controls" hidden>
              <div class="checkbox-group">
                <input type="checkbox" id="use-copilot-cli" aria-describedby="use-copilot-cli-note">
                <label for="use-copilot-cli">${escapeHtml(strings.labelUseCopilotCli)}</label>
              </div>
              <p class="note" id="use-copilot-cli-note">${escapeHtml(strings.webviewUseCopilotCliNote)}</p>
            </div>

            <div class="form-group col-6">
              <label for="task-timeout-mode">${escapeHtml(strings.labelTaskTimeout)}</label>
              <select id="task-timeout-mode" aria-describedby="task-timeout-note">
                <option value="inherit">${escapeHtml(strings.taskTimeoutInherit)}</option>
                <option value="off">${escapeHtml(strings.taskTimeoutOff)}</option>
                <option value="on">${escapeHtml(strings.taskTimeoutOn)}</option>
              </select>
            </div>
            <div class="form-group col-6" id="task-timeout-minutes-group" hidden>
              <label for="task-timeout-minutes">${escapeHtml(strings.labelTaskTimeoutMinutes)}</label>
              <input type="number" id="task-timeout-minutes" min="1" max="720" step="1" placeholder="180" aria-describedby="task-timeout-note">
            </div>
            <div class="form-group col-12">
              <p class="note" id="task-timeout-note">${escapeHtml(strings.webviewTaskTimeoutNote)}</p>
            </div>

            <div class="form-group col-6">
              <label for="chat-session">${escapeHtml(strings.labelChatSession)}</label>
              <select id="chat-session">
                <option value="default">${escapeHtml(strings.labelChatSessionDefault)}</option>
                <option value="new">${escapeHtml(strings.labelChatSessionNew)}</option>
                <option value="continue">${escapeHtml(strings.labelChatSessionContinue)}</option>
              </select>
              <p class="note" id="chat-session-note">${escapeHtml(defaultChatSessionNote)}</p>
            </div>
            <div class="form-group col-12">
              <label for="target-chat">${escapeHtml(strings.labelTargetChat)}</label>
              <div class="template-row">
                <select id="target-chat" aria-describedby="target-chat-note">
                  <option value="">${escapeHtml(strings.labelTargetChatDefault)}</option>
                </select>
                <button type="button" class="btn-secondary" id="chat-refresh-btn" aria-label="${escapeHtmlAttr(`${strings.actionRefresh}: ${strings.labelTargetChat}`)}">${escapeHtml(strings.actionRefresh)}</button>
              </div>
              <p class="note" id="target-chat-note" role="status" aria-live="polite" aria-atomic="true">${escapeHtml(strings.targetChatLoadNote)}</p>
            </div>

            <div class="section-title col-12">${escapeHtml(strings.sectionGuardrails)}</div>
            <div class="form-group col-12">
              <div class="checkbox-group">
                <input type="checkbox" id="allow-overlapping-runs" aria-describedby="allow-overlapping-runs-note">
                <label for="allow-overlapping-runs">${escapeHtml(strings.labelAllowOverlappingRuns)}</label>
              </div>
              <p class="note" id="allow-overlapping-runs-note">${escapeHtml(strings.webviewAllowOverlappingRunsNote)}</p>
            </div>
            <div class="form-group col-12">
              <div class="checkbox-group">
                <input type="checkbox" id="auto-mode" ${defaultAutoMode ? "checked" : ""}>
                <label for="auto-mode">${escapeHtml(strings.labelAutoMode)}</label>
              </div>
              <p class="note">${escapeHtml(strings.webviewAutoModeNote)}</p>
            </div>

            <div class="form-group col-4">
              <label for="jitter-seconds">${escapeHtml(strings.labelJitterSeconds)}</label>
              <input type="number" id="jitter-seconds" min="0" max="1800" step="1" value="${escapeHtmlAttr(String(defaultJitterSeconds))}">
              <p class="note">${escapeHtml(strings.webviewJitterNote)}</p>
            </div>

            <div class="form-group col-4">
              <label for="max-executions-per-day">${escapeHtml(strings.labelMaxExecutionsPerDay)}</label>
              <input type="number" id="max-executions-per-day" min="0" max="100" step="1" value="0">
              <p class="note">${escapeHtml(strings.webviewMaxExecutionsPerDayNote)}</p>
            </div>

            <div class="form-group col-4">
              <label>${escapeHtml(strings.labelAllowedTimeWindow)}</label>
              <div class="checkbox-group">
                <input type="checkbox" id="allowed-time-enabled">
                <label for="allowed-time-enabled">${escapeHtml(strings.labelAllowedTimeWindowEnabled)}</label>
              </div>
              <div class="time-window-grid" id="allowed-time-fields">
                <div class="form-group">
                  <label for="allowed-time-start">${escapeHtml(strings.labelAllowedTimeStart)}</label>
                  <input type="time" id="allowed-time-start" step="60">
                </div>
                <div class="form-group">
                  <label for="allowed-time-end">${escapeHtml(strings.labelAllowedTimeEnd)}</label>
                  <input type="time" id="allowed-time-end" step="60">
                </div>
              </div>
              <p class="note">${escapeHtml(strings.webviewAllowedTimeWindowNote)}</p>
            </div>
          </div>
        </details>

        <div class="surface form-actions">
          <div class="button-group">
            <button type="submit" class="btn-primary" id="submit-btn">${escapeHtml(strings.actionCreate)}</button>
            <button type="button" class="btn-secondary" id="new-task-btn" style="display:none;">${escapeHtml(strings.actionNewTask)}</button>
            <button type="button" class="btn-danger" id="edit-delete-btn" style="display:none;">${escapeHtml(strings.actionDelete)}</button>
            <button type="button" class="btn-secondary" id="test-btn">${escapeHtml(strings.actionTestRun)}</button>
          </div>
        </div>
      </form>
    </div>
    
    <div id="list-tab" class="tab-content" role="tabpanel" aria-labelledby="list-tab-button" tabindex="-1">
      <div id="success-toast" class="feedback-banner feedback-banner-success" role="status" aria-live="polite" aria-atomic="true" style="display:none;"></div>
      <div class="page-header">
        <div class="page-title-block">
          <h1>${escapeHtml(strings.tabList)}</h1>
          <p>${escapeHtml(strings.listSubtitle)}</p>
        </div>
        <div class="list-toolbar">
          <button type="button" class="btn-primary" id="open-create-btn">${escapeHtml(strings.actionNewTask)}</button>
          <button type="button" class="btn-secondary" id="refresh-btn" title="${escapeHtmlAttr(strings.actionRefreshAll)}">${escapeHtml(strings.actionRefresh)}</button>
          <button type="button" class="btn-secondary" id="release-channel-button">${escapeHtml(strings.actionOpenReleaseChannel)}</button>
        </div>
      </div>
      <div class="summary-grid">
        <div class="surface summary-card">
          <span class="summary-label">${escapeHtml(strings.summaryTotalTasks)}</span>
          <strong class="summary-value" id="summary-total">0</strong>
        </div>
        <div class="surface summary-card">
          <span class="summary-label">${escapeHtml(strings.summaryEnabledTasks)}</span>
          <strong class="summary-value" id="summary-enabled">0</strong>
        </div>
        <div class="surface summary-card">
          <span class="summary-label">${escapeHtml(strings.summaryPausedTasks)}</span>
          <strong class="summary-value" id="summary-paused">0</strong>
        </div>
      </div>
      <div id="task-list" class="task-list">
        <div class="surface empty-state">
          <div class="empty-state-title">${escapeHtml(strings.noTasksFound)}</div>
          <p class="empty-state-description">${escapeHtml(strings.emptyStateDescription)}</p>
          <button type="button" class="btn-primary" data-open-create="true">${escapeHtml(strings.actionNewTask)}</button>
        </div>
      </div>
    </div>
  </div>
  
  <script nonce="${nonce}" id="initial-data" type="application/json">${serializeForWebview(initialData)}</script>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;

    return rawHtml;
  }
}
