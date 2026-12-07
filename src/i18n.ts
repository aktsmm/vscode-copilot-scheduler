/**
 * Copilot Scheduler - Internationalization (i18n)
 */

import * as vscode from "vscode";
import type { CronPreset } from "./types";

/**
 * Check if the current language is Japanese
 */
export function isJapanese(): boolean {
  const config = vscode.workspace.getConfiguration("copilotScheduler");
  const lang = config.get<string>("language", "auto");

  if (lang === "ja") {
    return true;
  }
  if (lang === "en") {
    return false;
  }

  // Auto-detect from VS Code language
  return vscode.env.language.startsWith("ja");
}

/**
 * Get localized string helper
 */
function t(en: string, ja: string): string {
  return isJapanese() ? ja : en;
}

/**
 * All localized messages
 */
export const messages = {
  // ==================== General ====================
  webviewTitle: () => t("Copilot Scheduler", "Copilot Scheduler"),
  extensionActive: () =>
    t(
      "Copilot Scheduler is now active",
      "Copilot Scheduler が有効になりました",
    ),

  // ==================== Task Operations ====================
  taskCreated: (name: string) =>
    t(`Task "${name}" created successfully`, `タスク「${name}」を作成しました`),
  taskUpdated: (name: string) =>
    t(`Task "${name}" updated successfully`, `タスク「${name}」を更新しました`),
  taskDeleted: (name: string) =>
    t(`Task "${name}" deleted`, `タスク「${name}」を削除しました`),
  taskDuplicated: (name: string) =>
    t(`Task duplicated as "${name}"`, `タスクを「${name}」として複製しました`),
  taskCopySuffix: () => t("(Copy)", "(コピー)"),
  taskMovedToCurrentWorkspace: (name: string) =>
    t(
      `Task "${name}" moved to the current workspace`,
      `タスク「${name}」を現在のワークスペースへ移動しました`,
    ),
  taskEnabled: (name: string) =>
    t(`Task "${name}" enabled`, `タスク「${name}」を有効にしました`),
  taskDisabled: (name: string) =>
    t(`Task "${name}" disabled`, `タスク「${name}」を無効にしました`),
  taskExecuting: (name: string) =>
    t(`Executing task "${name}"...`, `タスク「${name}」を実行中...`),
  lmToolInvalidAction: () =>
    t("Invalid scheduler action", "スケジューラーの操作が無効です"),
  lmToolRunTitle: () => t("Run scheduler task now", "タスクを今すぐ実行"),
  oneTimeDispatchRequiresAgentHost: () =>
    t(
      "The one-time task cannot be safely dispatched through the chat or CLI fallback. Check the Agent Host and reschedule the task before retrying.",
      "単発タスクはチャットや CLI の代替経路では安全に送信できません。Agent Host を確認し、日時を再設定してから再実行してください。",
    ),
  targetChatRequiresAgentHost: () =>
    t(
      "A task bound to an existing chat requires the Agent Host route. No message was sent.",
      "既存チャットに紐付けたタスクには Agent Host 経路が必要です。メッセージは送信されていません。",
    ),
  schedulerToolsRequireAgentHost: () =>
    t(
      "A task that may use scheduler tools must run through the Agent Host in a new session, not through the Chat route, the Copilot CLI, a continued session, or an existing chat. No message was sent.",
      "スケジューラのツールを使うタスクは、Chat 経路・Copilot CLI・continue（既存）セッション・既存チャットではなく、Agent Host の新しいセッションで実行する必要があります。メッセージは送信されていません。",
    ),
  schedulerToolsRequireNewSession: () =>
    t(
      "A task that may use scheduler tools cannot be bound to an existing chat.",
      "スケジューラのツールを使うタスクは、既存チャットに紐付けられません。",
    ),
  schedulerToolsUnavailable: () =>
    t(
      "The scheduler tools are not available in this window. No message was sent.",
      "このウィンドウではスケジューラのツールを使えません。メッセージは送信されていません。",
    ),
  labelAllowSchedulerTools: () =>
    t(
      "Let this task use scheduler tools (read tasks, create one-time tasks)",
      "このタスクにスケジューラのツールを許可する（タスクの参照、1 回限りのタスクの作成）",
    ),
  webviewAllowSchedulerToolsNote: () =>
    t(
      "The agent can read every scheduled task, including its prompt, and create up to 3 one-time workspace tasks per run (deleted after they run), without asking. Created tasks cannot use scheduler tools themselves.       Needs the Agent Host and copilotScheduler.lmTools.enableWriteTools. Not available for tasks bound to an existing chat, continued in an earlier session, or run with the Copilot CLI.",
            "エージェントは、プロンプトを含むすべてのタスクを参照でき、確認なしで 1 回の実行につき最大 3 件の 1 回限りのワークスペースタスク（実行後に削除）を作成できます。作成されたタスクはスケジューラのツールを使えません。Agent Host と copilotScheduler.lmTools.enableWriteTools が必要です。既存チャットへの紐付け、以前のセッションの continue、Copilot CLI での実行とは併用できません。",
    ),
  lmToolRunConfirmation: (name: string, afterRun?: "disable" | "delete") =>
    afterRun
      ? t(
          `Copilot Chat wants to run task "${name}" once now. After a successful run, it will be ${afterRun === "delete" ? "deleted (history retained)" : "disabled"}. A completed turn does not prove the requested work succeeded.`,
          `Copilot Chat がタスク「${name}」を今すぐ1回実行します。実行成功後に${afterRun === "delete" ? "削除します（履歴は保持）" : "無効化します"}。ターンの完了は依頼した作業の成功を保証しません。`,
        )
      : t(
          `Copilot Chat wants to run task "${name}" once now. Its enabled state will not change. A completed turn does not prove the requested work succeeded.`,
          `Copilot Chat がタスク「${name}」を今すぐ1回実行します。有効/無効の状態は変更しません。ターンの完了は依頼した作業の成功を保証しません。`,
        ),
  taskExecutionSummary: (name: string, result: string, nextRun: string) =>
    t(
      `Task "${name}": ${result} (Next run: ${nextRun})`,
      `タスク「${name}」: ${result}（次回実行: ${nextRun}）`,
    ),
  executionResultDispatched: () => t("Dispatched", "送信済み"),
  executionResultTurnCompleted: () => t("Turn completed", "ターン完了"),
  executionResultQueued: () =>
    t("Queued in the selected Copilot chat", "選択した Copilot チャットに追加済み"),
  executionResultFailed: () => t("Failed", "失敗"),
  executionResultBlocked: () => t("Blocked", "実行前に中止"),
  promptFileBlocked: (name: string, reason: string) =>
    t(
      `Task "${name}" was not executed because the latest prompt file could not be used (${reason})`,
      `タスク「${name}」は最新のプロンプトファイルを読み込めなかったため実行しませんでした（${reason}）`,
    ),
  promptBlockedReasonPathUnresolved: () =>
    t(
      "prompt file path could not be resolved",
      "プロンプトファイルのパスを解決できません",
    ),
  promptBlockedReasonReadFailed: () =>
    t("prompt file could not be read", "プロンプトファイルを読み込めません"),
  promptBlockedReasonNoPromptPath: () =>
    t("prompt file path is not set", "プロンプトファイルのパスが未設定です"),
  promptCopiedFromSnapshot: (name: string) =>
    t(
      `Copied the saved snapshot for "${name}" because the prompt file could not be read`,
      `プロンプトファイルを読み込めなかったため、「${name}」の保存済みスナップショットをコピーしました`,
    ),
  labelPromptFileSource: () => t("Prompt file", "プロンプトファイル"),
  labelPromptFileSynced: () => t("Checked", "最終確認"),
  labelPromptFileDiff: () =>
    t("Differs from saved snapshot", "保存済みスナップショットと差分あり"),
  labelPromptFileUnavailable: () =>
    t("File not readable", "ファイルを読み込めません"),
  promptFileExecutionNote: () =>
    t(
      "At run time, an open editor buffer is used first; otherwise the latest saved prompt file is loaded.",
      "実行時は開いているエディターの内容を優先し、なければプロンプトファイルの最新の保存内容を読み込みます。",
    ),
  promptFileNotLoadedNote: () =>
    t(
      "Pick the prompt file above to load its content before saving this task.",
      "保存する前に、上のプロンプトファイル選択でファイルを選び直して内容を読み込んでください。",
    ),
  promptFileStaleHint: () =>
    t(
      "The latest saved prompt file could not be read. The saved snapshot may be out of date.",
      "プロンプトファイルの最新の保存内容を読み込めませんでした。保存済みスナップショットは古い可能性があります。",
    ),
  actionLoadLatestPrompt: () =>
    t("Load latest saved file", "最新の保存内容を読み込む"),
  actionOpenPromptFile: () => t("Open prompt file", "プロンプトファイルを開く"),
  confirmReplacePromptEdits: () =>
    t(
      "Replace your unsaved edits with the latest saved prompt file?",
      "未保存の編集内容を、プロンプトファイルの最新の保存内容で置き換えますか？",
    ),
  confirmDiscardTaskFormEdits: () =>
    t(
      "Discard the unsaved changes in this form and open the task?",
      "このフォームの未保存の変更を破棄して、タスクを開きますか？",
    ),
  taskFormChangedDuringConfirmation: () =>
    t(
      "The form changed while confirmation was open. No changes were discarded; please try again.",
      "確認中にフォームが変更されたため、変更は破棄していません。もう一度操作してください。",
    ),
  taskFormSaveInProgress: () =>
    t(
      "This task is still being saved. Wait for the save to finish before opening another task.",
      "タスクの保存中です。保存が完了してから、別のタスクを開いてください。",
    ),
  taskFormFileResultOutdated: () =>
    t(
      "A file selection or load finished after the form changed and was not applied. Select it again if needed.",
      "フォーム変更前のファイル選択または読み込み結果は適用しませんでした。必要なら選び直してください。",
    ),
  executionTriggerAuto: () => t("Auto", "自動"),
  executionTriggerManual: () => t("Manual", "手動"),
  executionHistoryEmpty: () =>
    t("Execution history is empty", "実行履歴はまだありません"),
  executionHistoryPickPlaceholder: () =>
    t("Recent execution history (latest first)", "実行履歴（新しい順）"),
  executionHistoryTurnOutcome: () => t("Agent Host turn", "Agent Host ターン"),
  executionHistoryTurnQueued: () => t("Queued", "キューに追加済み"),
  executionHistoryTurnCompleted: () => t("Completed", "完了"),
  executionHistoryTurnFailed: () => t("Failed", "失敗"),
  executionHistoryTurnCancelled: () => t("Cancelled", "キャンセル"),
  executionHistoryTurnUnknown: () => t("Unknown", "結果不明"),
  executionHistoryResponseText: () => t("Response text", "応答テキスト"),
  executionHistoryResponseTextObserved: () => t("Observed", "確認済み"),
  executionHistoryResponseTextNotObserved: () =>
    t("Not observed", "確認できず"),
  executionHistoryResponseTextUnknown: () => t("Unknown", "判定不能"),
  executionHistoryPromptSource: () => t("Prompt", "プロンプト"),
  executionHistoryPromptPath: () => t("Path", "パス"),
  executionHistoryPromptHash: () => t("Hash", "ハッシュ"),
  executionHistoryPromptResolvedAt: () => t("Resolved", "解決時刻"),
  executionHistoryPromptFallback: () => t("Fallback", "フォールバック"),
  executionHistoryDueAt: () => t("Scheduled", "予定時刻"),
  executionHistoryDelay: (totalSeconds: number) => {
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const duration =
      hours > 0
        ? t(`${hours}h ${minutes}m`, `${hours}時間${minutes}分`)
        : minutes > 0
          ? t(`${minutes}m ${seconds}s`, `${minutes}分${seconds}秒`)
          : t(`${seconds}s`, `${seconds}秒`);
    return t(`Delay: ${duration}`, `遅延: ${duration}`);
  },
  executionHistoryAttachments: (count: number) =>
    t(`Attachments: ${count}`, `添付: ${count}件`),
  executionPromptSourceInline: () => t("Inline", "インライン"),
  executionPromptSourceOpenDocument: () =>
    t("Open editor", "開いているエディター"),
  executionPromptSourceFile: () => t("File", "ファイル"),
  executionPromptSourceSnapshot: () =>
    t("Saved snapshot", "保存済みスナップショット"),
  taskExecutionFailed: (name: string, error: string) =>
    t(
      `Task "${name}" execution failed: ${error}`,
      `タスク「${name}」の実行に失敗しました: ${error}`,
    ),
  manualRunSaveFailed: (name: string, error: string) =>
    t(
      `Task "${name}" ran, but failed to save run state: ${error}`,
      `タスク「${name}」は実行されましたが、実行状態の保存に失敗しました: ${error}`,
    ),
  manualRunSaveFailedStatus: (name: string) =>
    t(`Task "${name}" save failed`, `タスク「${name}」の保存に失敗`),
  manualRunUnavailable: () =>
    t(
      "Task execution is currently unavailable",
      "現在タスク実行を利用できません",
    ),
  manualRunClaimFailed: () =>
    t(
      "The task could not be verified or reserved safely. No prompt was sent; check the saved state before trying again.",
      "タスクを安全に確認または確保できなかったため、プロンプトは送信されていません。再実行する前に保存状態を確認してください。",
    ),
  manualRunChangedAfterClaim: () =>
    t(
      "The one-time task changed after it was reserved. No prompt was sent. The reservation remains disabled; review and reschedule it before running again.",
      "単発タスクを確保した後に設定が変更されたため、プロンプトは送信されていません。確保済みタスクは無効のままです。内容を確認し、日時を再設定してから実行してください。",
    ),
  taskStoreReservationFailed: () =>
    t(
      "Some scheduled tasks cannot be verified or reserved safely and may not run. Check task storage; eligible tasks will be retried.",
      "一部のスケジュールタスクを安全に確認または確保できず、実行できない可能性があります。タスクの保存状態を確認してください。実行可能なタスクは再試行されます。",
    ),
  taskAlreadyRunning: (name: string) =>
    t(
      `Task "${name}" is already running`,
      `タスク「${name}」はすでに実行中です`,
    ),
  oneTimeTaskCompleted: (name: string) =>
    t(
      `Task "${name}" was already claimed or attempted. Set a new run time before enabling it.`,
      `タスク「${name}」は確保済みまたは実行済みです。新しい実行日時を設定してから有効化してください。`,
    ),
  taskStoreBusy: () =>
    t(
      "Task storage is busy in another window. Try again shortly.",
      "別のウィンドウがタスクを保存中です。少し待ってから再試行してください。",
    ),
  taskStoreChangedExternally: () =>
    t(
      "Tasks changed in another window. The latest saved tasks were reloaded; retry your change.",
      "別のウィンドウでタスクが変更されました。最新の保存内容を再読み込みしたため、変更を再試行してください。",
    ),
  taskNotFound: () => t("Task not found", "タスクが見つかりません"),
  noTasksFound: () =>
    t("No scheduled tasks found", "スケジュールされたタスクがありません"),
  emptyStateDescription: () =>
    t(
      "Create your first task to start scheduling Copilot work.",
      "最初のタスクを作成して、Copilot の定期実行を始めてください。",
    ),

  // ==================== Validation ====================
  invalidCronExpression: () => t("Invalid cron expression", "無効なcron式です"),
  taskNameRequired: () =>
    t("Task name is required", "タスク名を入力してください"),
  promptRequired: () => t("Prompt is required", "プロンプトを入力してください"),
  promptTemplateEmpty: (name: string) =>
    t(
      `Prompt template "${name}" is empty`,
      `プロンプトテンプレート「${name}」が空です`,
    ),
  templateRequired: () =>
    t(
      "Prompt template is required",
      "プロンプトテンプレートを選択してください",
    ),
  templateLoadingInProgress: () =>
    t(
      "Template is still loading. Please wait a moment and try again.",
      "テンプレートを読み込み中です。少し待ってから再度お試しください。",
    ),
  cronExpressionRequired: () =>
    t("Cron expression is required", "cron式を入力してください"),
  invalidTimeWindowFormat: () =>
    t(
      "Invalid time window format. Use HH:mm (e.g., 22:00)",
      "時間帯の形式が不正です。HH:mm（例: 22:00）で入力してください",
    ),
  invalidRunAt: () =>
    t(
      "Invalid run date and time. Enter a valid date and time.",
      "実行日時が不正です。有効な日時を入力してください。",
    ),

  // ==================== Attachments ====================
  attachmentInvalidPath: (attachmentPath: string) =>
    t(
      `Invalid attachment path: ${attachmentPath}`,
      `添付ファイルのパスが不正です: ${attachmentPath}`,
    ),
  attachmentOutsideRoot: (attachmentPath: string) =>
    t(
      `Attachments must stay inside the workspace or the global prompts folder: ${attachmentPath}`,
      `添付ファイルはワークスペースまたはグローバルプロンプトフォルダー内にある必要があります: ${attachmentPath}`,
    ),
  attachmentDenied: (attachmentPath: string) =>
    t(
      `This file cannot be attached for safety reasons: ${attachmentPath}`,
      `このファイルは安全のため添付できません: ${attachmentPath}`,
    ),
  attachmentLocalOnGlobalScope: () =>
    t(
      "Workspace files can only be attached to workspace-scoped tasks. Change the task scope to Workspace, or attach a file from the global prompts folder.",
      "ワークスペースのファイルは、スコープが Workspace のタスクにのみ添付できます。タスクのスコープを Workspace に変更するか、グローバルプロンプトフォルダーのファイルを添付してください。",
    ),
  attachmentBlocksWorkspaceMove: () =>
    t(
      "This task attaches workspace files, so moving it to another workspace would attach different files. Remove the attachments first.",
      "このタスクはワークスペースのファイルを添付しているため、別のワークスペースへ移動すると別のファイルを添付してしまいます。先に添付ファイルを削除してください。",
    ),
  attachmentLimitExceeded: (max: number) =>
    t(
      `Up to ${max} attachments can be added to a task`,
      `1つのタスクに添付できるファイルは最大 ${max} 件です`,
    ),
  attachmentsMissingAtExecution: (names: string) =>
    t(
      `Attachment not found, so the task was not executed: ${names}`,
      `添付ファイルが見つからないため、タスクを実行しませんでした: ${names}`,
    ),
  attachmentsRequireChatOpen: () =>
    t(
      "Copilot Chat could not be opened, so the task was not executed. Tasks with attachments are never sent without their attachments.",
      "Copilot Chat を開けなかったため、タスクを実行しませんでした。添付ファイル付きのタスクは、添付なしでは送信しません。",
    ),
  labelAttachments: () => t("Attachments", "添付ファイル"),
  labelAttachmentsNote: () =>
    t(
      "Attached files are sent with the prompt. If a file is missing when the task runs, the task is skipped instead of running without it.",
      "添付ファイルはプロンプトと一緒に送信されます。実行時にファイルが見つからない場合、添付なしで実行せずにタスクをスキップします。",
    ),
  labelNoAttachments: () => t("No attachments", "添付ファイルはありません"),
  actionAddAttachment: () => t("Add attachment", "添付を追加"),
  actionBrowseAttachment: () => t("Browse...", "参照..."),
  actionOpenAttachment: () => t("Open attachment", "添付ファイルを開く"),
  actionRemoveAttachment: () => t("Remove attachment", "添付ファイルを削除"),
  attachmentMissingLabel: () => t("File not found", "ファイルが見つかりません"),
  attachmentAdded: () => t("Attachment added", "添付ファイルを追加しました"),
  attachmentRemoved: () =>
    t("Attachment removed", "添付ファイルを削除しました"),
  attachmentAlreadyAdded: () =>
    t("That file is already attached", "そのファイルは既に添付されています"),
  pickAttachmentTitle: () =>
    t("Select files to attach", "添付するファイルを選択"),
  pickAttachmentRecommended: () => t("Recommended", "おすすめ"),
  pickAttachmentWorkspaceFiles: () =>
    t("Workspace files", "ワークスペースのファイル"),
  pickAttachmentGlobalFiles: () =>
    t("Global prompts folder", "グローバルプロンプトフォルダー"),
  pickAttachmentNoCandidates: () =>
    t(
      "No attachable files were found",
      "添付できるファイルが見つかりませんでした",
    ),

  // ==================== Prompts ====================
  enterTaskName: () => t("Enter task name", "タスク名を入力"),
  enterPrompt: () =>
    t("Enter prompt to send to Copilot", "Copilotに送信するプロンプトを入力"),
  enterCronExpression: () =>
    t(
      "Enter cron expression (e.g., '0 9 * * 1-5' for weekdays at 9am)",
      "cron式を入力（例: '0 9 * * 1-5' で平日9時）",
    ),
  selectTask: () => t("Select a task", "タスクを選択"),

  // ==================== Actions ====================
  actionRun: () => t("Run", "実行"),
  actionEdit: () => t("Edit", "編集"),
  actionDelete: () => t("Delete", "削除"),
  actionDuplicate: () => t("Duplicate", "複製"),
  actionMoveToCurrentWorkspace: () =>
    t("Move to Current Workspace", "現在のワークスペースへ移動"),
  actionEnable: () => t("Enable", "有効化"),
  actionDisable: () => t("Disable", "無効化"),
  actionCancel: () => t("Cancel", "キャンセル"),
  actionCopyPrompt: () => t("Copy Prompt", "プロンプトをコピー"),
  actionOpenTaskSettings: () => t("Open Task Settings", "タスク設定を開く"),
  actionDiscardAndOpen: () => t("Discard and Open", "破棄して開く"),
  actionReplacePrompt: () => t("Replace", "置き換える"),
  taskExecutionWarning: (name: string, warning: string) =>
    t(`Task "${name}": ${warning}`, `タスク「${name}」: ${warning}`),
  taskSettingsOpenFailed: () =>
    t("Could not open task settings.", "タスク設定を開けませんでした。"),
  promptCopyFailed: () =>
    t("Could not copy the prompt.", "プロンプトをコピーできませんでした。"),
  executionWarningFailed: (name?: string, detail?: string) => {
    const warning = name
      ? t(
          `Could not display the failure warning for task "${name}".`,
          `タスク「${name}」の失敗通知を表示できませんでした。`,
        )
      : t(
          "Could not display the execution failure warning.",
          "実行失敗の通知を表示できませんでした。",
        );
    return detail
      ? t(`${warning} Details: ${detail}`, `${warning} 詳細: ${detail}`)
      : warning;
  },
  actionTestRun: () => t("Test Run", "テスト実行"),
  actionSave: () => t("Update", "更新"),
  actionCreate: () => t("Create", "作成"),
  actionNewTask: () => t("New Task", "新規タスク"),
  actionRefresh: () => t("Refresh", "再読込"),
  actionRefreshAgents: () =>
    t("Reload agent definitions", "エージェント定義を再読込"),
  actionRefreshTemplates: () =>
    t("Reload prompt templates", "プロンプトテンプレートを再読込"),
  actionRefreshAll: () =>
    t("Reload agents and prompts", "エージェントとプロンプトを再読込"),

  // Webview-only runtime strings (used in media/schedulerWebview.js)
  webviewScriptErrorPrefix: () => t("Script error: ", "スクリプトエラー: "),
  webviewUnhandledErrorPrefix: () => t("Unhandled error: ", "未処理のエラー: "),
  webviewLinePrefix: () => t(" (line ", "（行 "),
  webviewLineSuffix: () => t(")", "）"),
  webviewUnknown: () => t("unknown", "不明"),
  redactedPlaceholder: () => t("[REDACTED]", "[REDACTED]"),
  webviewApiUnavailable: () =>
    t(
      "VS Code Webview API (acquireVsCodeApi) is unavailable. Check CSP/initialization.",
      "VS Code Webview API (acquireVsCodeApi) が利用できません。CSP/初期化を確認してください。",
    ),
  webviewClientErrorPrefix: () =>
    t("Webview error: ", "画面処理でエラーが発生しました: "),

  webviewSuccessPrefix: () => t("✔ ", "✔ "),

  // ==================== Webview Placeholders ====================
  webviewSelectAgentPlaceholder: () => t("Select agent", "Agentを選択"),
  webviewNoAgentsAvailable: () =>
    t("No agents available", "利用可能なAgentがありません"),
  webviewSelectModelPlaceholder: () => t("Select model", "モデルを選択"),
  webviewSelectModelVariantPlaceholder: () =>
    t("Select thinking effort", "思考の負荷を選択"),
  webviewNoModelsAvailable: () =>
    t("No models available", "利用可能なモデルがありません"),
  webviewSelectTemplatePlaceholder: () =>
    t("Select template", "テンプレートを選択"),

  // ==================== Confirmations ====================
  confirmDelete: (name: string) =>
    t(
      `Are you sure you want to delete task "${name}"?`,
      `タスク「${name}」を削除しますか？`,
    ),
  confirmDeleteYes: () => t("Yes, delete", "はい、削除します"),
  confirmDeleteNo: () => t("No, keep", "いいえ、残します"),

  confirmMoveToCurrentWorkspace: (name: string) =>
    t(
      `Move task "${name}" to the current workspace?`,
      `タスク「${name}」を現在のワークスペースへ移動しますか？`,
    ),
  confirmMoveYes: () => t("Move", "移動する"),

  confirmRunOutsideWorkspace: (name: string) =>
    t(
      `Task "${name}" is scoped to a different workspace. Run it here anyway?`,
      `タスク「${name}」は別のワークスペース用です。このワークスペースで実行しますか？`,
    ),
  confirmRunAnyway: () => t("Run anyway", "実行する"),

  labelThisWorkspaceShort: () => t("This workspace", "このWS"),
  labelOtherWorkspaceShort: () => t("Other workspace", "他のWS"),

  cannotDeleteOtherWorkspaceTask: (name: string) =>
    t(
      `Task "${name}" belongs to a different workspace. Please delete it from that workspace.`,
      `タスク「${name}」は別のワークスペース用です。元のワークスペースで削除してください。`,
    ),

  // ==================== Clipboard ====================
  promptCopied: () =>
    t(
      "Prompt copied to clipboard",
      "プロンプトをクリップボードにコピーしました",
    ),

  // ==================== Agent / Model Descriptions ====================
  agentNoneName: () => t("Default behavior", "既定の動作"),
  agentNoneDesc: () => t("Default behavior", "デフォルトの動作"),
  agentAgentName: () => t("Agent", "Agent"),
  agentAskName: () => t("Ask", "Ask"),
  agentEditName: () => t("Edit", "Edit"),
  agentModeDesc: () => t("Agent mode with tool use", "ツール利用のAgentモード"),
  agentAskDesc: () => t("Questions about code", "コードに関する質問"),
  agentEditDesc: () => t("AI code editing", "AIでコード編集"),
  agentWorkspaceDesc: () => t("Codebase search", "コードベース検索"),
  agentTerminalDesc: () => t("Terminal operations", "ターミナル操作"),
  agentVscodeDesc: () =>
    t("VS Code settings and commands", "VS Code設定とコマンド"),
  agentCustomDesc: () => t("Custom agent", "カスタムエージェント"),
  agentAgentsMdDesc: () => t("Defined in AGENTS.md", "AGENTS.mdで定義"),
  agentGlobalDesc: () => t("Global agent", "グローバルエージェント"),
  modelDefaultName: () => t("Default", "デフォルト"),
  modelDefaultDesc: () => t("Use default model", "デフォルトモデルを使用"),
  dynamicConfigurationUnavailable: () =>
    t(
      "The saved model options are unavailable or conflict with legacy reasoning settings. Refresh models and select valid options.",
      "保存したモデル設定が利用不可か、旧思考設定と競合しています。モデルを更新して有効な候補を選んでください。",
    ),
  dynamicConfigurationExecutionBlocked: () =>
    t(
      "Could not prepare the configured task model. Dynamic execution requires VS Code 1.141 or later and an available, authorized source model. No fallback model was used.",
      "設定固定タスクモデルを準備できませんでした。動的実行には VS Code 1.141 以降と、利用可能で承認済みの元モデルが必要です。別モデルへの fallback は行っていません。",
    ),
  dynamicConfigurationSystemMessagesUnsupported: () =>
    t(
      "Per-task model options cannot forward system instructions on this host. Use inherited model settings or a compatible explicit Chat participant. The saved options were not cleared and no fallback model was used.",
      "この環境ではタスク別モデル設定でシステム指示を転送できません。共有モデル設定の継承、または対応する明示的な Chat 参加者を利用してください。保存済み設定の解除や別モデルへの代替は行っていません。",
    ),
  detailedOptionsRequirePreview: () =>
    t(
      "These saved detailed model options require the Pre-release version. Switch to Pre-release or explicitly inherit shared model settings. Saved values were retained; no fallback was used.",
      "保存したモデルの詳細設定にはプレリリース版が必要です。プレリリース版に切り替えるか、共有モデル設定の継承を明示的に選んでください。保存値は保持し、設定を落とす代替実行は行っていません。",
    ),
  newDetailedOptionsRequirePreview: () =>
    t(
      "New detailed model selections require the Pre-release version. Stable supports Agent and model selection. No task was changed.",
      "モデルの詳細設定を新しく指定するにはプレリリース版が必要です。安定版はAgent・モデル指定までに対応し、タスクの作成・更新は行っていません。",
    ),
  providerModelUnavailable: () =>
    t(
      "The selected provider model is unavailable. Check the provider connection and authentication. No fallback model was used.",
      "選択した提供元のモデルが利用できません。提供元への接続と認証を確認してください。別モデルへの代替は行っていません。",
    ),
  modelFallbackApplied: (from: string, to: string) =>
    t(
      `The saved model "${from}" is unavailable. Ran with fallback model "${to}".`,
      `保存済みのモデル「${from}」が利用できないため、代替モデル「${to}」で実行しました。`,
    ),
  executionHistoryModelFallback: (from: string, to: string) =>
    t(
      `Model fallback: ${from} -> ${to}`,
      `モデルのフォールバック: ${from} -> ${to}`,
    ),
  labelSharedModel: () => t("Model (shared)", "モデル（共通）"),
  labelModelFallbackStrategy: () => t("Automatic selection priority", "自動選択の優先方針"),
  modelFallbackDiverse: () => t("Prefer a different provider, then family", "違う系統を優先（提供元 → ファミリー）"),
  modelFallbackSimilar: () => t("Prefer the same provider, then family", "近い系統を優先（提供元 → ファミリー）"),
  labelChatFallbackModel: () => t("Chat fallback model", "Chat の代替モデル"),
  labelHostFallbackModel: () => t("Agent Host fallback model ID", "Agent Host の代替モデル ID"),
  modelFallbackAutomatic: () => t("Not specified", "指定なし"),
  modelFallbackPolicyInvalid: () => t("The model fallback settings are invalid.", "代替モデルの設定が無効です。"),
  chatFallbackModelUnavailable: () =>
    t("No verified Chat fallback model is available. Check the model list or select a replacement.", "Chat で利用できる代替モデルを確認できません。一覧を確認するか、代替モデルを選択してください。"),
  agentHostFallbackModelUnavailable: () =>
    t("No verified Agent Host fallback model is available. Select an exact replacement ID from the Host list.", "Agent Host で利用できる代替モデルを確認できません。Host の一覧から正確な代替 ID を選択してください。"),
  modelFallbackMigrated: () =>
    t("Tasks with model fallback enabled now use task-level fallback settings instead of the shared chain. You can change the priority, select a replacement, or turn fallback off when editing each task.", "モデルの代替がオンの既存タスクに、共通チェーンではなくタスクごとの代替設定を適用しました。タスク編集画面で優先方針や代替モデルを変更したり、代替をオフにしたりできます。"),
  executionHistoryModelReplacement: (from: string, to: string, host: boolean) =>
    t(`${host ? "Agent Host" : "Chat"} fallback (model absent): ${from} → ${to}`, `${host ? "Agent Host" : "Chat"} の代替（元モデルが一覧にない）: ${from} → ${to}`),
  labelModelFallback: () =>
    t(
      "Fall back to another model if the selected model is unavailable",
      "選択したモデルが使えない場合は別のモデルに切り替える",
    ),
  agentHostModelBindingInvalid: () =>
    t(
      "Select a source model before setting its Agent Host ID.",
      "Agent Host ID を設定する前に、提供元のモデルを選択してください。",
    ),
  agentHostFallbackGuardInvalid: () =>
    t(
      "The Agent Host fallback guard must be on or off.",
      "Agent Host の経路切替ガードはオンまたはオフで指定してください。",
    ),
  allowOverlappingRunsInvalid: () =>
    t(
      "The per-task overlap setting must be a boolean.",
      "タスクごとの重複実行設定は真偽値で指定してください。",
    ),
  allowOverlappingRunsConfirmationEnabled: () =>
    t(
      "Overlapping automatic runs of this recurring task: allowed (default). Manual and one-time runs retain their guards.",
      "この定期タスクの自動実行の重複: 許可（既定）。手動実行と 1 回限りの実行は従来のガードを維持します。",
    ),
  allowOverlappingRunsConfirmationDisabled: () =>
    t(
      "Overlapping automatic runs of this recurring task: not allowed. Manual and one-time runs retain their guards.",
      "この定期タスクの自動実行の重複: 禁止。手動実行と 1 回限りの実行は従来のガードを維持します。",
    ),
  overlapDefaultMigrated: () =>
    t(
      "Overlapping automatic runs are now allowed by default. Recurring tasks that had no setting now allow overlap, so a run that is still going no longer makes later occurrences skip. Turn it off per task when editing if two runs must not overlap.",
      "自動実行の重複が既定で許可になりました。設定のなかった定期タスクも重複を許可するため、前回の実行が終わっていなくても次の回は実行されます。重複させたくないタスクは、編集画面でオフにしてください。",
    ),
  allowOverlappingRunsConfirmationInvalid: () =>
    t(
      "Overlapping automatic runs: invalid value; a boolean is required.",
      "自動実行の重複設定: 無効な値です。真偽値が必要です。",
    ),
  labelAgentHostModel: () =>
    t("Agent Host model ID", "Agent Host のモデル ID"),
  labelAgentHostWorkspaceMode: () =>
    t("New Agent Host session location", "新しい Agent Host セッションの実行場所"),
  agentHostWorkspaceModeDefault: () =>
    t("Previous Host behavior (no override)", "従来の Host 動作（上書きなし）"),
  agentHostWorkspaceModeReset: () =>
    t(
      "Remove the saved new-session location override.",
      "保存した新規セッションの実行場所の上書きを削除します。",
    ),
  agentHostWorkspaceModeFolder: () =>
    t("Existing folder", "既存フォルダー"),
  agentHostWorkspaceModeWorktree: () =>
    t("New Git worktree", "新しい Git worktree"),
  agentHostWorkspaceModeNote: () =>
    t(
      "Applies only to NEW Agent Host sessions. Resume keeps the original location; this choice never forces a new session. Existing folder shares uncommitted changes and local records. No override preserves previous Host behavior (normally worktree for Git). An explicit choice that cannot be honored stops without sending the prompt.",
      "新しい Agent Host セッションにのみ適用します。再開時は元の場所を維持し、この選択だけで新規セッションにはしません。既存フォルダーは未コミット変更やローカル記録を共有します。上書きなしは従来の Host 動作（Git では通常 worktree）を維持します。明示指定を適用できなければプロンプトを送信せず停止します。",
    ),
  webviewAgentHostWorkspaceModeNote: () =>
    t(
      "New sessions only; resume keeps its location. The existing folder shares uncommitted changes and local records. Default preserves previous Host behavior (normally a Git worktree). If a selected location cannot be used, execution stops.",
      "新規セッションのみに適用し、再開時は元の場所を維持します。既存フォルダーは未コミット変更とローカル記録を共有します。既定は従来の Host 動作（Git では通常 worktree）です。指定した場所を使えなければ実行を停止します。",
    ),
  agentHostWorkspaceModeInactive: () =>
    t(
      "Not applied to a bound existing chat or an actual CLI run. The saved choice is retained.",
      "既存チャットへの紐付けや実際に CLI を使う実行には適用しません。保存した選択は保持します。",
    ),
  agentHostWorkspaceModeInvalid: () =>
    t(
      "Invalid Agent Host session location. Explicitly select a location or reset to previous Host behavior; the saved value was not discarded.",
      "Agent Host セッションの実行場所が不正です。実行場所を明示的に選び直すか、従来の Host 動作に戻してください。保存値は破棄していません。",
    ),
  agentHostWorkspaceUnavailable: (detail: string) =>
    t(
      `The selected Agent Host session location could not be applied. The prompt was not sent. ${detail}`,
      `指定した Agent Host セッションの実行場所を適用できませんでした。プロンプトは送信していません。${detail}`,
    ),
  agentHostWorkspaceModeDetail: (
    mode: "folder" | "worktree",
    application: "new_session_config_confirmed" | "not_applied_resumed",
  ) =>
    application === "not_applied_resumed"
      ? t(
          `New-session location preference: ${mode}; not applied because the original session was resumed.`,
          `新規セッションの実行場所の希望: ${mode}。既存セッションを再開したため非適用です。`,
        )
      : t(
          `New-session location configuration confirmed by Host: ${mode} (not a process cwd measurement).`,
          `Host による新規セッションの実行場所の設定確認: ${mode}（プロセスの cwd の実測ではありません）。`,
        ),
  agentHostModelUnpinned: () =>
    t("Not selected", "未選択"),
  agentHostModelNote: () =>
    t(
      "For an external provider, select the exact Agent Host ID after choosing the source model. Check that they correspond: Scheduler cannot verify the match. Candidates are not selected automatically; the ID's presence in the Host catalog is checked before each Agent Host run.",
      "外部プロバイダーでは、提供元のモデルを選んだ後に正確な Agent Host ID を選択してください。両者が対応しているかは自分で確認してください。Scheduler は対応関係を検証できません。候補は自動選択されず、Agent Host での実行前に Host の一覧に ID があるか確認します。",
    ),
  agentHostModelsLoading: () =>
    t("Loading Agent Host models…", "Agent Host のモデルを取得しています…"),
  agentHostModelsLoadFailed: () =>
    t(
      "Agent Host models could not be loaded. Start the host and refresh the list.",
      "Agent Host のモデルを取得できませんでした。Host を起動して一覧を更新してください。",
    ),
  agentHostModelsEmpty: () =>
    t(
      "No Agent Host models are currently available.",
      "現在、利用できる Agent Host のモデルはありません。",
    ),
  agentHostModelsDuplicate: () =>
    t(
      "Duplicate Agent Host IDs are not selectable. Resolve the duplicate in the provider and refresh.",
      "重複する Agent Host ID は選択できません。プロバイダーの重複を解消して更新してください。",
    ),
  agentHostModelNotInCatalog: () =>
    t(
      "The selected Agent Host ID is not in the current catalog. Refresh the list, or save without selecting an ID.",
      "選択した Agent Host ID は現在の一覧にありません。一覧を更新するか、ID を選択せずに保存してください。",
    ),
  agentHostModelSavedUnverified: () =>
    t(
      "The saved Agent Host ID is not in the current catalog and will be rechecked before running.",
      "保存済みの Agent Host ID は現在の一覧にありません。実行前に再確認されます。",
    ),
  labelPreventAgentHostFallback: () =>
    t(
      "Do not switch from Agent Host to Chat automatically",
      "Agent Host から Chat へ自動で切り替えない",
    ),
  webviewPreventAgentHostFallbackNote: () =>
    t(
      "Stops instead of switching from Agent Host to Chat. Does not affect Chat, Local, remote, or CLI routes selected initially.",
      "Agent Host から Chat へ切り替えず停止します。最初から Chat、Local、リモート、CLI を選ぶ場合は対象外です。",
    ),
  agentHostModelSelectionRequired: () =>
    t(
      "Select this provider model's exact Agent Host ID from the current host catalog before running the task.",
      "タスクの実行前に、現在の Agent Host 一覧から提供元モデルの正確な ID を選択してください。",
    ),
  webviewModelFallbackNote: () =>
    t(
      "Only used if the selected model is missing from a live catalog before sending. Explicit choices take priority. Chat can rank verified providers and families automatically; Agent Host needs an explicit fallback ID. Detailed options are not carried over.",
      "送信前に元モデルが一覧にない場合だけ代替します。指定した候補を優先します。Chat は判別できる提供元・ファミリーから自動選択でき、Agent Host には代替 ID の指定が必要です。詳細設定は引き継ぎません。",
    ),
  webviewModelHarnessNote: () =>
    t(
      "The shared model is used by Chat and the Copilot CLI and supplies options for Agent Host. The Copilot harness uses Agent Host. VS Code plans to remove its legacy Local harness in February 2027, not the Chat view.",
      "共通モデルは Chat・Copilot CLI で参照し、Agent Host の詳細設定にも使います。Copilot ハーネスは Agent Host で動作します。VS Code の旧 Local ハーネスは2027年2月に削除予定です。Chat 画面は廃止対象ではありません。",
    ),
  labelUseCopilotCli: () =>
    t(
      "Run with the Copilot CLI (applies the selected model)",
      "Copilot CLI で実行する（選択したモデルを反映）",
    ),
  labelTaskTimeout: () => t("Timeout", "タイムアウト"),
  taskTimeoutInherit: () => t("Follow the settings", "設定に従う"),
  taskTimeoutOff: () => t("Off (never stop)", "オフ（停止しない）"),
  taskTimeoutOn: () => t("On (set minutes)", "オン（分数を指定）"),
  labelTaskTimeoutMinutes: () => t("Minutes (1-720)", "分数（1〜720）"),
  webviewTaskTimeoutNote: () =>
    t(
      "Applies to Agent Host and Copilot CLI runs of this task. \"Follow the settings\" uses copilotScheduler.agentHostTimeoutEnabled / cliTimeoutEnabled (off by default). Leave the minutes empty to use the configured minutes (default 180).",
      "このタスクの Agent Host と Copilot CLI の実行に適用します。「設定に従う」は copilotScheduler.agentHostTimeoutEnabled / cliTimeoutEnabled（既定はオフ）に従います。分数を空にすると設定の分数（既定 180）を使います。",
    ),
  webviewUseCopilotCliNote: () =>
    t(
      "Runs selected Copilot models in a background process; without a model the normal route is used. No chat output, attachments, custom agent, or detailed model options. Scheduler expands skills; tools require copilotScheduler.cliAllowAllTools. One-time tasks require Agent Host.",
      "選択した Copilot モデルをバックグラウンドで実行し、モデル未選択時は通常の経路を使います。チャットへの応答表示、添付、カスタムエージェント、モデルの詳細設定には非対応です。スキルは Scheduler が展開し、ツールには copilotScheduler.cliAllowAllTools が必要です。1 回限りのタスクは Agent Host が必要です。",
    ),
  webviewCopilotCliConfigured: () =>
    t(
      "Copilot CLI option selected. The actual route depends on the selected model and execution guards. To change it, open Advanced and enable copilotScheduler.showCopilotCliControls if needed.",
      "Copilot CLI オプションを選択中です。実際の経路は選択モデルと実行ガードによります。変更するには詳細設定を開き、必要に応じて copilotScheduler.showCopilotCliControls を有効にしてください。",
    ),
  copilotCliUnsupportedModel: () =>
    t(
      "Running with the Copilot CLI works only with Copilot models. Choose a Copilot model or turn off the CLI option.",
      "Copilot CLI での実行は Copilot のモデルにのみ対応しています。Copilot のモデルを選ぶか、CLI の選択をオフにしてください。",
    ),
  executionHistoryCopilotCli: (
    requested?: string,
    applied?: string,
    premiumRequests?: number,
  ) => {
    const parts = [
      requested ? `requested ${requested}` : "model not set",
      applied ? `reported ${applied}` : "model not reported",
    ];
    if (typeof premiumRequests === "number") {
      parts.push(`premium requests ${premiumRequests}`);
    }
    return t(
      `Copilot CLI: ${parts.join(", ")}`,
      `Copilot CLI: ${[
        requested ? `指定 ${requested}` : "モデル未指定",
        applied ? `報告 ${applied}` : "モデルの報告なし",
        ...(typeof premiumRequests === "number"
          ? [`プレミアムリクエスト ${premiumRequests}`]
          : []),
      ].join("、")}`,
    );
  },
  agentHostNotUsed: (detail: string) =>
    t(
      `The task was not run because it cannot run through the Agent Host (${detail}). Set copilotScheduler.executionFallback to "chat" to run it through the chat route instead.`,
      `Agent Host で実行できないため、タスクを実行していません（${detail}）。代わりにチャット経路で実行するには、copilotScheduler.executionFallback を "chat" にしてください。`,
    ),
  agentHostFallbackPrevented: (detail: string) =>
    t(
      `The task was not run because the Agent Host could not take it and chat fallback is blocked (${detail}).`,
      `Agent Host で実行できず、チャット経路への切り替えも禁止されているため、タスクを実行していません（${detail}）。`,
    ),
  agentHostFailed: (detail: string) =>
    t(
      `The Agent Host run failed.${detail ? ` ${detail}` : ""}`,
      `Agent Host での実行に失敗しました。${detail ? ` ${detail}` : ""}`,
    ),
  agentHostContextBudgetExceeded: () =>
    t(
      "The Agent Host run failed because the selected model's context budget is smaller than the session's system messages and tool definitions. Choose a model with a larger context window for this task, or reduce the enabled tools and MCP servers. The size cannot be checked before the run.",
      "選択したモデルのコンテキスト予算が、セッションのシステムメッセージとツール定義より小さいため、Agent Host での実行に失敗しました。このタスクではコンテキストの大きいモデルを選ぶか、有効なツールや MCP サーバーを減らしてください。サイズは実行前には確認できません。",
    ),
  agentHostCancelled: (detail: string) =>
    t(
      `The Agent Host turn was cancelled.${detail ? ` ${detail}` : ""}`,
      `Agent Host のターンはキャンセルされました。${detail ? ` ${detail}` : ""}`,
    ),
  agentHostTimedOut: (
    stage: "beforeDispatch" | "run",
    minutes: number | undefined,
    viaTask = false,
  ) =>
    stage === "beforeDispatch"
      ? t(
          "The message was not sent to the Agent Host in time, so the run was abandoned.",
          "メッセージが時間内に Agent Host へ送られなかったため、実行を中止しました。",
        )
      : viaTask
        ? t(
            `The run was cancelled after ${minutes ?? "?"} minutes (the task's timeout). Edit the task and set its timeout to Off to never cancel it.`,
            `実行は ${minutes ?? "?"} 分でキャンセルしました（タスクのタイムアウト）。キャンセルしない場合は、タスクを編集してタイムアウトをオフにしてください。`,
          )
        : t(
          `The run was cancelled after ${minutes ?? "?"} minutes (copilotScheduler.agentHostTimeoutMinutes). Turn off copilotScheduler.agentHostTimeoutEnabled to never cancel a run.`,
          `実行は ${minutes ?? "?"} 分でキャンセルしました（copilotScheduler.agentHostTimeoutMinutes）。キャンセルしない場合は copilotScheduler.agentHostTimeoutEnabled をオフにしてください。`,
        ),
  agentHostOutcomeUnknown: (detail: string) =>
    t(
      `The Agent Host turn outcome is unknown and it may still be running. Check Chat and history before retrying.${detail ? ` ${detail}` : ""}`,
      `Agent Host のターン結果は不明で、実行が続いている可能性があります。再実行する前に Chat と履歴を確認してください。${detail ? ` ${detail}` : ""}`,
    ),
  agentHostInputStatus: () =>
    t("Copilot needs input", "Copilot が入力待ち"),
  agentHostOpenChat: () => t("Open Copilot Chat", "Copilot Chat を開く"),
  agentHostQueueBlockedStatus: () =>
    t("Copilot queue needs attention", "Copilot のキューを確認"),
  agentHostQueueBlocked: () =>
    t(
      "A queued task may remain pending after the previous turn failed or was cancelled. Open the chat to review it; it has not been resent.",
      "先行ターンの失敗またはキャンセル後、タスクがキューに保留されたままになる場合があります。チャットを開いて確認してください。自動再送はしていません。",
    ),
  agentHostInputNeeded: (kind: import("./agentHostInputObserver").AgentHostInputKind) => {
    switch (kind) {
      case "chatInput":
        return t(
          "A Copilot chat is waiting for your answer. Open the chat to continue.",
          "Copilot チャットが回答を待っています。チャットを開いて対応してください。",
        );
      case "toolConfirmation":
        return t(
          "A Copilot chat is waiting for tool approval. Open the chat to continue.",
          "Copilot チャットがツールの承認を待っています。チャットを開いて対応してください。",
        );
      case "toolAuthentication":
        return t(
          "A Copilot chat needs authentication. Open the chat to continue.",
          "Copilot チャットで認証が必要です。チャットを開いて対応してください。",
        );
    }
  },
  agentHostModelMismatch: (requested: string, applied: string) =>
    t(
      `The Agent Host reported ${applied}, which differs from the requested ${requested}. The backend was not independently verified.`,
      `Agent Host の報告 ${applied} は指定した ${requested} と異なります。実バックエンドは独立して確認されていません。`,
    ),
  executionHistoryAgentHost: (
    requested?: string,
    applied?: string,
    fallbackReason?: string,
    verification?: import("./types").ModelReportVerification,
  ) => {
    if (fallbackReason) {
      return t(
        `Chat route (Agent Host not used): ${fallbackReason}`,
        `チャット経路で実行（Agent Host 未使用）: ${fallbackReason}`,
      );
    }
    const reportStatus =
      verification === "reported_match"
        ? t("report matches; backend unverified", "報告は一致、実バックエンドは未確認")
        : verification === "reported_mismatch"
          ? t("report differs; backend unverified", "報告は不一致、実バックエンドは未確認")
          : t("model application unverified", "モデルの適用は未確認");
    return t(
      `Agent Host: ${requested ? `requested ${requested}` : "model not set"}, ${applied ? `reported ${applied}` : "model not reported"}, ${reportStatus}`,
      `Agent Host: ${requested ? `指定 ${requested}` : "モデル未指定"}、${applied ? `報告 ${applied}` : "モデルの報告なし"}、${reportStatus}`,
    );
  },
  executionHistoryChatRoute: (
    route: "chat" | "local" | "remote",
    requested?: string,
    fallbackReason?: string,
  ) => {
    const label =
      route === "local"
        ? "Local"
        : route === "remote"
          ? t("Remote", "リモート")
          : t("Chat", "チャット");
    return t(
      `${label} route: ${requested ? `requested ${requested}, ` : ""}model application unverified${fallbackReason ? ` (Agent Host not used: ${fallbackReason})` : ""}`,
      `${label} 経路: ${requested ? `指定 ${requested}、` : ""}モデルの適用は未確認${fallbackReason ? `（Agent Host 未使用: ${fallbackReason}）` : ""}`,
    );
  },
  copilotCliNotFound: () =>
    t(
      "The Copilot CLI was not found, so the task was not run. Install it or set copilotScheduler.cliPath to the full path of the copilot executable.",
      "Copilot CLI が見つからないため、タスクを実行していません。インストールするか、copilotScheduler.cliPath に copilot 実行ファイルのフルパスを設定してください。",
    ),
  copilotCliUnsupportedOptions: () =>
    t(
      "Running with the Copilot CLI does not support attachments, detailed model options or a custom agent. Remove them or turn off the CLI option.",
      "Copilot CLI での実行は、添付ファイル、モデルの詳細オプション、カスタムエージェントに対応していません。これらを外すか、CLI の選択をオフにしてください。",
    ),
  copilotCliSkillMissing: (name: string) =>
    t(
      `The skill "/${name}" was not found, so the task was not run with the Copilot CLI.`,
      `スキル「/${name}」が見つからないため、Copilot CLI でタスクを実行していません。`,
    ),
  copilotCliFailed: (exitCode: number | null, detail: string) =>
    t(
      `The Copilot CLI run failed (exit code ${exitCode ?? "none"}).${detail ? ` ${detail}` : ""}`,
      `Copilot CLI の実行に失敗しました（終了コード ${exitCode ?? "なし"}）。${detail ? ` ${detail}` : ""}`,
    ),
  copilotCliCancelled: () =>
    t(
      "The Copilot CLI run was stopped because VS Code was closing or the extension was unloaded.",
      "VS Code の終了または拡張の停止により、Copilot CLI の実行を中断しました。",
    ),
  copilotCliTimedOut: (minutes: number, viaTask = false) =>
    viaTask
      ? t(
          `The Copilot CLI run was stopped after ${minutes} minutes (the task's timeout). Edit the task and set its timeout to Off to never stop it.`,
          `Copilot CLI の実行は ${minutes} 分で停止しました（タスクのタイムアウト）。停止しない場合は、タスクを編集してタイムアウトをオフにしてください。`,
        )
      : t(
          `The Copilot CLI run was stopped after ${minutes} minutes (copilotScheduler.cliTimeoutMinutes).`,
          `Copilot CLI の実行は ${minutes} 分で停止しました（copilotScheduler.cliTimeoutMinutes）。`,
        ),
  taskTimeoutInvalid: () =>
    t(
      "The task timeout must be inherit, off, or on with whole minutes from 1 to 720.",
      "タスクのタイムアウトは、継承・オフ・1〜720 の整数分のオンのいずれかで指定してください。",
    ),
  skillUnavailable: (name: string, reason: "notTrusted" | "missing" | "ambiguous") =>
    reason === "notTrusted"
      ? t(
          `The skill "/${name}" is in this workspace, which is not trusted, so the task was not sent. Trust the workspace to run it.`,
          `スキル「/${name}」はこのワークスペースにありますが、ワークスペースが信頼されていないため、タスクは送信していません。実行するにはワークスペースを信頼してください。`,
        )
      : reason === "ambiguous"
        ? t(
            `The skill "/${name}" exists in more than one place, so it is unclear which one would run. The task was not sent. Remove or rename the duplicates.`,
            `スキル「/${name}」が複数の場所にあり、どれが実行されるか判断できないため、タスクは送信していません。重複を削除するか名前を変更してください。`,
          )
        : t(
            `The skill "/${name}" was not found, so the task was not sent. Restore the skill or edit the task.`,
            `スキル「/${name}」が見つからないため、タスクは送信していません。スキルを戻すか、タスクを編集してください。`,
          ),
  labelSkill: () => t("Skill", "スキル"),
  placeholderSelectSkill: () => t("Insert a skill...", "スキルを挿入..."),
  labelSkillShowAll: () =>
    t("Show all skills", "すべてのスキルを表示する"),
  webviewSkillNote: () =>
    t(
      "Local lists skills from the workspace (.github/skills, .agents/skills, .claude/skills); Global lists your own skills (~/.copilot/skills, ~/.agents/skills, ~/.claude/skills). Choosing one puts /skill-name at the start of the prompt; the rest of the prompt is passed to the skill as its arguments. By default only skills that run when invoked (disable-model-invocation: true) are listed. Not used together with the auto-mode hint, which is skipped for slash commands.",
      "ローカルはワークスペースのスキル（.github/skills、.agents/skills、.claude/skills）、グローバルは個人のスキル（~/.copilot/skills、~/.agents/skills、~/.claude/skills）を一覧にします。選ぶとプロンプトの先頭に /スキル名 を挿入し、プロンプトの残りをスキルへの引数として渡します。既定では、呼び出したときだけ実行されるスキル（disable-model-invocation: true）だけを一覧にします。自律実行ヒントはスラッシュコマンドには挿入されません。",
    ),
  skillScopeWorkspace: () => t("workspace", "ワークスペース"),
  skillScopeUser: () => t("user", "ユーザー"),
  skillGroupExplicit: () =>
    t("Runs only when invoked", "呼び出したときだけ実行"),
  skillGroupAuto: () =>
    t(
      "Also used automatically by the model",
      "モデルが自動で使うこともある",
    ),
  skillKindExplicit: () =>
    t(
      "Runs only when invoked (disable-model-invocation: true)",
      "呼び出したときだけ実行（disable-model-invocation: true）",
    ),
  skillKindAuto: () =>
    t(
      "The model may also use this skill on its own",
      "モデルが自動で使うこともあるスキル",
    ),
  sessionHarnessLocalUnavailable: () =>
    t(
      "Could not start a Local chat session, so the task was not sent. This VS Code does not provide the command, or it failed. Set copilotScheduler.sessionHarness to auto to use the session type VS Code chooses.",
      "Local のチャットセッションを開始できなかったため、タスクは送信していません。この VS Code にコマンドが無いか、実行に失敗しました。VS Code が選ぶセッションの種類を使うには、copilotScheduler.sessionHarness を auto にしてください。",
    ),
  providerModelDispatchFailed: () =>
    t(
      "Could not dispatch to the selected provider model through VS Code Chat. Check sign-in, connectivity, mode support and any model-access approval dialog in Chat. No settings were dropped and no fallback model was used.",
      "選択した提供元のモデルに VS Code Chat 経由で送信できませんでした。サインイン、接続、モードへの対応と、Chat のモデルアクセス承認ダイアログを確認してください。設定の省略や別モデルへの代替は行っていません。",
    ),

  // ==================== Execution Errors ====================
  autoExecuteFailed: () =>
    t(
      "Failed to automatically execute prompt. Would you like to copy it to clipboard?",
      "プロンプトの自動実行に失敗しました。クリップボードにコピーしますか？",
    ),
  copilotNotAvailable: () =>
    t(
      "GitHub Copilot Chat is not available",
      "GitHub Copilot Chat が利用できません",
    ),

  // ==================== Webview UI ====================
  tabCreate: () => t("Create Task", "タスク作成"),
  tabEdit: () => t("Edit Task", "タスク編集"),
  tabList: () => t("Task List", "タスク一覧"),
  pageSubtitle: () =>
    t(
      "Create and manage scheduled Copilot tasks with clear execution guardrails.",
      "実行条件と安全設定を確認しながら、Copilot の定期タスクを管理します。",
    ),
  listSubtitle: () =>
    t(
      "Review task status, scope, and next runs at a glance.",
      "状態、スコープ、次回実行を一覧で確認できます。",
    ),
  sectionBasics: () => t("Basics", "基本情報"),
  sectionTarget: () => t("Target", "実行対象"),
  sectionGuardrails: () => t("Guardrails", "安全設定"),
  sectionScopeLocation: () =>
    t("Scope and new-session location", "スコープと新規セッションの実行場所"),
  summaryTotalTasks: () => t("Total tasks", "総タスク数"),
  summaryEnabledTasks: () => t("Enabled", "有効"),
  summaryPausedTasks: () => t("Paused", "停止中"),

  webviewMessageHandlingFailed: (error: string) =>
    t(
      `Failed to handle the requested action: ${error}`,
      `操作の処理に失敗しました: ${error}`,
    ),

  labelTaskName: () => t("Task Name", "タスク名"),
  labelPromptType: () => t("Prompt Type", "プロンプト種別"),
  labelPromptInline: () => t("Free Input", "自由入力"),
  labelPromptLocal: () => t("Local Skill", "ローカルスキル"),
  labelPromptGlobal: () => t("Global Skill", "グローバルスキル"),
  labelPromptLocalFile: () =>
    t("Local Prompt File", "ローカルプロンプトファイル"),
  labelPromptGlobalFile: () =>
    t("Global Prompt File", "グローバルプロンプトファイル"),
  labelPromptFile: () =>
    t("Prompt file (older format)", "プロンプトファイル（従来形式）"),
  skillListEmpty: () =>
    t("No skills found here", "この場所にスキルがありません"),
  skillOrTemplateRequired: () =>
    t(
      "Select a skill or a prompt file",
      "スキルまたはプロンプトファイルを選択してください",
    ),
  labelPrompt: () => t("Prompt", "プロンプト"),
  labelSchedule: () => t("Schedule", "スケジュール"),
  labelCronExpression: () => t("Cron Expression", "Cron式"),
  labelRunOnceAt: () => t("Run once at", "一度だけ実行する日時"),
  labelAfterRun: () => t("After running", "実行後の処理"),
  labelAfterRunDisable: () => t("Disable task", "タスクを無効化"),
  labelAfterRunDelete: () =>
    t("Delete task (keep history)", "タスクを削除（履歴は保持）"),
  labelPreset: () => t("Preset", "プリセット"),
  labelCustom: () => t("Custom", "カスタム"),
  labelAdvanced: () => t("Advanced", "詳細設定"),
  labelFrequency: () => t("Frequency", "頻度"),
  labelFrequencyMinute: () => t("Every X minutes", "X分ごと"),
  labelFrequencyHourly: () => t("Hourly", "毎時"),
  labelFrequencyDaily: () => t("Daily", "毎日"),
  labelFrequencyWeekly: () => t("Weekly", "毎週"),
  labelFrequencyMonthly: () => t("Monthly", "毎月"),
  labelSelectDays: () => t("Select days", "曜日を選択"),
  labelSelectTime: () => t("Time", "時刻"),
  labelSelectHour: () => t("Hour", "時"),
  labelSelectMinute: () => t("Minute", "分"),
  labelSelectDay: () => t("Day of month", "日"),
  labelInterval: () => t("Interval", "間隔"),
  labelAgent: () => t("Agent", "Agent"),
  labelAgentNote: () =>
    t(
      "When no agent is selected, the prompt's `agent:` setting is used if present; otherwise the default behavior is used. Only user-invocable agents are listed. Agents with `user-invocable: false` in their frontmatter are hidden.",
      "Agentを指定しない場合、プロンプトに `agent:` の指定があればそれを使い、なければ既定の動作になります。直接呼び出せるエージェントのみ表示します。フロントマターで `user-invocable: false` のエージェントは非表示です。",
    ),
  labelModel: () => t("Model", "モデル"),
  labelDynamicModelOptions: () =>
    t("Dynamic Model Options (Experimental)", "動的モデル設定（試験的）"),
  modelOptionsEnableInstructions: () =>
    t(
      "Detailed options need a one-time setup and a full VS Code restart; reloading the window is not enough. Add Automatically does the setup.",
      "詳細設定には初回のみ設定と VS Code の完全な再起動が必要です（ウィンドウの再読み込みでは反映されません）。「自動で追加する」で設定できます。",
    ),
  modelOptionsDeclarationMissing: () =>
    t(
      "This extension build does not declare the required System API. Changing runtime arguments alone cannot enable detailed options in this build.",
      "この配布版には必要な System API の宣言がありません。起動設定の変更だけでは、この版の詳細設定を有効化できません。",
    ),
  modelOptionsHostUnsupported: () =>
    t(
      "This host does not support detailed model execution. VS Code 1.141 or later with the required provider API is needed; changing runtime arguments alone is not enough.",
      "この環境はモデルの詳細設定を使った実行に対応していません。VS Code 1.141 以降と対応する提供元 API が必要で、起動設定の変更だけでは利用できません。",
    ),
  actionOpenModelRuntimeArguments: () =>
    t("Open Runtime Arguments", "起動設定を開く"),
  actionApplyModelRuntimeArguments: () =>
    t("Add Automatically", "自動で追加する"),
  actionConfirmRuntimeArguments: () => t("Add", "追加する"),
  actionLearnMoreRuntimeArguments: () => t("Learn more", "詳しくはこちら"),
  runtimeArgumentsConfirm: (target: string) =>
    t(
      `Add Scheduler to "enable-proposed-api" in ${target}? Existing entries and comments are kept; the file is created if missing. A full VS Code restart is required afterward.`,
      `${target} の "enable-proposed-api" に Scheduler を追加します。既存の項目とコメントは維持し、ファイルがなければ作成します。追加後は VS Code の完全再起動が必要です。`,
    ),
  runtimeArgumentsApplied: () =>
    t(
      "Added Scheduler to enable-proposed-api. Fully quit and restart VS Code to apply it; reloading the window is not enough. Model-access approval is separate.",
      "enable-proposed-api に Scheduler を追加しました。反映するには VS Code を完全に終了して再起動してください（ウィンドウの再読み込みでは反映されません）。モデルへのアクセス承認は別途必要です。",
    ),
  runtimeArgumentsAlreadyEnabled: () =>
    t(
      "Scheduler is already listed in enable-proposed-api. If detailed options are still unavailable, fully quit and restart VS Code.",
      "enable-proposed-api には既に Scheduler が登録されています。詳細設定がまだ使えない場合は、VS Code を完全に終了して再起動してください（ウィンドウの再読み込みでは反映されません）。",
    ),
  runtimeArgumentsAutoFailed: () =>
    t(
      "Could not update the runtime arguments file automatically, and nothing was changed. Use Open Runtime Arguments and add the entry manually.",
      "起動設定ファイルを自動で更新できませんでした。変更は行っていません。「起動設定を開く」から手動で追加してください。",
    ),
  actionOpenPreviewRelease: () =>
    t("Try detailed options in Pre-release", "詳細設定を試す：プレリリース版"),
  actionOpenStableRelease: () =>
    t("Return to the Stable version", "安定版に戻す"),
  modelRuntimeArgumentsUnavailable: () =>
    t(
      "Could not open runtime arguments. Use Preferences: Configure Runtime Arguments from the Command Palette on desktop VS Code.",
      "起動設定を開けませんでした。デスクトップ版 VS Code のコマンドパレットで Preferences: Configure Runtime Arguments を実行してください。",
    ),
  labelInheritModelOptions: () =>
    t("Use current shared Chat settings", "現在の共有 Chat 設定を継承"),
  labelDynamicModelOptionsBlocked: () =>
    t(
      "Detailed inputs need VS Code 1.141 or later, compatible provider APIs and Scheduler's languageModelSystem permission. Without them, saved overrides stay read-only and are not cleared automatically; choose inherit to clear them.",
      "詳細入力には VS Code 1.141 以降、対応する提供元 API、Scheduler の languageModelSystem 許可が必要です。満たさない場合、保存済みの個別設定は読み取り専用のまま保持され、自動では解除されません。解除するには共有設定の継承を選んでください。",
    ),
  labelInvalidModelConfiguration: () =>
    t(
      "Saved model options are invalid or use an unsupported format. Values are retained; explicitly inherit shared settings to repair them.",
      "保存したモデル設定が不正か未対応の形式です。値は保持します。修復する場合は共有設定の継承を明示的に選んでください。",
    ),
  actionInheritModelConfiguration: () =>
    t("Use inherited model settings", "共有モデル設定を継承する"),
  labelModelSchemaUnavailable: () =>
    t("Model option schema unavailable", "モデル設定スキーマを取得できません"),
  labelModelVariant: () => t("Thinking Effort", "思考の負荷"),
  labelModelVariantDefault: () => t("Default", "既定"),
  labelModelShowAll: () =>
    t(
      "Show additional discovered models/providers",
      "追加で見つかったモデル/プロバイダーも表示する",
    ),
  labelModelNote: () =>
    t(
      "Experimental: Copilot Scheduler tries to mirror Copilot Chat's thinking effort options.",
      "試験的: Copilot Scheduler は Copilot Chat の思考の負荷候補をできるだけ再現します。",
    ),
  labelModelExperimentalNote: () =>
    t(
      "If it fails, choose Default.",
      "失敗するときは「既定」を選んでください。",
    ),
  labelModelVariantNote: () =>
    t(
      "Available choices vary by model. The effort is written to Copilot Chat's settings, but Copilot Chat decides how it applies — Claude models may keep their own adaptive thinking.",
      "選べる負荷はモデルごとに異なります。設定は Copilot Chat に書き込まれますが、実際の適用は Copilot Chat 側が決めます。Claude 系モデルは独自の adaptive thinking を優先することがあります。",
    ),
  labelModelDefaultOnlyNote: () =>
    t(
      "This model currently exposes only the Default variant in the current VS Code session.",
      "このモデルは現在の VS Code セッションでは既定バリアントのみ公開されています。",
    ),
  labelModelUnavailableNote: () =>
    t(
      "The saved model is not in the current list and will be kept until you choose another model.",
      "保存済みのモデルは現在の一覧にないため、別のモデルを選択するまで保持されます。",
    ),
  labelModelUnavailableSuffix: () =>
    t("(saved, unavailable)", "（保存済み・現在利用不可）"),
  labelScope: () => t("Scope", "スコープ"),
  labelTaskScope: () => t("Task scope", "タスクのスコープ"),
  labelScopeGlobal: () =>
    t("Global (All Workspaces)", "グローバル（全ワークスペース）"),
  labelScopeWorkspace: () => t("Workspace Only", "ワークスペースのみ"),
  labelEnabled: () => t("Enabled", "有効"),
  labelDisabled: () => t("Disabled", "無効"),
  labelStatus: () => t("Status", "ステータス"),
  labelNextRun: () => t("Next Run", "次回実行"),
  labelLastRun: () => t("Last Run", "前回実行"),
  labelNever: () => t("Never", "なし"),
  labelRunFirstInOneMinute: () =>
    t("Run first execution in 3 minutes", "3分後に初回実行する"),
  labelAutoMode: () => t("Auto Mode Hint", "オートモードヒント"),
  labelChatSession: () => t("Chat Session", "チャットセッション"),
  labelChatSessionDefault: () => t("Use setting default", "設定の既定値を使う"),
  labelChatSessionNew: () => t("New session", "新しいセッション"),
  labelChatSessionContinue: () => t("Continue session", "継続セッション"),
  labelTargetChat: () => t("Existing Copilot chat", "既存の Copilot チャット"),
  labelTargetChatDefault: () =>
    t("Use the configured chat behavior", "設定済みのチャット動作を使う"),
  targetChatLoadNote: () =>
    t(
      "Refresh to choose a running Copilot chat. A bound task is queued without interrupting an active turn.",
      "実行中の Copilot チャットを選ぶには更新してください。紐付けたタスクは実行中のターンに割り込まず、キューに追加されます。",
    ),
  targetChatLoading: () => t("Loading chats…", "チャットを読み込み中…"),
  targetChatLoadFailed: () =>
    t(
      "Could not load Agent Host chats. Ensure VS Code Agent Host is running, then refresh.",
      "Agent Host のチャットを読み込めません。VS Code の Agent Host を起動してから更新してください。",
    ),
  targetChatUnavailable: () =>
    t(
      "The selected Copilot chat is no longer available.",
      "選択した Copilot チャットは利用できなくなりました。",
    ),
  labelJitterSeconds: () =>
    t("Jitter (max seconds, 0=off)", "ジッター(最大秒数, 0=無効)"),
  labelMaxExecutionsPerDay: () =>
    t("Task Max Runs/Day (0=unlimited)", "タスク上限/日（0=無制限）"),
  labelAllowOverlappingRuns: () =>
    t(
      "Allow overlapping automatic runs",
      "自動実行の重複を許可する",
    ),
  webviewAllowOverlappingRunsNote: () =>
    t(
      "Recurring automatic runs may overlap and edit the same files; turn this off if two runs must not run together. Manual and one-time guards remain. Runs in the same chat queue.",
      "定期自動実行が重複し、同じファイルを編集する場合があります。同時に動かしたくない場合はオフにしてください。手動実行と 1 回限りの実行のガードは維持します。同じチャットの実行はキュー待ちになります。",
    ),
  labelAllowedTimeWindow: () => t("Allowed Time Window", "実行許可時間帯"),
  labelAllowedTimeWindowEnabled: () =>
    t("Limit execution to a time window", "実行時間帯を制限する"),
  labelAllowedTimeStart: () => t("Start (HH:mm)", "開始（HH:mm）"),
  labelAllowedTimeEnd: () => t("End (HH:mm)", "終了（HH:mm）"),
  webviewAutoModeNote: () =>
    t(
      "Adds an instruction to the prompt, except for slash commands. This is not native Autopilot.",
      "プロンプトに指示を追加します（スラッシュコマンドを除く）。ネイティブの Autopilot ではありません。",
    ),
  webviewChatSessionNote: (modeLabel: string) =>
    t(
      `Leave this at default to use the setting value. Current setting: ${modeLabel}.`,
      `既定のままなら設定値を使います。現在の設定: ${modeLabel}。`,
    ),
  webviewJitterNote: () =>
    t(
      "0 disables jitter. Adds a random delay between 0 and the specified seconds before execution.",
      "0で無効。値を入れると0〜その秒数でランダム遅延します。",
    ),
  webviewMaxExecutionsPerDayNote: () =>
    t(
      "Per-task daily execution cap. 0 means unlimited for this task.",
      "タスクごとの1日上限。0 はこのタスクを無制限にします。",
    ),
  webviewAllowedTimeWindowNote: () =>
    t(
      "Off means all day. Turn this on to run only during the selected local time range.",
      "オフなら終日実行可能です。オンにすると選択したローカル時刻範囲内のみ実行します。",
    ),

  // Friendly cron builder / day labels
  daySun: () => t("Sun", "日"),
  dayMon: () => t("Mon", "月"),
  dayTue: () => t("Tue", "火"),
  dayWed: () => t("Wed", "水"),
  dayThu: () => t("Thu", "木"),
  dayFri: () => t("Fri", "金"),
  daySat: () => t("Sat", "土"),
  labelFriendlyBuilder: () => t("Friendly cron builder", "かんたんCron"),
  labelFriendlyGenerate: () => t("Generate", "生成する"),
  labelFriendlyPreview: () => t("Preview", "プレビュー"),
  labelFriendlyFallback: () =>
    t("Preview unavailable for this expression", "このCronの説明はありません"),
  labelFriendlySelect: () => t("Select frequency", "頻度を選択"),
  labelEveryNMinutes: () => t("Every interval", "指定間隔ごと"),
  labelHourlyAtMinute: () => t("Hourly at minute", "毎時 指定分"),
  labelDailyAtTime: () => t("Daily at time", "毎日 時刻"),
  labelWeeklyAtTime: () => t("Weekly at day/time", "毎週 曜日+時刻"),
  labelMonthlyAtTime: () => t("Monthly on day/time", "毎月 日付+時刻"),
  labelMinute: () => t("Minute", "分"),
  labelHour: () => t("Hour", "時"),
  labelDayOfMonth: () => t("Day of month", "実行日"),
  labelDayOfWeek: () => t("Day of week", "曜日"),
  labelOpenInGuru: () => t("Open in crontab.guru", "crontab.guruを開く"),
  labelUnsupportedInterval: () =>
    t(
      "This interval cannot be represented exactly with standard cron.",
      "この間隔は標準Cronでは厳密に表現できません。",
    ),

  // Cron preview templates (used in media/schedulerWebview.js)
  cronPreviewEveryNMinutes: () => t("Every {n} minutes", "{n}分ごと"),
  cronPreviewEveryHour: () => t("Every hour", "1時間ごと"),
  cronPreviewEveryNHours: () => t("Every {n} hours", "{n}時間ごと"),
  cronPreviewMultipleExpressions: () =>
    t("Multiple cron expressions", "複数のCron式"),
  cronPreviewHourlyAtMinute: () => t("Hourly at minute {m}", "毎時 {m}分"),
  cronPreviewDailyAt: () => t("Daily at {t}", "毎日 {t}"),
  cronPreviewWeekdaysAt: () => t("Weekdays at {t}", "平日 {t}"),
  cronPreviewWeeklyOnAt: () => t("Weekly on {d} at {t}", "毎週 {d} {t}"),
  cronPreviewMonthlyOnAt: () =>
    t("Monthly on day {dom} at {t}", "毎月{dom}日 {t}"),
  cronPreviewCustom: () => t("Custom cron", "カスタムCron"),

  placeholderTaskName: () => t("Enter task name...", "タスク名を入力..."),
  placeholderPrompt: () =>
    t(
      "Enter prompt to send to Copilot...",
      "Copilotに送信するプロンプトを入力...",
    ),
  placeholderCron: () => t("e.g., 0 9 * * 1-5", "例: 0 9 * * 1-5"),

  // ==================== TreeView ====================
  treeGroupGlobal: () => t("🌐 Global", "🌐 グローバル"),
  treeGroupWorkspace: () => t("📁 Workspace", "📁 ワークスペース"),
  treeGroupThisWorkspace: () => t("🏠 This workspace", "🏠 このワークスペース"),
  treeGroupOtherWorkspace: () =>
    t("📎 Other workspaces", "📎 他のワークスペース"),
  treeNoTasks: () => t("No tasks", "タスクなし"),

  // ==================== Version Info ====================
  versionInfo: (version: string) =>
    t(`Copilot Scheduler v${version}`, `Copilot Scheduler v${version}`),
  reloadAfterUpdate: (version: string) =>
    t(
      `Copilot Scheduler has been updated to v${version}. Reload to activate the new version.`,
      `Copilot Scheduler が v${version} に更新されました。新しいバージョンを有効にするにはリロードしてください。`,
    ),
  reloadNow: () => t("Reload Now", "今すぐリロード"),

  // ==================== Date/Time ====================
  formatDateTime: (date: Date) => {
    const options: Intl.DateTimeFormatOptions = {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    };
    return date.toLocaleString(isJapanese() ? "ja-JP" : "en-US", options);
  },

  // ==================== Cron Descriptions ====================
  cronNextRun: (date: Date) =>
    t(
      `Next run: ${messages.formatDateTime(date)}`,
      `次回実行: ${messages.formatDateTime(date)}`,
    ),
  cronInvalid: () => t("Invalid cron expression", "無効なcron式"),

  // ==================== Prompt Templates ====================
  noTemplatesFound: () =>
    t("No prompt templates found", "プロンプトテンプレートが見つかりません"),
  templateLoadError: () =>
    t("Failed to load template", "テンプレートの読み込みに失敗しました"),

  // ==================== Workspace ====================
  noWorkspaceOpen: () =>
    t("No workspace is open", "ワークスペースが開かれていません"),
  moveOnlyWorkspaceTasks: () =>
    t(
      "Only workspace-scoped tasks can be moved",
      "移動できるのはワークスペーススコープのタスクのみです",
    ),
  // ==================== Tooltip ====================
  tooltipWorkspaceTarget: () => t("Target Workspace", "対象ワークスペース"),
  tooltipNotSet: () => t("(not set)", "(未設定)"),
  tooltipAppliesHere: () => t("Applies here", "このワークスペース"),

  // ==================== Safety / Rate Limiting ====================
  dailyLimitReached: (limit: number) =>
    t(
      `Daily execution limit (${limit}) reached. No more automatic executions today. You can increase this limit in settings.`,
      `1日の実行回数上限（${limit}回）に達しました。本日はこれ以上の自動実行は行われません。設定で上限を変更できます。`,
    ),
  jitterApplied: (seconds: number) =>
    t(
      `Applying ${seconds}s random delay to reduce detection risk...`,
      `検出リスク軽減のため ${seconds}秒のランダム遅延を適用中...`,
    ),
  minimumIntervalWarning: () =>
    t(
      "Cron intervals shorter than 30 minutes may increase the risk of being flagged by GitHub's abuse-detection system.",
      "30分未満のcron間隔は、GitHubの不正検出システムに検出されるリスクが高まる可能性があります。",
    ),
  disclaimerTitle: () => t("⚠️ Important Notice", "⚠️ 重要なお知らせ"),
  disclaimerMessage: () =>
    t(
      "This extension automates Copilot Chat interactions via scheduled prompts. GitHub's Acceptable Use Policies prohibit 'excessive automated bulk activity' and 'scripted interactions' with Copilot. Using this extension may violate GitHub's Terms of Service and could result in your Copilot access being restricted or your account being suspended. Use at your own risk.",
      "この拡張機能は、スケジュールされたプロンプトによりCopilot Chatの操作を自動化します。GitHubの利用規約（Acceptable Use Policies）は「過度な自動化された一括活動」および「スクリプトによるCopilotとのやり取り」を禁止しています。この拡張機能の使用はGitHubの利用規約に違反する可能性があり、Copilotへのアクセス制限やアカウント停止につながる恐れがあります。ご利用は自己責任でお願いします。",
    ),
  disclaimerAccept: () => t("I understand the risks", "リスクを理解しました"),
  disclaimerDecline: () => t("Cancel", "キャンセル"),
  disclaimerDeclinedTaskCanceled: (name: string) =>
    t(
      `Risk notice was canceled. Task "${name}" was not created.`,
      `リスク通知がキャンセルされたため「${name}」は作成されませんでした。`,
    ),
  disclaimerDeclinedTaskDisabled: (name: string) =>
    t(
      `Risk notice was canceled. "${name}" remains disabled.`,
      `リスク通知がキャンセルされたため「${name}」は無効のままです。`,
    ),
  unlimitedDailyWarning: () =>
    t(
      "⚠️ Daily execution limit is set to unlimited (0). Excessive automated usage may result in API rate-limiting or account restrictions by the provider. Use at your own risk.",
      "⚠️ 1日の実行回数上限が無制限（0）に設定されています。過度な自動利用はAPIプロバイダーによるレート制限やアカウント制限の原因となる可能性があります。自己責任でご利用ください。",
    ),
};

