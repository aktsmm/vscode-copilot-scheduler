import * as assert from "assert";

import { filterPickerModelCatalog } from "../../modelSelection";
import type { ScheduleManager } from "../../scheduleManager";
import {
  buildEffectiveModelSelection,
  createLmToolMutationClient,
  createModelSelectionResolver,
  validateAgentHostModelChoice,
  type ModelSelectionResolver,
  type MutationResult,
} from "../../taskMutationService";
import { messages } from "../../i18n";
import type { CreateTaskInput, ModelInfo, ScheduledTask } from "../../types";

type MutableTask = ScheduledTask;

class FakeScheduleManager {
  private readonly tasks = new Map<string, MutableTask>();
  private disclaimerAccepted = true;
  public throwOnCreate = false;
  public lastCreateInput: CreateTaskInput | undefined;
  public lastUpdates: Partial<CreateTaskInput> | undefined;

  constructor(seed: ScheduledTask[] = []) {
    for (const t of seed) {
      this.tasks.set(t.id, { ...t });
    }
  }

  setDisclaimer(v: boolean): void {
    this.disclaimerAccepted = v;
  }

  isDisclaimerAccepted(): boolean {
    return this.disclaimerAccepted;
  }

  checkMinimumInterval(cronExpression: string): string | undefined {
    if (cronExpression.includes("* * * * *")) {
      return "runs every minute";
    }
    return undefined;
  }

  getTask(id: string): ScheduledTask | undefined {
    return this.tasks.get(id);
  }

  getAllTasks(): ScheduledTask[] {
    return Array.from(this.tasks.values());
  }

  async createTask(input: CreateTaskInput): Promise<ScheduledTask> {
    if (this.throwOnCreate) {
      throw new Error("boom");
    }
    this.lastCreateInput = input;
    const now = new Date();
    const task: ScheduledTask = {
      id: `id-${this.tasks.size + 1}`,
      name: input.name,
      cronExpression: input.cronExpression,
      prompt: input.prompt,
      scope: input.scope ?? "global",
      promptSource: input.promptSource ?? "inline",
      promptPath: input.promptPath,
      enabled: input.enabled ?? true,
      // Mirrors ScheduleManager: normalized model fields are persisted on the task.
      model: input.model || undefined,
      modelName: input.modelName || undefined,
      modelVendor: input.modelVendor || undefined,
      modelFamily: input.modelFamily || undefined,
      modelVersion: input.modelVersion || undefined,
      agentHostModelId: input.agentHostModelId || undefined,
      modelReasoningEffort: input.modelReasoningEffort || undefined,
      ...(input.modelConfiguration !== undefined
        ? { modelConfiguration: input.modelConfiguration }
        : {}),
      createdAt: now,
      updatedAt: now,
    } as ScheduledTask;
    this.tasks.set(task.id, task);
    return task;
  }

  async updateTask(
    id: string,
    updates: Partial<CreateTaskInput>,
  ): Promise<ScheduledTask | undefined> {
    const existing = this.tasks.get(id);
    if (!existing) {
      return undefined;
    }
    this.lastUpdates = updates;
    const merged = {
      ...existing,
      ...updates,
      updatedAt: new Date(),
    } as ScheduledTask;
    this.tasks.set(id, merged);
    return merged;
  }

  async setTaskEnabled(
    id: string,
    enabled: boolean,
  ): Promise<ScheduledTask | undefined> {
    const existing = this.tasks.get(id);
    if (!existing) {
      return undefined;
    }
    const merged = { ...existing, enabled } as ScheduledTask;
    this.tasks.set(id, merged);
    return merged;
  }

  async deleteTask(id: string): Promise<boolean> {
    return this.tasks.delete(id);
  }
}

function client(
  fake: FakeScheduleManager,
  resolveModelSelection?: ModelSelectionResolver,
) {
  return createLmToolMutationClient({
    scheduleManager: fake as unknown as ScheduleManager,
    resolveModelSelection,
  });
}

function fakeModel(overrides: Partial<ModelInfo> = {}): ModelInfo {
  return {
    id: "claude-sonnet-4",
    name: "Claude Sonnet 4",
    description: "",
    vendor: "copilot",
    family: "claude-sonnet-4",
    version: "2026-01-01",
    ...overrides,
  };
}

