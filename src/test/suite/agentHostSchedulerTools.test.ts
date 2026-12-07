import * as assert from "assert";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";

import {
  createAgentHostSchedulerTools,
  MAX_AGENT_HOST_CREATED_TASKS,
} from "../../lmTools/agentHostSchedulerTools";

type Handler = (input: any, token: vscode.CancellationToken) => unknown | Promise<unknown>;

function result(value: unknown): vscode.LanguageModelToolResult {
  return new vscode.LanguageModelToolResult([
    new vscode.LanguageModelTextPart(typeof value === "string" ? value : JSON.stringify(value)),
  ]);
}

function fakeTool(handler: Handler) {
  const inputs: any[] = [];
  const tokens: vscode.CancellationToken[] = [];
  const tool: vscode.LanguageModelTool<unknown> = {
    async invoke(options, token) {
      inputs.push(options.input);
      tokens.push(token);
      return result(await handler(options.input, token));
    },
  };
  return { tool, inputs, tokens };
}

const manifestTools = [
  {
    name: "scheduler_query",
    inputSchema: {
      type: "object",
      properties: { kind: { type: "string", enum: ["list", "list_sessions"] }, id: { type: "string" } },
      required: ["kind"],
    },
  },
  {
    name: "scheduler_manage",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["create", "update", "delete", "run", "enable"] },
        task: {
          type: "object",
          properties: {
            name: { type: "string" },
            runAt: { type: "string" },
            cronExpression: { type: "string" },
            afterRun: { type: "string" },
            scope: { type: "string" },
            targetChatId: { type: "string" },
            prompt: { type: "string" },
          },
          required: ["name", "prompt", "scope"],
        },
        id: { type: "string" },
        updates: { type: "object" },
        enabled: { type: "boolean" },
      },
      required: ["action"],
    },
  },
];

const signal = () => new AbortController().signal;
const newTask = (overrides: Record<string, unknown> = {}) => ({
  name: "child",
  prompt: "do it",
  runAt: "2026-12-31T09:00:00+09:00",
  ...overrides,
});
const create = (task: Record<string, unknown>) => ({ action: "create", task });

