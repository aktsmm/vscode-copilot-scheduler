import * as path from "path";
import * as vscode from "vscode";

import type {
  AgentHostClientToolDefinition,
  AgentHostClientToolProvider,
  AgentHostClientToolResult,
} from "../agentHostClientTools";

/** A scheduled run may create at most this many tasks. */
export const MAX_AGENT_HOST_CREATED_TASKS = 3;

const QUERY_KINDS = [
  "list",
  "get",
  "history",
  "preview_cron",
  "list_models",
  "list_agent_host_models",
  "list_agents",
  "list_skills",
];

/** Task fields the run may not set: children are one-time, in this workspace, and start a new chat. */
const REMOVED_TASK_FIELDS = [
  "cronExpression",
  "afterRun",
  "scope",
  "targetChatId",
  "chatSession",
];

export interface AgentHostSchedulerToolDeps {
  query: vscode.LanguageModelTool<unknown>;
  manage: vscode.LanguageModelTool<unknown>;
  /** The `languageModelTools` entries of this extension's manifest. */
  manifestTools?: ReadonlyArray<{ name?: string; inputSchema?: unknown }>;
  /** Ids of every saved task, to see whether a failed creation saved one anyway. */
  listTaskIds: () => readonly string[];
  /** Folder of the task that runs; omitted when the task is not tied to one. */
  workspacePath?: string;
  /** Folder a task created now would belong to. */
  currentWorkspacePath?: () => string | undefined;
}

function samePath(a: string, b: string): boolean {
  const normalize = (value: string) => {
    const resolved = path.resolve(value).replace(/[\\/]+$/u, "");
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  return normalize(a) === normalize(b);
}

type Schema = {
  type: "object";
  properties?: Record<string, object>;
  required?: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function manifestSchema(
  deps: AgentHostSchedulerToolDeps,
  name: string,
): Record<string, unknown> | undefined {
  const entry = deps.manifestTools?.find((tool) => tool.name === name);
  return isRecord(entry?.inputSchema)
    ? (JSON.parse(JSON.stringify(entry.inputSchema)) as Record<string, unknown>)
    : undefined;
}

function buildQueryDefinition(
  deps: AgentHostSchedulerToolDeps,
): AgentHostClientToolDefinition {
  const schema = manifestSchema(deps, "scheduler_query") ?? {
    type: "object",
    properties: { kind: { type: "string" } },
    required: ["kind"],
  };
  const properties = isRecord(schema.properties) ? schema.properties : {};
  if (isRecord(properties.kind)) {
    properties.kind = { ...properties.kind, enum: QUERY_KINDS };
  }
  return {
    name: "scheduler_query",
    title: "Scheduler query",
    description:
      "Read-only access to Copilot Scheduler: list or get tasks, read run history, preview cron schedules, and list the models, agents and skills a new task can use.",
    inputSchema: { ...schema, properties } as Schema,
  };
}

function buildManageDefinition(
  deps: AgentHostSchedulerToolDeps,
): AgentHostClientToolDefinition {
  const packaged = manifestSchema(deps, "scheduler_manage");
  const packagedProperties = isRecord(packaged?.properties)
    ? packaged.properties
    : {};
  const task = isRecord(packagedProperties.task)
    ? packagedProperties.task
    : { type: "object", properties: {} };
  const taskProperties = isRecord(task.properties) ? task.properties : {};
  for (const field of REMOVED_TASK_FIELDS) delete taskProperties[field];
  task.properties = taskProperties;
  task.required = ["name", "prompt", "runAt"];
  return {
    name: "scheduler_manage",
    title: "Scheduler manage",
    description: [
      `Create a one-time Copilot Scheduler task (action=create) or delete one that this run created (action=delete).`,
      `A created task needs runAt, belongs to the current workspace, is deleted after it runs, and cannot use scheduler tools itself.`,
      `At most ${MAX_AGENT_HOST_CREATED_TASKS} tasks can be created per run. Use scheduler_query list_models / list_agents first to pick valid values.`,
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["create", "delete"],
          description:
            "create uses task. delete uses id and only works for a task created earlier in this run.",
        },
        task,
        id: { type: "string", description: "Task ID for delete." },
      },
      required: ["action"],
    },
  };
}

function textOf(result: vscode.LanguageModelToolResult): string {
  return result.content
    .map((part) =>
      part instanceof vscode.LanguageModelTextPart ? part.value : "",
    )
    .join("");
}

function describe(result: vscode.LanguageModelToolResult): {
  text: string;
  json?: Record<string, unknown>;
} {
  const text = textOf(result);
  try {
    const parsed: unknown = JSON.parse(text);
    return { text, ...(isRecord(parsed) ? { json: parsed } : {}) };
  } catch {
    return { text };
  }
}

function failure(message: string): AgentHostClientToolResult {
  return {
    success: false,
    text: JSON.stringify({ ok: false, reason: "validation", message }),
  };
}

/**
 * The scheduler tools as one run of an Agent Host session may use them. Calls
 * are serialized, so the creation limit cannot be raced.
 */