/**
 * Cron presets with localized names
 */
export function getCronPresets(): CronPreset[] {
  return [
    {
      id: "every-3min",
      name: t("Every 3 Minutes", "3分ごと"),
      expression: "*/3 * * * *",
      description: t("Every 3 minutes", "3分ごと"),
    },
    {
      id: "every-5min",
      name: t("Every 5 Minutes", "5分ごと"),
      expression: "*/5 * * * *",
      description: t("Every 5 minutes", "5分ごと"),
    },
    {
      id: "every-10min",
      name: t("Every 10 Minutes", "10分ごと"),
      expression: "*/10 * * * *",
      description: t("Every 10 minutes", "10分ごと"),
    },
    {
      id: "every-15min",
      name: t("Every 15 Minutes", "15分ごと"),
      expression: "*/15 * * * *",
      description: t("Every 15 minutes", "15分ごと"),
    },
    {
      id: "every-30min",
      name: t("Every 30 Minutes", "30分ごと"),
      expression: "*/30 * * * *",
      description: t("Every 30 minutes", "30分ごと"),
    },
    {
      id: "hourly",
      name: t("Hourly", "毎時"),
      expression: "0 * * * *",
      description: t("Every hour at minute 0", "毎時0分"),
    },
    {
      id: "daily-9am",
      name: t("Daily 9:00 AM", "毎日 9:00"),
      expression: "0 9 * * *",
      description: t("Every day at 9:00 AM", "毎日9時"),
    },
    {
      id: "daily-12pm",
      name: t("Daily 12:00 PM", "毎日 12:00"),
      expression: "0 12 * * *",
      description: t("Every day at 12:00 PM", "毎日12時"),
    },
    {
      id: "daily-6pm",
      name: t("Daily 6:00 PM", "毎日 18:00"),
      expression: "0 18 * * *",
      description: t("Every day at 6:00 PM", "毎日18時"),
    },
    {
      id: "weekday-9am",
      name: t("Weekdays 9:00 AM", "平日 9:00"),
      expression: "0 9 * * 1-5",
      description: t("Monday to Friday at 9:00 AM", "月曜〜金曜の9時"),
    },
    {
      id: "weekday-6pm",
      name: t("Weekdays 6:00 PM", "平日 18:00"),
      expression: "0 18 * * 1-5",
      description: t("Monday to Friday at 6:00 PM", "月曜〜金曜の18時"),
    },
    {
      id: "weekly-monday",
      name: t("Every Monday 9:00 AM", "毎週月曜 9:00"),
      expression: "0 9 * * 1",
      description: t("Every Monday at 9:00 AM", "毎週月曜日の9時"),
    },
    {
      id: "weekly-friday",
      name: t("Every Friday 6:00 PM", "毎週金曜 18:00"),
      expression: "0 18 * * 5",
      description: t("Every Friday at 6:00 PM", "毎週金曜日の18時"),
    },
    {
      id: "monthly-1st",
      name: t("1st of Month 9:00 AM", "毎月1日 9:00"),
      expression: "0 9 1 * *",
      description: t("1st day of every month at 9:00 AM", "毎月1日の9時"),
    },
  ];
}