suite("Agent Host scheduler tools", () => {
  const setup = (
    manageHandler?: Handler,
    queryHandler?: Handler,
    scope: { workspacePath?: string; currentWorkspacePath?: string } = {},
  ) => {
    let next = 0;
    const ids: string[] = [];
    const query = fakeTool(queryHandler ?? (() => ({ ok: true, tasks: [] })));
    const manage = fakeTool(
      manageHandler ?? ((input) => {
        if (input.action !== "create") return { ok: true, action: input.action };
        const id = `task-${++next}`;
        ids.push(id);
        return { ok: true, action: "create", task: { id } };
      }),
    );
    const provider = createAgentHostSchedulerTools({
      query: query.tool,
      manage: manage.tool,
      manifestTools,
      listTaskIds: () => ids,
      workspacePath: scope.workspacePath,
      currentWorkspacePath: () => scope.currentWorkspacePath,
    });
    return { provider, query, manage, ids };
  };

  test("offers a read-only query and a manage tool limited to one-time creation", () => {
    const { provider } = setup();
    const [query, manage] = provider.definitions;
    assert.deepStrictEqual(
      provider.definitions.map((tool) => tool.name),
      ["scheduler_query", "scheduler_manage"],
    );
    assert.ok(!(query.inputSchema?.properties?.kind as { enum: string[] }).enum.includes("list_sessions"));
    assert.deepStrictEqual(
      (manage.inputSchema?.properties?.action as { enum: string[] }).enum,
      ["create", "delete"],
    );
    const task = manage.inputSchema?.properties?.task as {
      properties: Record<string, unknown>;
      required: string[];
    };
    for (const field of ["cronExpression", "afterRun", "scope", "targetChatId", "chatSession"]) {
      assert.ok(!(field in task.properties), field);
    }
    assert.deepStrictEqual(task.required, ["name", "prompt", "runAt"]);
    assert.ok(!("updates" in (manage.inputSchema?.properties ?? {})));
    // The packaged manifest is not changed by building the definitions.
    assert.ok("cronExpression" in (manifestTools[1].inputSchema.properties.task as any).properties);
  });

  test("query passes a supported kind through and reports the tool's own outcome", async () => {
    const { provider, query } = setup((input) => ({ ok: true }), (input) =>
      input.kind === "get" ? { ok: false, reason: "not_found" } : { ok: true, tasks: [] },
    );
    const listed = await provider.execute("scheduler_query", { kind: "list" }, signal());
    assert.strictEqual(listed.success, true);
    const missing = await provider.execute("scheduler_query", { kind: "get", id: "x" }, signal());
    assert.strictEqual(missing.success, false);
    for (const input of [{ kind: "list_sessions" }, {}, "list", null]) {
      assert.strictEqual((await provider.execute("scheduler_query", input, signal())).success, false);
    }
    assert.strictEqual(query.inputs.length, 2);
  });

  test("create always makes a one-time workspace task in a new chat that is deleted after it runs", async () => {
    const { provider, manage } = setup();
    const outcome = await provider.execute(
      "scheduler_manage",
      create(newTask({ afterRun: "delete", scope: "workspace", chatSession: "new" })),
      signal(),
    );
    assert.strictEqual(outcome.success, true);
    assert.deepStrictEqual(manage.inputs[0], {
      action: "create",
      task: { ...newTask(), scope: "workspace", afterRun: "delete", chatSession: "new" },
    });
    // Left out, these are set rather than inherited from the settings.
    await provider.execute("scheduler_manage", create(newTask()), signal());
    assert.strictEqual(manage.inputs[1].task.afterRun, "delete");
    assert.strictEqual(manage.inputs[1].task.scope, "workspace");
    assert.strictEqual(manage.inputs[1].task.chatSession, "new");
  });

  test("create refuses recurring, global, chat-bound, kept and undated tasks and other fields", async () => {
    const { provider, manage } = setup();
    const attempts: unknown[] = [
      create(newTask({ cronExpression: "* * * * *" })),
      create(newTask({ targetChatId: "a".repeat(64) })),
      create(newTask({ scope: "global" })),
      create(newTask({ afterRun: "disable" })),
      create(newTask({ chatSession: "continue" })),
      create({ name: "x", prompt: "y" }),
      create(newTask({ runAt: " " })),
      { action: "create", task: newTask(), updates: {} },
      { action: "create" },
      { action: "update", id: "t", updates: {} },
      { action: "enable", id: "t", enabled: true },
      { action: "run", id: "t" },
      { action: "delete", id: "t", task: {} },
      "create",
    ];
    for (const attempt of attempts) {
      const outcome = await provider.execute("scheduler_manage", attempt, signal());
      assert.strictEqual(outcome.success, false, JSON.stringify(attempt));
    }
    assert.strictEqual(manage.inputs.length, 0);
    assert.strictEqual((await provider.execute("other", {}, signal())).success, false);
  });

  test("a run creates at most the limit, and only a refused creation frees its slot", async () => {
    let attempt = 0;
    const { provider, manage } = setup((input) => {
      attempt++;
      if (attempt === 1) return { ok: false, reason: "validation" };
      if (attempt === 2) throw new Error("lost connection");
      return { ok: true, task: { id: `task-${attempt}` } };
    });
    assert.strictEqual((await provider.execute("scheduler_manage", create(newTask()), signal())).success, false);
    // The thrown attempt may have saved the task, so it keeps its slot.
    await assert.rejects(provider.execute("scheduler_manage", create(newTask()), signal()), /lost connection/);
    const results = [];
    for (let index = 0; index < 4; index++) {
      results.push((await provider.execute("scheduler_manage", create(newTask()), signal())).success);
    }
    assert.deepStrictEqual(results, [true, true, false, false]);
    assert.strictEqual(manage.inputs.length, 2 + (MAX_AGENT_HOST_CREATED_TASKS - 1));
  });

  test("a failure that still saved a task keeps its slot", async () => {
    let saved: () => void = () => undefined;
    const { provider, manage, ids } = setup(() => {
      saved();
      return { ok: false, reason: "validation", message: "late error" };
    });
    saved = () => ids.push(`task-${ids.length + 1}`);
    for (let index = 0; index < MAX_AGENT_HOST_CREATED_TASKS + 1; index++) {
      assert.strictEqual((await provider.execute("scheduler_manage", create(newTask()), signal())).success, false);
    }
    assert.strictEqual(manage.inputs.length, MAX_AGENT_HOST_CREATED_TASKS);
  });

  test("a task is only created in the folder of the task that runs", async () => {
    const folder = path.join(os.tmpdir(), "scheduler-tools-folder");
    const other = path.join(os.tmpdir(), "scheduler-tools-other");
    const { provider: elsewhere, manage: elsewhereManage } = setup(undefined, undefined, {
      workspacePath: folder,
      currentWorkspacePath: other,
    });
    assert.strictEqual((await elsewhere.execute("scheduler_manage", create(newTask()), signal())).success, false);
    const { provider: unknown } = setup(undefined, undefined, { workspacePath: folder });
    assert.strictEqual((await unknown.execute("scheduler_manage", create(newTask()), signal())).success, false);
    assert.strictEqual(elsewhereManage.inputs.length, 0);

    const { provider: same, manage: sameManage } = setup(undefined, undefined, {
      workspacePath: folder,
      currentWorkspacePath: `${folder}${path.sep}`,
    });
    assert.strictEqual((await same.execute("scheduler_manage", create(newTask()), signal())).success, true);
    assert.strictEqual(sameManage.inputs.length, 1);
    // A task that is not tied to a folder has nothing to compare.
    const { provider: untied } = setup(undefined, undefined, { currentWorkspacePath: other });
    assert.strictEqual((await untied.execute("scheduler_manage", create(newTask()), signal())).success, true);
  });

  test("simultaneous creations are serialized and cannot pass the limit together", async () => {
    let running = 0;
    let overlapped = false;
    const { provider, manage } = setup(async () => {
      running++;
      overlapped ||= running > 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return { ok: true, task: { id: `task-${manage.inputs.length}` } };
    });
    const outcomes = await Promise.all(
      Array.from({ length: 6 }, () => provider.execute("scheduler_manage", create(newTask()), signal())),
    );
    assert.strictEqual(outcomes.filter((outcome) => outcome.success).length, MAX_AGENT_HOST_CREATED_TASKS);
    assert.strictEqual(manage.inputs.length, MAX_AGENT_HOST_CREATED_TASKS);
    assert.strictEqual(overlapped, false);
  });

  test("delete only reaches a task created earlier in this run", async () => {
    const { provider, manage } = setup();
    assert.strictEqual(
      (await provider.execute("scheduler_manage", { action: "delete", id: "someone-elses" }, signal())).success,
      false,
    );
    assert.strictEqual(manage.inputs.length, 0);
    await provider.execute("scheduler_manage", create(newTask()), signal());
    const removed = await provider.execute("scheduler_manage", { action: "delete", id: "task-1" }, signal());
    assert.strictEqual(removed.success, true);
    assert.deepStrictEqual(manage.inputs.at(-1), { action: "delete", id: "task-1" });
    // The slot is not given back, so create-and-delete cannot be repeated without end.
    for (let index = 0; index < MAX_AGENT_HOST_CREATED_TASKS; index++) {
      await provider.execute("scheduler_manage", create(newTask()), signal());
    }
    assert.strictEqual(manage.inputs.filter((input) => input.action === "create").length, MAX_AGENT_HOST_CREATED_TASKS);
  });

  test("stopping the run cancels the tool call", async () => {
    let token: vscode.CancellationToken | undefined;
    const controller = new AbortController();
    const { provider } = setup(undefined, async (_input, cancellation) => {
      token = cancellation;
      controller.abort();
      return { ok: true };
    });
    await provider.execute("scheduler_query", { kind: "list" }, controller.signal);
    assert.strictEqual(token?.isCancellationRequested, true);
  });

  test("a task saved just as the run ends is removed because nobody sees its result", async () => {
    const controller = new AbortController();
    const { provider, manage } = setup((input) => {
      if (input.action === "create") {
        controller.abort();
        return { ok: true, action: "create", task: { id: "late" } };
      }
      return { ok: true, action: input.action };
    });
    const outcome = await provider.execute("scheduler_manage", create(newTask()), controller.signal);
    assert.strictEqual(outcome.success, false);
    assert.deepStrictEqual(manage.inputs.at(-1), { action: "delete", id: "late" });
    // The slot stays used and the id is no longer deletable.
    assert.strictEqual(
      (await provider.execute("scheduler_manage", { action: "delete", id: "late" }, signal())).success,
      false,
    );
  });

  test("text that is not JSON is reported as a failure and frees the slot", async () => {
    const { provider, manage } = setup(() => "Write scheduler tools are disabled in this workspace.");
    const outcome = await provider.execute("scheduler_manage", create(newTask()), signal());
    assert.strictEqual(outcome.success, false);
    assert.match(outcome.text, /disabled/);
    for (let index = 0; index < MAX_AGENT_HOST_CREATED_TASKS; index++) {
      await provider.execute("scheduler_manage", create(newTask()), signal());
    }
    assert.strictEqual(manage.inputs.length, 1 + MAX_AGENT_HOST_CREATED_TASKS);
  });
});
