import * as vscode from "vscode";

import type { ScheduleManager } from "../scheduleManager";
import {
  createLmToolMutationClient,
  type AgentHostModelCatalogLoader,
  type ModelSelectionResolver,
  type TargetChatBindingResolver,
} from "../taskMutationService";
import { createSchedulerManageTool } from "./tools/manage";
import {
  createSchedulerQueryTool,
  type SchedulerCatalogProvider,
} from "./tools/query";
import type { ManualTaskRunner } from "./tools/runTask";
import type { AgentHostClientToolProvider } from "../agentHostClientTools";
import { createAgentHostSchedulerTools } from "./agentHostSchedulerTools";

/**
 * Optional collaborators are injected so this module stays independent of the
 * `CopilotExecutor` dependency graph and remains easy to fake in tests.
 */
export interface LmToolsRegistrationOptions {
  catalogProvider?: SchedulerCatalogProvider;
  resolveModelSelection?: ModelSelectionResolver;
  loadAgentHostModels?: AgentHostModelCatalogLoader;
  resolveTargetChatBinding?: TargetChatBindingResolver;
  runTask?: ManualTaskRunner;
}

export interface LmToolsHandle {
  /** A fresh, restricted tool set for one scheduled Agent Host run. */
  createAgentHostTools(scope: {
    /** Folder of the task that runs; tasks it creates must belong to the same folder. */
    workspacePath?: string;
  }): AgentHostClientToolProvider;
}

/**
 * Register all Copilot Scheduler language-model tools.
 *
 * The write tools are gated at invocation time via workspace trust and the
 * `copilotScheduler.lmTools.enableWriteTools` setting (both checked in each
 * tool's `invoke`). Registration itself is unconditional so the tools appear
 * in the Copilot Chat tool picker even when writes are currently disabled –
 * that matches VS Code's expectations and lets the tool return an actionable
 * error to the LLM rather than being invisible.
 */
export function registerLmTools(
  context: vscode.ExtensionContext,
  scheduleManager: ScheduleManager,
  options: LmToolsRegistrationOptions = {},
): LmToolsHandle {
  const mutationClient = createLmToolMutationClient({
    scheduleManager,
    resolveModelSelection: options.resolveModelSelection,
    loadAgentHostModels: options.loadAgentHostModels,
    resolveTargetChatBinding: options.resolveTargetChatBinding,
  });

  const queryTool = createSchedulerQueryTool(
    scheduleManager,
    options.catalogProvider,
  );
  const manageTool = createSchedulerManageTool(
    scheduleManager,
    mutationClient,
    options.runTask ??
      (async () => ({ ok: false, reason: "executorUnavailable" })),
  );
  const disposables: vscode.Disposable[] = [
    vscode.lm.registerTool("scheduler_query", queryTool),
    vscode.lm.registerTool("scheduler_manage", manageTool),
  ];

  context.subscriptions.push(...disposables);

  return {
    createAgentHostTools: (scope) =>
      createAgentHostSchedulerTools({
        query: queryTool,
        manage: manageTool,
        manifestTools: context.extension?.packageJSON?.contributes
          ?.languageModelTools,
        listTaskIds: () => scheduleManager.getAllTasks().map((task) => task.id),
        workspacePath: scope.workspacePath,
        currentWorkspacePath: () => scheduleManager.getPreferredWorkspaceRootPath(),
      }),
  };
}