/**
 * Format cron expression for display
 */
export function formatCronForDisplay(expression: string): string {
  const fallback = messages.cronPreviewCustom();
  const expr = String(expression || "").trim();
  if (!expr) return fallback;

  const strictIntervalSummary = getStrictIntervalSummary(expr);
  if (strictIntervalSummary) return strictIntervalSummary;

  const lines = splitCronLines(expr);
  if (lines.length > 1) {
    return messages.cronPreviewMultipleExpressions();
  }

  const parts = expr.split(/\s+/);
  if (parts.length !== 5) return fallback;

  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts;
  const isNumber = (value: string): boolean => /^\d+$/.test(value);
  const dayOfWeekLower = dayOfWeek.toLowerCase();
  const isWeekdays = dayOfWeekLower === "1-5" || dayOfWeekLower === "mon-fri";
  const everyNMinutes = /^\*\/(\d+)$/.exec(minute);

  if (
    everyNMinutes &&
    hour === "*" &&
    dayOfMonth === "*" &&
    month === "*" &&
    dayOfWeek === "*"
  ) {
    return messages.cronPreviewEveryNMinutes().replace("{n}", everyNMinutes[1]);
  }

  if (
    isNumber(minute) &&
    hour === "*" &&
    dayOfMonth === "*" &&
    month === "*" &&
    dayOfWeek === "*"
  ) {
    return messages.cronPreviewHourlyAtMinute().replace("{m}", minute);
  }

  if (
    isNumber(minute) &&
    isNumber(hour) &&
    dayOfMonth === "*" &&
    month === "*" &&
    dayOfWeek === "*"
  ) {
    return messages
      .cronPreviewDailyAt()
      .replace("{t}", formatCronDisplayTime(hour, minute));
  }

  if (
    isNumber(minute) &&
    isNumber(hour) &&
    dayOfMonth === "*" &&
    month === "*" &&
    isWeekdays
  ) {
    return messages
      .cronPreviewWeekdaysAt()
      .replace("{t}", formatCronDisplayTime(hour, minute));
  }

  const normalizedDayOfWeek = normalizeDayOfWeek(dayOfWeek);
  if (
    isNumber(minute) &&
    isNumber(hour) &&
    dayOfMonth === "*" &&
    month === "*" &&
    normalizedDayOfWeek !== undefined
  ) {
    return messages
      .cronPreviewWeeklyOnAt()
      .replace("{d}", getDayOfWeekLabel(normalizedDayOfWeek))
      .replace("{t}", formatCronDisplayTime(hour, minute));
  }

  if (
    isNumber(minute) &&
    isNumber(hour) &&
    isNumber(dayOfMonth) &&
    month === "*" &&
    dayOfWeek === "*"
  ) {
    return messages
      .cronPreviewMonthlyOnAt()
      .replace("{dom}", dayOfMonth)
      .replace("{t}", formatCronDisplayTime(hour, minute));
  }

  return fallback;
}