function catalogResolver(
  models: ModelInfo[],
  source: "api" | "fallback" = "api",
): ModelSelectionResolver {
  return createModelSelectionResolver(async () => ({ source, models }));
}

function baseInput(): CreateTaskInput {
  return {
    name: "sample",
    cronExpression: "0 9 * * *",
    prompt: "hello",
    scope: "global",
    promptSource: "inline",
    enabled: true,
  } as CreateTaskInput;
}

function assertOk<T>(
  result: MutationResult<T>,
): asserts result is Extract<MutationResult<T>, { ok: true }> {
  assert.strictEqual(
    result.ok,
    true,
    `expected ok, got: ${JSON.stringify(result)}`,
  );
}

function assertFail<T>(
  result: MutationResult<T>,
): asserts result is Extract<MutationResult<T>, { ok: false }> {
  assert.strictEqual(
    result.ok,
    false,
    `expected fail, got: ${JSON.stringify(result)}`,
  );
}

suite("taskMutationService lmToolClient", () => {
  test("createTask blocks when disclaimer not accepted and enabled=true", async () => {
    const fake = new FakeScheduleManager();
    fake.setDisclaimer(false);
    const c = client(fake);
    const result = await c.createTask(baseInput());
    assertFail(result);
    assert.strictEqual(result.reason, "disclaimer_not_accepted");
  });

  test("createTask allows enabled=false when disclaimer not accepted", async () => {
    const fake = new FakeScheduleManager();
    fake.setDisclaimer(false);
    const c = client(fake);
    const result = await c.createTask({ ...baseInput(), enabled: false });
    assertOk(result);
    assert.strictEqual(result.task.enabled, false);
  });

  test("createTask returns warning for high-frequency cron", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake);
    const result = await c.createTask({
      ...baseInput(),
      cronExpression: "* * * * *",
    });
    assertOk(result);
    assert.strictEqual(result.warning, "runs every minute");
  });

  test("updateTask rejects enabled in updates", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake);
    const created = await c.createTask(baseInput());
    assertOk(created);
    const result = await c.updateTask(created.task.id, {
      // deliberately hostile: LLM tried to shortcut
      enabled: false,
    } as unknown as Partial<CreateTaskInput>);
    assertFail(result);
    assert.strictEqual(result.reason, "enabled_not_allowed");
  });

  test("updateTask returns not_found for unknown id", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake);
    const result = await c.updateTask("missing", { name: "x" });
    assertFail(result);
    assert.strictEqual(result.reason, "not_found");
  });

  test("setTaskEnabled(true) blocks when disclaimer not accepted", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake);
    const created = await c.createTask({ ...baseInput(), enabled: false });
    assertOk(created);
    fake.setDisclaimer(false);
    const result = await c.setTaskEnabled(created.task.id, true);
    assertFail(result);
    assert.strictEqual(result.reason, "disclaimer_not_accepted");
  });

  test("setTaskEnabled(false) works even when disclaimer not accepted", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake);
    const created = await c.createTask(baseInput());
    assertOk(created);
    fake.setDisclaimer(false);
    const result = await c.setTaskEnabled(created.task.id, false);
    assertOk(result);
    assert.strictEqual(result.task.enabled, false);
  });

  test("deleteTaskConfirmed returns not_found if task disappeared", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake);
    const result = await c.deleteTaskConfirmed("missing");
    assert.strictEqual(result.ok, false);
    if (!result.ok) {
      assert.strictEqual(result.reason, "not_found");
    }
  });

  test("deleteTaskConfirmed deletes when task exists", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake);
    const created = await c.createTask(baseInput());
    assertOk(created);
    const result = await c.deleteTaskConfirmed(created.task.id);
    assert.strictEqual(result.ok, true);
    if (result.ok) {
      assert.strictEqual(result.deletedId, created.task.id);
    }
    assert.strictEqual(fake.getTask(created.task.id), undefined);
  });
});