export function createAgentHostSchedulerTools(
  deps: AgentHostSchedulerToolDeps,
): AgentHostClientToolProvider {
  const created = new Set<string>();
  let reserved = 0;
  let tail: Promise<unknown> = Promise.resolve();

  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work, work);
    tail = next.catch(() => undefined);
    return next;
  };

  const invoke = async (
    tool: vscode.LanguageModelTool<unknown>,
    input: unknown,
    signal: AbortSignal,
  ) => {
    const source = new vscode.CancellationTokenSource();
    const cancel = () => source.cancel();
    if (signal.aborted) cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      return (
        (await tool.invoke(
          {
            input,
            toolInvocationToken: undefined,
          } as vscode.LanguageModelToolInvocationOptions<unknown>,
          source.token,
        )) ?? new vscode.LanguageModelToolResult([])
      );
    } finally {
      signal.removeEventListener("abort", cancel);
      source.dispose();
    }
  };

  const query = async (
    input: unknown,
    signal: AbortSignal,
  ): Promise<AgentHostClientToolResult> => {
    if (
      !isRecord(input) ||
      typeof input.kind !== "string" ||
      !QUERY_KINDS.includes(input.kind)
    ) {
      return failure(`Field 'kind' must be one of: ${QUERY_KINDS.join(", ")}.`);
    }
    const result = describe(await invoke(deps.query, input, signal));
    return { success: result.json?.ok === true, text: result.text };
  };

  const create = async (
    task: unknown,
    signal: AbortSignal,
  ): Promise<AgentHostClientToolResult> => {
    if (!isRecord(task)) return failure("Field 'task' must be an object.");
    for (const field of ["cronExpression", "targetChatId"]) {
      if (task[field] !== undefined) {
        return failure(`Field 'task.${field}' is not allowed in a scheduled run.`);
      }
    }
    if (task.scope !== undefined && task.scope !== "workspace") {
      return failure("Field 'task.scope' must be 'workspace' in a scheduled run.");
    }
    if (task.afterRun !== undefined && task.afterRun !== "delete") {
      return failure("Field 'task.afterRun' must be 'delete' in a scheduled run.");
    }
    if (task.chatSession !== undefined && task.chatSession !== "new") {
      return failure("Field 'task.chatSession' must be 'new' in a scheduled run.");
    }
    if (typeof task.runAt !== "string" || !task.runAt.trim()) {
      return failure("Field 'task.runAt' is required: only one-time tasks can be created.");
    }
    if (reserved >= MAX_AGENT_HOST_CREATED_TASKS) {
      return failure(
        `At most ${MAX_AGENT_HOST_CREATED_TASKS} tasks can be created per run.`,
      );
    }
    // The new task goes to the folder the editor prefers, which may not be this run's folder.
    const target = deps.currentWorkspacePath?.();
    if (deps.workspacePath && (!target || !samePath(target, deps.workspacePath))) {
      return failure(
        "A task created now would belong to a different workspace folder than this task's.",
      );
    }
    reserved += 1;
    const before = new Set(deps.listTaskIds());
    const outcome = describe(
      await invoke(
        deps.manage,
        {
          action: "create",
          task: {
            ...task,
            scope: "workspace",
            afterRun: "delete",
            chatSession: "new",
          },
        },
        signal,
      ),
    );
    const createdTask = outcome.json?.task;
    if (
      outcome.json?.ok === true &&
      isRecord(createdTask) &&
      typeof createdTask.id === "string"
    ) {
      created.add(createdTask.id);
      if (signal.aborted) {
        // The run ended while the task was being saved and never sees this result, so take it back.
        const removed = describe(
          await invoke(
            deps.manage,
            { action: "delete", id: createdTask.id },
            new AbortController().signal,
          ),
        );
        if (removed.json?.ok === true) created.delete(createdTask.id);
        return failure("The run ended before the task was confirmed, so it was removed.");
      }
    } else if (!deps.listTaskIds().some((id) => !before.has(id))) {
      // Only a failure that saved nothing frees its slot; a thrown error skips this too.
      reserved -= 1;
    }
    return { success: outcome.json?.ok === true, text: outcome.text };
  };

  const remove = async (
    id: unknown,
    signal: AbortSignal,
  ): Promise<AgentHostClientToolResult> => {
    if (typeof id !== "string" || !created.has(id)) {
      return failure("Only a task created earlier in this run can be deleted.");
    }
    const outcome = describe(
      await invoke(deps.manage, { action: "delete", id }, signal),
    );
    if (outcome.json?.ok === true) created.delete(id);
    return { success: outcome.json?.ok === true, text: outcome.text };
  };

  const manage = async (
    input: unknown,
    signal: AbortSignal,
  ): Promise<AgentHostClientToolResult> => {
    if (!isRecord(input)) return failure("The input must be an object.");
    const unexpected = (...allowed: string[]) =>
      Object.keys(input).find((key) => !allowed.includes(key));
    if (input.action === "create") {
      const key = unexpected("action", "task");
      return key
        ? failure(`Field '${key}' is not allowed for action 'create'.`)
        : create(input.task, signal);
    }
    if (input.action === "delete") {
      const key = unexpected("action", "id");
      return key
        ? failure(`Field '${key}' is not allowed for action 'delete'.`)
        : remove(input.id, signal);
    }
    return failure("Field 'action' must be create or delete.");
  };

  return {
    definitions: [buildQueryDefinition(deps), buildManageDefinition(deps)],
    execute(name, input, signal) {
      if (name === "scheduler_query") return serialize(() => query(input, signal));
      if (name === "scheduler_manage") return serialize(() => manage(input, signal));
      return Promise.resolve(failure("This tool is not offered by this client."));
    },
  };
}