const FRIENDLY_INTERVAL_MINUTES = [
  1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 15, 16, 18, 20, 24, 30, 32, 36, 40, 45, 48,
  60, 72, 80, 90, 96, 120, 180, 240, 360, 480, 720, 1440,
];

function splitCronLines(expression: string): string[] {
  return String(expression || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function normalizeCronExpressionForCompare(expression: string): string {
  return splitCronLines(expression).join("\n");
}

function getStrictIntervalSummary(expression: string): string {
  const normalized = normalizeCronExpressionForCompare(expression);
  for (const minutes of FRIENDLY_INTERVAL_MINUTES) {
    if (
      normalizeCronExpressionForCompare(buildStrictIntervalCron(minutes)) ===
      normalized
    ) {
      return formatIntervalLabel(minutes);
    }
  }
  return "";
}

function formatIntervalLabel(totalMinutes: number): string {
  if (totalMinutes % 60 === 0) {
    if (totalMinutes === 60) return messages.cronPreviewEveryHour();
    return messages
      .cronPreviewEveryNHours()
      .replace("{n}", String(totalMinutes / 60));
  }
  return messages
    .cronPreviewEveryNMinutes()
    .replace("{n}", String(totalMinutes));
}

function buildStrictIntervalCron(totalMinutes: number): string {
  const minutes = Number(totalMinutes);
  if (!Number.isFinite(minutes) || Math.floor(minutes) !== minutes) return "";
  if (minutes <= 0 || minutes > 1440) return "";

  if (minutes < 60 && 60 % minutes === 0) {
    return `*/${minutes} * * * *`;
  }
  if (minutes === 60) {
    return "0 * * * *";
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    if (24 % hours === 0) {
      return `0 */${hours} * * *`;
    }
  }
  if (1440 % minutes !== 0) {
    return "";
  }

  const minutesToHours = new Map<number, number[]>();
  for (let minuteOfDay = 0; minuteOfDay < 1440; minuteOfDay += minutes) {
    const hour = Math.floor(minuteOfDay / 60);
    const minute = minuteOfDay % 60;
    const hours = minutesToHours.get(minute) ?? [];
    hours.push(hour);
    minutesToHours.set(minute, hours);
  }

  const groups = new Map<string, { minutes: number[]; hours: number[] }>();
  for (const [minute, hours] of [...minutesToHours.entries()].sort(
    ([a], [b]) => a - b,
  )) {
    const key = hours.join(",");
    const group = groups.get(key) ?? { minutes: [], hours };
    group.minutes.push(minute);
    groups.set(key, group);
  }

  return [...groups.values()]
    .map((group) => `${group.minutes.join(",")} ${group.hours.join(",")} * * *`)
    .join("\n");
}

function formatCronDisplayTime(hour: string, minute: string): string {
  return `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
}

function normalizeDayOfWeek(value: string): number | undefined {
  const lower = value.toLowerCase();
  const names: Record<string, number> = {
    sun: 0,
    mon: 1,
    tue: 2,
    wed: 3,
    thu: 4,
    fri: 5,
    sat: 6,
  };
  if (Object.prototype.hasOwnProperty.call(names, lower)) {
    return names[lower];
  }
  if (!/^\d+$/.test(value)) return undefined;
  const numeric = Number(value);
  if (numeric === 7) return 0;
  return numeric >= 0 && numeric <= 6 ? numeric : undefined;
}

function getDayOfWeekLabel(value: number): string {
  return [
    messages.daySun(),
    messages.dayMon(),
    messages.dayTue(),
    messages.dayWed(),
    messages.dayThu(),
    messages.dayFri(),
    messages.daySat(),
  ][value];
}