suite("taskMutationService model resolution", () => {
  const chatId = "ab".repeat(32);

  test("createTask re-validates an existing-chat binding and normalizes its ID", async () => {
    const fake = new FakeScheduleManager();
    const seen: string[] = [];
    const c = createLmToolMutationClient({
      scheduleManager: fake as unknown as ScheduleManager,
      resolveTargetChatBinding: async (id) => {
        seen.push(id);
        return { title: "Daily review" };
      },
    });
    const result = await c.createTask({
      ...baseInput(),
      targetChatId: chatId.toUpperCase(),
    });
    assertOk(result);
    assert.deepStrictEqual(seen, [chatId]);
    assert.strictEqual(fake.lastCreateInput?.targetChatId, chatId);
    assert.strictEqual(fake.lastCreateInput?.targetChatTitle, "Daily review");
  });

  test("createTask rejects a malformed binding, Copilot CLI combination, or missing resolver without saving", async () => {
    const fake = new FakeScheduleManager();
    const c = createLmToolMutationClient({
      scheduleManager: fake as unknown as ScheduleManager,
      resolveTargetChatBinding: async () => ({ title: "x" }),
    });
    for (const input of [
      { targetChatId: "ahp-copilotcli:/chat-1" },
      { targetChatId: chatId, useCopilotCli: true },
    ]) {
      assertFail(await c.createTask({ ...baseInput(), ...input }));
    }
    assertFail(
      await client(fake).createTask({ ...baseInput(), targetChatId: chatId }),
    );
    assert.strictEqual(fake.lastCreateInput, undefined);
  });

  test("updateTask refuses to bind a task that may use scheduler tools to an existing chat", async () => {
    const fake = new FakeScheduleManager();
    const c = createLmToolMutationClient({
      scheduleManager: fake as unknown as ScheduleManager,
      resolveTargetChatBinding: async () => ({ title: "x" }),
    });
    const created = await c.createTask({ ...baseInput(), enabled: false });
    assertOk(created);
    // The flag is set from the task editor, never through the tool.
    await fake.updateTask(created.task.id, { allowSchedulerTools: true });
    const before = fake.lastUpdates;
    assertFail(await c.updateTask(created.task.id, { targetChatId: chatId }));
    assert.strictEqual(fake.lastUpdates, before);
    assertOk(await c.updateTask(created.task.id, { name: "renamed" }));
  });

  test("createTask passes only model selection fields to the resolver", async () => {
    const fake = new FakeScheduleManager();
    const delegate = catalogResolver([fakeModel()]);
    let requestedKeys: string[] = [];
    const resolver: ModelSelectionResolver = (requested) => {
      requestedKeys = Object.keys(requested).sort();
      return delegate(requested);
    };
    const c = client(fake, resolver);

    const result = await c.createTask({
      ...baseInput(),
      model: "claude-sonnet-4",
      agentHostWorkspaceMode: "folder",
    });

    assertOk(result);
    assert.strictEqual(fake.lastCreateInput?.agentHostWorkspaceMode, "folder");
    assert.deepStrictEqual(requestedKeys, [
      "agentHostModelId",
      "model",
      "modelFamily",
      "modelName",
      "modelReasoningEffort",
      "modelVendor",
      "modelVersion",
    ]);
  });

  test("new Host IDs must occur exactly once in the live catalog", async () => {
    const hostId = "openai-codex/Codex Bridge/default::gpt-6.2-sol";
    const input = {
      ...baseInput(),
      model: "default::gpt-6.2-sol",
      modelVendor: "openai-codex",
      agentHostModelId: hostId,
    };
    const outcomes = [
      { models: [], message: messages.agentHostModelsEmpty() },
      {
        models: [{ id: "other" }],
        message: messages.agentHostModelNotInCatalog(),
      },
      {
        models: [{ id: hostId }, { id: hostId }],
        message: messages.agentHostModelsDuplicate(),
      },
    ];
    for (const { models, message } of outcomes) {
      const fake = new FakeScheduleManager();
      const c = createLmToolMutationClient({
        scheduleManager: fake as unknown as ScheduleManager,
        loadAgentHostModels: async () => models,
      });
      const result = await c.createTask(input);
      assertFail(result);
      assert.strictEqual(result.message, message);
      assert.strictEqual(fake.lastCreateInput, undefined);
    }
    const unavailable = new FakeScheduleManager();
    const offline = createLmToolMutationClient({
      scheduleManager: unavailable as unknown as ScheduleManager,
      loadAgentHostModels: async () => {
        throw new Error("offline");
      },
    });
    const failure = await offline.createTask(input);
    assertFail(failure);
    assert.strictEqual(failure.message, messages.agentHostModelsLoadFailed());
    assert.strictEqual(unavailable.lastCreateInput, undefined);

    const fake = new FakeScheduleManager();
    const c = createLmToolMutationClient({
      scheduleManager: fake as unknown as ScheduleManager,
      loadAgentHostModels: async () => [{ id: hostId }],
    });
    const result = await c.createTask(input);
    assertOk(result);
    assert.strictEqual(result.task.agentHostModelId, hostId);
  });

  test("offline saves preserve existing Host bindings and permit clearing them", async () => {
    const previous = {
      ...baseInput(),
      id: "existing",
      model: "model",
      modelVendor: "vendor",
      agentHostModelId: "vendor/group/model",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as ScheduledTask;
    let catalogCalls = 0;
    const loadAgentHostModels = async () => {
      catalogCalls++;
      throw new Error("offline");
    };
    const fake = new FakeScheduleManager([previous]);
    const c = createLmToolMutationClient({
      scheduleManager: fake as unknown as ScheduleManager,
      loadAgentHostModels,
    });
    assertOk(await c.updateTask(previous.id, { name: "renamed" }));
    assertOk(await c.updateTask(previous.id, { agentHostModelId: "" }));
    assert.strictEqual(catalogCalls, 0);

    const changed = buildEffectiveModelSelection(previous, { model: "other" });
    assert.strictEqual(changed.agentHostModelId, undefined);
    await validateAgentHostModelChoice(changed, previous, loadAgentHostModels);
    assert.strictEqual(catalogCalls, 0);
    await assert.rejects(
      validateAgentHostModelChoice(
        { ...previous, agentHostModelId: "vendor/group/new" },
        previous,
        loadAgentHostModels,
      ),
      { message: messages.agentHostModelsLoadFailed() },
    );
    assert.strictEqual(catalogCalls, 1);
  });

  test("createTask expands a bare model id into the full selection", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake, catalogResolver([fakeModel()]));
    const result = await c.createTask({
      ...baseInput(),
      model: "claude-sonnet-4",
    });
    assertOk(result);
    assert.strictEqual(fake.lastCreateInput?.model, "claude-sonnet-4");
    assert.strictEqual(fake.lastCreateInput?.modelName, "Claude Sonnet 4");
    assert.strictEqual(fake.lastCreateInput?.modelVendor, "copilot");
    assert.strictEqual(fake.lastCreateInput?.modelFamily, "claude-sonnet-4");
    assert.strictEqual(fake.lastCreateInput?.modelVersion, "2026-01-01");
  });

  test("createTask rejects an unknown model id and lists valid ids", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake, catalogResolver([fakeModel()]));
    const result = await c.createTask({
      ...baseInput(),
      model: "does-not-exist",
    });
    assertFail(result);
    assert.strictEqual(result.reason, "validation");
    assert.match(result.message, /claude-sonnet-4/);
    assert.match(result.message, /list_models/);
  });

  test("createTask keeps an unverified model with a warning on a fallback catalog", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake, catalogResolver([fakeModel()], "fallback"));
    const result = await c.createTask({
      ...baseInput(),
      model: "does-not-exist",
    });
    assertOk(result);
    assert.strictEqual(fake.lastCreateInput?.model, "does-not-exist");
    assert.ok(result.warnings && result.warnings.length === 1);
    assert.match(result.warning ?? "", /Language Model API is unavailable/);
  });

  test("createTask merges cron and model warnings into both fields", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake, catalogResolver([fakeModel()], "fallback"));
    const result = await c.createTask({
      ...baseInput(),
      cronExpression: "* * * * *",
      model: "does-not-exist",
    });
    assertOk(result);
    assert.strictEqual(result.warnings?.length, 2);
    assert.strictEqual(result.warnings?.[0], "runs every minute");
    assert.strictEqual(result.warning, result.warnings?.join("\n"));
  });

  test("createTask drops an unsupported reasoning effort with a warning", async () => {
    const fake = new FakeScheduleManager();
    const c = client(
      fake,
      catalogResolver([
        fakeModel({ id: "gpt-4o", name: "GPT-4o", family: "gpt-4o" }),
      ]),
    );
    const result = await c.createTask({
      ...baseInput(),
      model: "gpt-4o",
      modelReasoningEffort: "max",
    });
    assertOk(result);
    assert.strictEqual(fake.lastCreateInput?.modelReasoningEffort, "");
    assert.match(result.warning ?? "", /not supported/);
  });

  test("updateTask keeps the existing model when only the reasoning effort changes", async () => {
    const fake = new FakeScheduleManager();
    const resolver = catalogResolver([fakeModel()]);
    const c = client(fake, resolver);
    const created = await c.createTask({
      ...baseInput(),
      model: "claude-sonnet-4",
    });
    assertOk(created);
    const result = await c.updateTask(created.task.id, {
      modelReasoningEffort: "high",
    });
    assertOk(result);
    assert.strictEqual(fake.lastUpdates?.model, "claude-sonnet-4");
    assert.strictEqual(fake.lastUpdates?.modelName, "Claude Sonnet 4");
  });

  test("updateTask switches the full selection when only the model id changes", async () => {
    const oldModel = fakeModel();
    const newModel = fakeModel({
      id: "gpt-5.6-sol",
      name: "GPT-5.6 Sol",
      family: "gpt-5.6-sol",
      version: "2026-08-01",
    });
    const fake = new FakeScheduleManager();
    const c = client(fake, catalogResolver([oldModel, newModel]));
    const created = await c.createTask({
      ...baseInput(),
      model: oldModel.id,
    });
    assertOk(created);

    const result = await c.updateTask(created.task.id, {
      model: newModel.id,
    });

    assertOk(result);
    assert.deepStrictEqual(
      {
        model: result.task.model,
        modelName: result.task.modelName,
        modelVendor: result.task.modelVendor,
        modelFamily: result.task.modelFamily,
        modelVersion: result.task.modelVersion,
      },
      {
        model: newModel.id,
        modelName: newModel.name,
        modelVendor: newModel.vendor,
        modelFamily: newModel.family,
        modelVersion: newModel.version,
      },
    );
  });

  test("Stable mutations reject new detailed overrides before persistence", async () => {
    const provider = require("../../configured-model-provider");
    const declaration = Object.getOwnPropertyDescriptor(
      provider,
      "hasSystemMessageDeclaration",
    )!;
    const saved = {
      ...baseInput(),
      id: "stable-existing",
      enabled: false,
      model: "shared",
      modelConfiguration: { reasoningEffort: "high" },
      createdAt: new Date(),
      updatedAt: new Date(),
    } as ScheduledTask;
    const fake = new FakeScheduleManager([saved]);
    const mutation = createLmToolMutationClient({
      scheduleManager: fake as unknown as ScheduleManager,
    });
    try {
      Object.defineProperty(provider, "hasSystemMessageDeclaration", {
        ...declaration,
        value: () => false,
      });
      const created = await mutation.createTask({
        ...baseInput(),
        enabled: false,
        model: "shared",
        modelConfiguration: { reasoningEffort: "low" },
      });
      assert.strictEqual(created.ok, false);
      assert.strictEqual(fake.lastCreateInput, undefined);
      const updated = await mutation.updateTask(saved.id, {
        modelConfiguration: { reasoningEffort: "low" },
      });
      assert.strictEqual(updated.ok, false);
      assert.strictEqual(fake.lastUpdates, undefined);
      assert.deepStrictEqual(fake.getTask(saved.id)?.modelConfiguration, {
        reasoningEffort: "high",
      });
      const echoed = {
        name: "echoed-existing-settings",
        modelConfiguration: { reasoningEffort: "high" },
      };
      const originalEcho = JSON.stringify(echoed);
      assertOk(await mutation.updateTask(saved.id, echoed));
      assert.strictEqual(JSON.stringify(echoed), originalEcho);
      assert.deepStrictEqual(fake.lastUpdates, {
        name: "echoed-existing-settings",
      });
      assert.deepStrictEqual(fake.getTask(saved.id)?.modelConfiguration, {
        reasoningEffort: "high",
      });
      for (const field of ["model", "modelVendor", "modelVersion"] as const) {
        const previousUpdates: Partial<CreateTaskInput> | undefined =
          fake.lastUpdates;
        const rebound = await mutation.updateTask(saved.id, {
          [field]: "different",
          modelConfiguration: { reasoningEffort: "high" },
        });
        assert.strictEqual(rebound.ok, false);
        assert.strictEqual(fake.lastUpdates, previousUpdates);
      }
      assertOk(await mutation.updateTask(saved.id, { name: "renamed" }));
      assert.deepStrictEqual(fake.getTask(saved.id)?.modelConfiguration, {
        reasoningEffort: "high",
      });
      assertOk(await mutation.updateTask(saved.id, { modelConfiguration: {} }));
      assert.deepStrictEqual(fake.getTask(saved.id)?.modelConfiguration, {});
      Object.defineProperty(provider, "hasSystemMessageDeclaration", {
        ...declaration,
        value: () => true,
      });
      const previewCreated = await mutation.createTask({
        ...baseInput(),
        enabled: false,
        model: "shared",
        modelConfiguration: { reasoningEffort: "low" },
      });
      assertOk(previewCreated);
      assert.deepStrictEqual(previewCreated.task.modelConfiguration, {
        reasoningEffort: "low",
      });
    } finally {
      Object.defineProperty(
        provider,
        "hasSystemMessageDeclaration",
        declaration,
      );
    }
  });

  test("explicit dynamic updates replace inherited legacy effort without a manual clear", async () => {
    const provider = require("../../configured-model-provider");
    const declaration = Object.getOwnPropertyDescriptor(
      provider,
      "hasSystemMessageDeclaration",
    )!;
    Object.defineProperty(provider, "hasSystemMessageDeclaration", {
      ...declaration,
      value: () => true,
    });
    try {
      const selected = fakeModel({
        id: "shared",
        vendor: "copilot",
        configurationStatus: "available",
        configurationOptions: [
          {
            key: "reasoningEffort",
            label: "Thinking",
            choices: [{ value: "low", label: "Low" }],
          },
        ],
      });
      for (const identity of [{}, { model: selected.id }]) {
        const task = {
          ...baseInput(),
          id: "legacy",
          enabled: false,
          model: selected.id,
          modelVendor: selected.vendor,
          modelReasoningEffort: "high",
          createdAt: new Date(),
          updatedAt: new Date(),
        } as ScheduledTask;
        const fake = new FakeScheduleManager([task]);
        const c = client(fake, catalogResolver([selected]));
        const result = await c.updateTask(task.id, {
          ...identity,
          modelConfiguration: { reasoningEffort: "low" },
        });
        assertOk(result);
        assert.deepStrictEqual(result.task.modelConfiguration, {
          reasoningEffort: "low",
        });
        assert.ok(!result.task.modelReasoningEffort);
        const conflict = await c.updateTask(task.id, {
          modelConfiguration: { reasoningEffort: "low" },
          modelReasoningEffort: "high",
        });
        assert.strictEqual(conflict.ok, false);
      }
    } finally {
      Object.defineProperty(
        provider,
        "hasSystemMessageDeclaration",
        declaration,
      );
    }
  });

  test("reselecting the same model and vendor preserves dynamic task options", async () => {
    const selected = fakeModel({
      id: "shared",
      vendor: "bridge",
      family: "shared",
      configurationStatus: "available",
      configurationOptions: [
        {
          key: "mode",
          label: "Reasoning",
          choices: [{ value: "normal:high", label: "High" }],
        },
      ],
    });
    const saved = {
      ...baseInput(),
      id: "saved-dynamic",
      model: selected.id,
      modelVendor: selected.vendor,
      modelConfiguration: { mode: "normal:high" },
      createdAt: new Date(),
      updatedAt: new Date(),
    } as ScheduledTask;
    const fake = new FakeScheduleManager([saved]);
    const c = client(fake, catalogResolver([selected]));
    for (const updates of [
      { model: selected.id },
      { model: selected.id, modelVendor: selected.vendor },
      { modelVendor: selected.vendor },
    ]) {
      const result = await c.updateTask(saved.id, updates);
      assertOk(result);
      assert.deepStrictEqual(result.task.modelConfiguration, {
        mode: "normal:high",
      });
    }
  });

  test("changing only the provider clears inherited dynamic options for a shared model id", async () => {
    const selected = fakeModel({
      id: "shared",
      vendor: "bridge",
      family: "shared",
      configurationStatus: "available",
      configurationOptions: [
        {
          key: "mode",
          label: "Reasoning",
          choices: [{ value: "normal:high", label: "High" }],
        },
      ],
    });
    const saved = {
      ...baseInput(),
      id: "saved-provider",
      model: selected.id,
      modelVendor: selected.vendor,
      modelConfiguration: { mode: "normal:high" },
      createdAt: new Date(),
      updatedAt: new Date(),
    } as ScheduledTask;
    const fake = new FakeScheduleManager([saved]);
    const c = client(
      fake,
      catalogResolver([selected, { ...selected, vendor: "other" }]),
    );
    const changed = await c.updateTask(saved.id, {
      modelVendor: "other",
    });
    assertOk(changed);
    assert.strictEqual(changed.task.modelVendor, "other");
    assert.deepStrictEqual(changed.task.modelConfiguration, {});
    const cleared = await c.updateTask(saved.id, { model: "" });
    assertOk(cleared);
    assert.strictEqual(cleared.task.modelConfiguration, undefined);
  });

  test("updateTask clears an inherited reasoning effort unsupported by the new model", async () => {
    const oldModel = fakeModel();
    const newModel = fakeModel({
      id: "gpt-4o",
      name: "GPT-4o",
      family: "gpt-4o",
      version: "2026-08-01",
    });
    const fake = new FakeScheduleManager();
    const c = client(fake, catalogResolver([oldModel, newModel]));
    const created = await c.createTask({
      ...baseInput(),
      model: oldModel.id,
      modelReasoningEffort: "high",
    });
    assertOk(created);

    const result = await c.updateTask(created.task.id, {
      model: newModel.id,
    });

    assertOk(result);
    assert.strictEqual(result.task.model, newModel.id);
    assert.strictEqual(fake.lastUpdates?.modelReasoningEffort, "");
    assert.match(result.warning ?? "", /not supported/);
  });

  test("updateTask with an empty model clears every model field", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake, catalogResolver([fakeModel()]));
    const created = await c.createTask({
      ...baseInput(),
      model: "claude-sonnet-4",
    });
    assertOk(created);
    const result = await c.updateTask(created.task.id, { model: "" });
    assertOk(result);
    assert.deepStrictEqual(
      {
        model: fake.lastUpdates?.model,
        modelName: fake.lastUpdates?.modelName,
        modelVendor: fake.lastUpdates?.modelVendor,
        modelFamily: fake.lastUpdates?.modelFamily,
        modelVersion: fake.lastUpdates?.modelVersion,
        modelReasoningEffort: fake.lastUpdates?.modelReasoningEffort,
      },
      {
        model: "",
        modelName: "",
        modelVendor: "",
        modelFamily: "",
        modelVersion: "",
        modelReasoningEffort: "",
      },
    );
  });

  test("updateTask rejects an empty model combined with other model fields", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake, catalogResolver([fakeModel()]));
    const created = await c.createTask(baseInput());
    assertOk(created);
    const result = await c.updateTask(created.task.id, {
      model: "",
      modelReasoningEffort: "high",
    });
    assertFail(result);
    assert.strictEqual(result.reason, "validation");
  });

  test("updateTask explains that a reasoning effort needs a model first", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake, catalogResolver([fakeModel()]));
    const created = await c.createTask(baseInput());
    assertOk(created);
    const result = await c.updateTask(created.task.id, {
      modelReasoningEffort: "high",
    });
    assertFail(result);
    assert.strictEqual(result.reason, "validation");
    assert.match(result.message, /no model/i);
    assert.strictEqual(
      result.message.includes("Unknown model"),
      false,
      "the misleading unknown-model message must not be used here",
    );
  });

  test("createTask skips model verification when no resolver is injected", async () => {
    const fake = new FakeScheduleManager();
    const c = client(fake);
    const result = await c.createTask({
      ...baseInput(),
      model: "does-not-exist",
    });
    assertOk(result);
    assert.strictEqual(fake.lastCreateInput?.model, "does-not-exist");
  });

  test("resolver keeps the requested model when the catalog cannot be loaded", async () => {
    const fake = new FakeScheduleManager();
    const resolver = createModelSelectionResolver(async () => {
      throw new Error("catalog offline");
    });
    const c = client(fake, resolver);
    const result = await c.createTask({
      ...baseInput(),
      model: "claude-sonnet-4",
    });
    assertOk(result);
    assert.strictEqual(fake.lastCreateInput?.model, "claude-sonnet-4");
    assert.match(result.warning ?? "", /catalog offline/);
  });

  test("resolver prefers an exact opaque id over another provider's normalized alias", async () => {
    const resolver = catalogResolver([
      fakeModel({
        id: "shared_model",
        name: "Shared",
        family: "shared",
        vendor: "copilot",
        version: "9",
      }),
      fakeModel({
        id: "shared-model",
        name: "Shared",
        family: "shared",
        vendor: "ollama",
        version: "1",
      }),
    ]);
    const result = await resolver({ model: "shared-model" });
    assert.strictEqual(result.ok, true);
    if (result.ok) {
      assert.strictEqual(result.selection.model, "shared-model");
      assert.strictEqual(result.selection.modelVendor, "ollama");
    }
  });

  test("resolver rejects cross-provider aliases without a provider", async () => {
    const resolver = catalogResolver([
      fakeModel({ id: "shared_model", name: "Shared", vendor: "copilot" }),
      fakeModel({ id: "shared-model", name: "Shared", vendor: "ollama" }),
    ]);
    for (const requested of [
      { model: "SHARED MODEL" },
      { modelName: "Shared" },
    ]) {
      const result = await resolver(requested);
      assert.strictEqual(result.ok, false);
    }
    const scoped = await resolver({
      model: "SHARED MODEL",
      modelVendor: "ollama",
    });
    assert.strictEqual(scoped.ok, true);
    if (scoped.ok) assert.strictEqual(scoped.selection.modelVendor, "ollama");
  });

  test("resolver warns that unverified explicit providers stop rather than use default", async () => {
    const resolver = catalogResolver([], "fallback");
    const result = await resolver({ model: "local", modelVendor: "ollama" });
    assert.strictEqual(result.ok, true);
    if (result.ok) {
      assert.strictEqual(result.selection.modelVendor, "ollama");
      assert.match(result.warnings.join(" "), /additional providers.*block/i);
      assert.doesNotMatch(
        result.warnings.join(" "),
        /falls back to the default/i,
      );
    }
  });

  test("resolver requires a provider for duplicate model ids", async () => {
    const resolver = catalogResolver([
      fakeModel({ id: "shared", vendor: "copilot" }),
      fakeModel({ id: "shared", vendor: "openai-codex" }),
    ]);
    const ambiguous = await resolver({ model: "shared" });
    assert.strictEqual(ambiguous.ok, false);
    const scoped = await resolver({
      model: "shared",
      modelVendor: "openai-codex",
    });
    assert.strictEqual(scoped.ok, true);
    if (scoped.ok)
      assert.strictEqual(scoped.selection.modelVendor, "openai-codex");
  });

  test("resolver accepts additional providers offered by the Webview picker", async () => {
    const rawCatalog: ModelInfo[] = [
      fakeModel(),
      fakeModel({
        id: "claude-code-opus",
        name: "Claude Code Opus",
        family: "claude-code",
      }),
    ];
    // Same catalog shaping the Webview picker and startup healing use.
    const resolver = createModelSelectionResolver(async () => ({
      source: "api" as const,
      models: filterPickerModelCatalog(rawCatalog),
    }));
    const fake = new FakeScheduleManager();
    const c = client(fake, resolver);

    const hidden = await c.createTask({
      ...baseInput(),
      model: "claude-code-opus",
    });
    assertOk(hidden);
    assert.strictEqual(fake.lastCreateInput?.model, "claude-code-opus");

    const visible = await c.createTask({
      ...baseInput(),
      model: "claude-sonnet-4",
    });
    assertOk(visible);
  });

  test("updating a non-model field leaves a picker-hidden saved model alone", async () => {
    const fake = new FakeScheduleManager();
    const resolver = createModelSelectionResolver(async () => ({
      source: "api" as const,
      models: filterPickerModelCatalog([fakeModel()]),
    }));
    // Saved before the model was filtered out of the picker.
    const seeded = await client(fake).createTask({
      ...baseInput(),
      model: "claude-code-opus",
    });
    assertOk(seeded);

    const result = await client(fake, resolver).updateTask(seeded.task.id, {
      cronExpression: "0 10 * * *",
    });
    assertOk(result);
    assert.strictEqual(fake.lastUpdates?.model, undefined);
    assert.strictEqual(result.task.model, "claude-code-opus");
  });
});
