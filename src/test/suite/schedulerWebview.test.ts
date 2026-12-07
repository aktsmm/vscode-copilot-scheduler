import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { SchedulerWebview } from "../../schedulerWebview";
import { messages } from "../../i18n";
import type { ModelFallbackPolicy, ModelInfo, PromptPreview, ScheduledTask } from "../../types";
import { CopilotExecutor } from "../../copilotExecutor";
import {
  runSanitizerParityCases,
  runSharedSanitizerCases,
} from "./helpers/sanitizerAssertions";

type WebviewLike = {
  postMessage: (message: unknown) => Thenable<boolean>;
};

type WebviewPanelLike = {
  webview: WebviewLike;
};

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function sourceContainsToken(source: string, token: string): boolean {
  return normalizeWhitespace(source).includes(normalizeWhitespace(token));
}

function assertTokensInOrder(
  source: string,
  tokens: string[],
  messagePrefix: string,
): void {
  const normalizedSource = normalizeWhitespace(source);
  let cursor = 0;
  for (const token of tokens) {
    const normalizedToken = normalizeWhitespace(token);
    const index = normalizedSource.indexOf(normalizedToken, cursor);
    assert.ok(index >= 0, `${messagePrefix}: ${token}`);
    cursor = index + normalizedToken.length;
  }
}

function findMatchingBraceEnd(source: string, braceStart: number): number {
  let depth = 0;
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;

  for (let i = braceStart; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }

    if (inSingleQuote) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }

    if (inDoubleQuote) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inDoubleQuote = false;
      }
      continue;
    }

    if (inTemplate) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === "`") {
        inTemplate = false;
      }
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      continue;
    }

    if (ch === '"') {
      inDoubleQuote = true;
      continue;
    }

    if (ch === "`") {
      inTemplate = true;
      continue;
    }

    if (ch === "{") {
      depth++;
      continue;
    }

    if (ch === "}") {
      depth--;
      if (depth === 0) {
        return i + 1;
      }
    }
  }

  return -1;
}

function extractBlockFromStartToken(
  source: string,
  startToken: string,
): string {
  const start = source.indexOf(startToken);
  assert.ok(start >= 0, `Start token not found: ${startToken}`);

  const braceStart = source.indexOf("{", start);
  assert.ok(braceStart >= 0, `Opening brace not found for: ${startToken}`);

  let end = findMatchingBraceEnd(source, braceStart);
  if (end <= braceStart) {
    let depth = 0;
    for (let i = braceStart; i < source.length; i++) {
      const ch = source[i];
      if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
  }

  assert.ok(end > braceStart, `Closing brace not found for: ${startToken}`);
  return source.slice(start, end);
}

function extractFunctionSource(source: string, functionName: string): string {
  const signatures = [
    `function ${functionName}(`,
    `export function ${functionName}(`,
  ];
  let start = -1;
  for (const signature of signatures) {
    start = source.indexOf(signature);
    if (start >= 0) {
      break;
    }
  }
  assert.ok(
    start >= 0,
    `Function not found in webview script: ${functionName}`,
  );

  const braceStart = source.indexOf("{", start);
  assert.ok(
    braceStart >= 0,
    `Function opening brace not found for: ${functionName}`,
  );

  let depth = 0;
  let end = -1;
  for (let index = braceStart; index < source.length; index++) {
    const ch = source[index];
    if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        end = index + 1;
        break;
      }
    }
  }

  assert.ok(
    end > braceStart,
    `Function closing brace not found for: ${functionName}`,
  );
  return source.slice(start, end);
}

function extractStringAwareFunctionSource(
  source: string,
  functionName: string,
): string {
  const start = source.indexOf(`function ${functionName}(`);
  assert.ok(
    start >= 0,
    `Function not found in webview script: ${functionName}`,
  );

  const braceStart = source.indexOf("{", start);
  assert.ok(
    braceStart >= 0,
    `Function opening brace not found for: ${functionName}`,
  );

  const end = findMatchingBraceEnd(source, braceStart);
  assert.ok(
    end > braceStart,
    `Function closing brace not found for: ${functionName}`,
  );
  return source.slice(start, end);
}

function extractVarAssignment(source: string, varName: string): string {
  // Escape varName so that special regex characters don't cause mismatches.
  const escapedName = varName.replace(/[.+*?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`var\\s+${escapedName}\\s*=\\s*[^;]+;`);
  const match = source.match(pattern);
  assert.ok(
    match?.[0],
    `Variable assignment not found in webview script: ${varName}`,
  );
  return match![0];
}

function loadWebviewSanitizeFunction(
  redactedPlaceholder = "[REDACTED]",
): (message: string) => string {
  const scriptPath = path.resolve(
    __dirname,
    "../../../media/schedulerWebview.js",
  );
  const source = fs.readFileSync(scriptPath, "utf8");

  const snippet = [
    extractVarAssignment(source, "MAX_SANITIZE_OUTPUT_CHARS"),
    extractVarAssignment(source, "MAX_SANITIZE_INPUT_CHARS"),
    extractVarAssignment(source, "REDACTED_PLACEHOLDER"),
    extractFunctionSource(source, "basenameAny"),
    extractFunctionSource(source, "basenameFromPathLike"),
    extractFunctionSource(source, "sanitizeSensitiveDetails"),
    extractFunctionSource(source, "sanitizeAbsolutePaths"),
    "REDACTED_PLACEHOLDER = __redactedPlaceholder;",
    "return sanitizeAbsolutePaths;",
  ].join("\n");

  const factory = new Function("URL", "__redactedPlaceholder", snippet) as (
    urlCtor: typeof URL,
    placeholder: string,
  ) => (message: string) => string;

  return factory(URL, redactedPlaceholder);
}

function loadWebviewStrictIntervalCronFunction(): (
  totalMinutes: number,
) => string {
  const scriptPath = path.resolve(
    __dirname,
    "../../../media/schedulerWebview.js",
  );
  const source = fs.readFileSync(scriptPath, "utf8");

  const snippet = [
    extractFunctionSource(source, "buildStrictIntervalCron"),
    "return buildStrictIntervalCron;",
  ].join("\n");

  const factory = new Function(snippet) as () => (
    totalMinutes: number,
  ) => string;
  return factory();
}

function loadWebviewFriendlyCronExpressionFunction(): (values: {
  selection?: string;
  interval?: string | number;
  minute?: string | number;
  hour?: string | number;
  dow?: string | number;
  dom?: string | number;
}) => string | null {
  const scriptPath = path.resolve(
    __dirname,
    "../../../media/schedulerWebview.js",
  );
  const source = fs.readFileSync(scriptPath, "utf8");

  const snippet = [
    extractFunctionSource(source, "boundedNumber"),
    extractStringAwareFunctionSource(source, "buildStrictIntervalCron"),
    extractStringAwareFunctionSource(source, "buildFriendlyCronExpression"),
    "return buildFriendlyCronExpression;",
  ].join("\n");

  const factory = new Function(snippet) as () => (values: {
    selection?: string;
    interval?: string | number;
    minute?: string | number;
    hour?: string | number;
    dow?: string | number;
    dom?: string | number;
  }) => string | null;
  return factory();
}

function loadWebviewCronSummaryFunction(): (expression: string) => string {
  const scriptPath = path.resolve(
    __dirname,
    "../../../media/schedulerWebview.js",
  );
  const source = fs.readFileSync(scriptPath, "utf8");

  const strings = {
    daySun: messages.daySun(),
    dayMon: messages.dayMon(),
    dayTue: messages.dayTue(),
    dayWed: messages.dayWed(),
    dayThu: messages.dayThu(),
    dayFri: messages.dayFri(),
    daySat: messages.daySat(),
    labelFriendlyFallback: messages.labelFriendlyFallback(),
    cronPreviewEveryNMinutes: messages.cronPreviewEveryNMinutes(),
    cronPreviewEveryHour: messages.cronPreviewEveryHour(),
    cronPreviewEveryNHours: messages.cronPreviewEveryNHours(),
    cronPreviewMultipleExpressions: messages.cronPreviewMultipleExpressions(),
    cronPreviewHourlyAtMinute: messages.cronPreviewHourlyAtMinute(),
    cronPreviewDailyAt: messages.cronPreviewDailyAt(),
    cronPreviewWeekdaysAt: messages.cronPreviewWeekdaysAt(),
    cronPreviewWeeklyOnAt: messages.cronPreviewWeeklyOnAt(),
    cronPreviewMonthlyOnAt: messages.cronPreviewMonthlyOnAt(),
  };
  const friendlyIntervalMinutes = [
    1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 15, 16, 18, 20, 24, 30, 32, 36, 40, 45, 48,
    60, 72, 80, 90, 96, 120, 180, 240, 360, 480, 720, 1440,
  ];

  const snippet = [
    "var strings = __strings;",
    "var friendlyIntervalMinutes = __friendlyIntervalMinutes;",
    extractVarAssignment(source, "dayNames"),
    extractFunctionSource(source, "padNumber"),
    extractFunctionSource(source, "normalizeDow"),
    extractFunctionSource(source, "formatTime"),
    extractFunctionSource(source, "splitCronLines"),
    extractFunctionSource(source, "normalizeCronExpressionForCompare"),
    extractStringAwareFunctionSource(source, "formatIntervalLabel"),
    extractStringAwareFunctionSource(source, "buildStrictIntervalCron"),
    extractStringAwareFunctionSource(source, "getStrictIntervalSummary"),
    extractStringAwareFunctionSource(source, "getCronSummary"),
    "return getCronSummary;",
  ].join("\n");

  const factory = new Function(
    "__strings",
    "__friendlyIntervalMinutes",
    snippet,
  ) as (
    webviewStrings: typeof strings,
    intervals: number[],
  ) => (expression: string) => string;
  return factory(strings, friendlyIntervalMinutes);
}

suite("SchedulerWebview Attachment Root Tests", () => {
  const webviewSourcePath = path.resolve(
    __dirname,
    "../../../src/schedulerWebview.ts",
  );

  test("attachment picker offers only the folder the task binds to", () => {
    const source = fs.readFileSync(webviewSourcePath, "utf8");

    assert.ok(
      sourceContainsToken(
        source,
        "const boundPath = this.resolveBoundWorkspacePath(taskId);",
      ),
      "getAttachmentRoots must resolve the bound workspace folder",
    );
    assert.ok(
      !/for \(const folder of vscode\.workspace\.workspaceFolders \?\? \[\]\) \{\s*roots\.push/.test(
        source,
      ),
      "the picker must not offer every workspace folder as a local root",
    );
    assert.ok(
      sourceContainsToken(
        source,
        'return task.scope === "workspace" ? task.workspacePath : undefined;',
      ),
      "a global task must not expose a local attachment root",
    );
  });

  test("attachment messages carry the edited task id", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");
    const occurrences = source.match(/taskId: editingTaskId \|\| undefined/g);

    assert.ok(
      occurrences && occurrences.length >= 3,
      "pick, browse, and open attachment messages must all send the task id",
    );
  });

  test("preferred workspace resolution lives in a single module", () => {
    const srcRoot = path.resolve(__dirname, "../../../src");
    const offenders: string[] = [];

    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "test") {
            walk(full);
          }
          continue;
        }
        if (!entry.name.endsWith(".ts")) {
          continue;
        }
        if (entry.name === "workspaceRoots.ts") {
          continue;
        }
        if (
          fs
            .readFileSync(full, "utf8")
            .includes("activeTextEditor?.document.uri")
        ) {
          offenders.push(entry.name);
        }
      }
    };

    walk(srcRoot);

    assert.deepStrictEqual(
      offenders,
      [],
      "preferred workspace folder resolution must stay in workspaceRoots.ts",
    );
  });

  test("attachment chips render, remove the picked row and honor the limit", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    type StubElement = {
      tagName: string;
      className: string;
      type?: string;
      textContent: string;
      innerHTML: string;
      style: { display: string };
      children: StubElement[];
      attrs: Map<string, string>;
      listeners: Map<string, Array<() => void>>;
      setAttribute(name: string, value: string): void;
      appendChild(child: StubElement): void;
      addEventListener(event: string, handler: () => void): void;
      click(): void;
      focus(): void;
    };

    const focused: StubElement[] = [];
    const makeElement = (tagName: string): StubElement => {
      const element: StubElement = {
        tagName,
        className: "",
        textContent: "",
        innerHTML: "",
        style: { display: "" },
        children: [],
        attrs: new Map<string, string>(),
        listeners: new Map<string, Array<() => void>>(),
        setAttribute: (name, value) => void element.attrs.set(name, value),
        appendChild: (child) => {
          element.children.push(child);
        },
        addEventListener: (event, handler) => {
          const handlers = element.listeners.get(event) ?? [];
          handlers.push(handler);
          element.listeners.set(event, handlers);
        },
        click: () => {
          for (const handler of element.listeners.get("click") ?? []) {
            handler();
          }
        },
        focus: () => void focused.push(element),
      };
      return element;
    };

    const attachmentList = makeElement("ul");
    // The production code clears the list with innerHTML, which a plain object
    // cannot observe, so drop the rendered rows when it is assigned.
    Object.defineProperty(attachmentList, "innerHTML", {
      get: () => "",
      set: () => {
        attachmentList.children.length = 0;
      },
    });
    const attachmentEmpty = makeElement("p");
    const attachmentStatus = makeElement("p");
    const addAttachmentBtn = makeElement("button");

    const documentStub = { createElement: makeElement };
    const posted: Array<Record<string, unknown>> = [];
    const formErrors: string[] = [];
    const webviewStrings = {
      actionOpenAttachment: "Open attachment",
      actionRemoveAttachment: "Remove attachment",
      attachmentAdded: "Attachment added",
      attachmentRemoved: "Attachment removed",
      attachmentLimitExceeded: "Too many attachments",
    };

    const snippet = [
      "function markTaskFormDirty() {}",
      extractFunctionSource(source, "attachmentKey"),
      extractFunctionSource(source, "getAttachmentFileName"),
      extractFunctionSource(source, "announceAttachmentStatus"),
      extractFunctionSource(source, "renderAttachments"),
      extractFunctionSource(source, "setAttachments"),
      extractFunctionSource(source, "addAttachments"),
      "return { setAttachments: setAttachments, addAttachments: addAttachments, getState: function () { return attachmentsState; } };",
    ].join("\n");

    const factory = new Function(
      "document",
      "attachmentList",
      "attachmentEmpty",
      "attachmentStatus",
      "addAttachmentBtn",
      "attachmentsState",
      "maxAttachments",
      "strings",
      "vscode",
      "showFormError",
      "getCurrentScopeValue",
      "editingTaskId",
      snippet,
    ) as (...args: unknown[]) => {
      setAttachments(list: unknown): void;
      addAttachments(list: unknown): void;
      getState(): Array<{ source: string; path: string }>;
    };

    const api = factory(
      documentStub,
      attachmentList,
      attachmentEmpty,
      attachmentStatus,
      addAttachmentBtn,
      [],
      3,
      webviewStrings,
      {
        postMessage: (message: Record<string, unknown>) =>
          void posted.push(message),
      },
      (message: string) => void formErrors.push(message),
      () => "workspace",
      "task-1",
    );

    api.setAttachments([
      { source: "local", path: ".github/instructions/a.instructions.md" },
      { source: "local", path: ".github/instructions/a.instructions.md" },
      { source: "global", path: "prompts/b.prompt.md" },
    ]);

    assert.strictEqual(
      attachmentList.children.length,
      2,
      "duplicate attachments must collapse into a single chip",
    );
    assert.strictEqual(attachmentEmpty.style.display, "none");

    const firstChip = attachmentList.children[0];
    const openBtn = firstChip.children[0];
    assert.strictEqual(
      openBtn.attrs.get("aria-label"),
      "Open attachment: a.instructions.md",
    );
    assert.strictEqual(openBtn.children[0].textContent, "a.instructions.md");
    assert.strictEqual(
      openBtn.children[1].textContent,
      ".github/instructions/a.instructions.md",
      "the chip must show the full relative path next to the file name",
    );

    openBtn.click();
    assert.deepStrictEqual(posted, [
      {
        type: "openAttachment",
        attachment: {
          source: "local",
          path: ".github/instructions/a.instructions.md",
        },
        scope: "workspace",
        taskId: "task-1",
      },
    ]);

    const removeBtn = firstChip.children[1];
    assert.strictEqual(
      removeBtn.attrs.get("aria-label"),
      "Remove attachment: a.instructions.md",
    );
    removeBtn.click();

    assert.deepStrictEqual(
      api.getState().map((item) => item.path),
      ["prompts/b.prompt.md"],
      "removing a chip must drop that entry, not the last one",
    );
    assert.strictEqual(attachmentList.children.length, 1);
    assert.strictEqual(
      attachmentStatus.textContent,
      "Attachment removed: a.instructions.md",
    );
    assert.strictEqual(
      focused[focused.length - 1],
      addAttachmentBtn,
      "focus must land on the add button after a chip is removed",
    );

    api.addAttachments([
      { source: "local", path: "docs/c.md" },
      { source: "global", path: "prompts/b.prompt.md" },
    ]);
    assert.strictEqual(
      api.getState().length,
      2,
      "an already attached file must not be added twice",
    );
    assert.strictEqual(attachmentStatus.textContent, "Attachment added (1)");

    api.addAttachments([
      { source: "local", path: "docs/d.md" },
      { source: "local", path: "docs/e.md" },
    ]);
    assert.strictEqual(
      api.getState().length,
      3,
      "the attachment limit must cap the list",
    );
    assert.deepStrictEqual(formErrors, ["Too many attachments"]);

    api.setAttachments([]);
    assert.strictEqual(attachmentList.children.length, 0);
    assert.strictEqual(
      attachmentEmpty.style.display,
      "block",
      "the empty hint must reappear once the last chip is removed",
    );
  });
});

suite("SchedulerWebview Friendly Cron Builder Tests", () => {
  test("strict interval builder keeps exact single-cron intervals", () => {
    const build = loadWebviewStrictIntervalCronFunction();

    assert.strictEqual(build(20), "*/20 * * * *");
    assert.strictEqual(build(60), "0 * * * *");
    assert.strictEqual(build(120), "0 */2 * * *");
    assert.strictEqual(build(180), "0 */3 * * *");
  });

  test("strict interval builder expands exact multi-line intervals", () => {
    const build = loadWebviewStrictIntervalCronFunction();

    assert.strictEqual(
      build(40),
      [
        "0,40 0,2,4,6,8,10,12,14,16,18,20,22 * * *",
        "20 1,3,5,7,9,11,13,15,17,19,21,23 * * *",
      ].join("\n"),
    );
    assert.strictEqual(
      build(90),
      ["0 0,3,6,9,12,15,18,21 * * *", "30 1,4,7,10,13,16,19,22 * * *"].join(
        "\n",
      ),
    );
  });

  test("strict interval builder rejects inexact standard-cron intervals", () => {
    const build = loadWebviewStrictIntervalCronFunction();

    assert.strictEqual(build(7), "");
    assert.strictEqual(build(25), "");
    assert.strictEqual(build(50), "");
  });

  test("friendly cron expression builder maps selections to cron", () => {
    const build = loadWebviewFriendlyCronExpressionFunction();

    assert.strictEqual(
      build({ selection: "every-n", interval: 20 }),
      "*/20 * * * *",
    );
    assert.strictEqual(
      build({ selection: "hourly", minute: 15 }),
      "15 * * * *",
    );
    assert.strictEqual(
      build({ selection: "daily", hour: 9, minute: 30 }),
      "30 9 * * *",
    );
    assert.strictEqual(
      build({ selection: "weekly", dow: 1, hour: 10, minute: 5 }),
      "5 10 * * 1",
    );
    assert.strictEqual(
      build({ selection: "monthly", dom: 3, hour: 8, minute: 45 }),
      "45 8 3 * *",
    );
  });

  test("friendly cron expression builder preserves cron on unsupported selections", () => {
    const build = loadWebviewFriendlyCronExpressionFunction();

    assert.strictEqual(build({ selection: "" }), null);
    assert.strictEqual(build({ selection: "every-n", interval: 7 }), null);
    assert.strictEqual(
      build({ selection: "every-n", interval: "" }),
      "*/20 * * * *",
    );
  });

  test("friendly cron form uses select controls for bounded fields", () => {
    const webviewSourcePath = path.resolve(
      __dirname,
      "../../../src/schedulerWebview.ts",
    );
    const source = fs.readFileSync(webviewSourcePath, "utf8");

    assert.ok(
      sourceContainsToken(source, '<select id="friendly-interval">'),
      "friendly interval should be a select.",
    );
    assert.ok(
      sourceContainsToken(source, '<select id="friendly-minute">'),
      "friendly minute should be a select.",
    );
    assert.ok(
      sourceContainsToken(source, '<select id="friendly-hour">'),
      "friendly hour should be a select.",
    );
    assert.ok(
      sourceContainsToken(source, "Array.from({ length: 28 }"),
      "monthly day options should default to days 1-28.",
    );
    assert.ok(
      sourceContainsToken(
        source,
        "friendlyIntervalMinutes: FRIENDLY_INTERVAL_MINUTES",
      ),
      "friendly interval options should be passed through initial data.",
    );
  });

  test("crontab.guru button is disabled for multi-line expressions", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    assert.ok(
      sourceContainsToken(source, "splitCronLines(expression).length > 1"),
      "crontab.guru click handler should reject multi-line cron expressions.",
    );
    assert.ok(
      sourceContainsToken(source, "openGuruBtn.disabled = hasMultipleLines"),
      "preview update should disable crontab.guru for multi-line cron expressions.",
    );
  });

  test("friendly cron controls auto-apply without requiring generate", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    assert.ok(
      sourceContainsToken(source, "applyFriendlyCronSelection(true)"),
      "generate button should use the shared friendly cron apply helper.",
    );
    assertTokensInOrder(
      source,
      [
        'friendlyFrequency.addEventListener("change", function (e)',
        "syncFriendlyFrequencySelection();",
        "e.__friendlyFrequencyHandled = true;",
      ],
      "friendly frequency direct handler should auto-apply once and mark the event handled",
    );
    assertTokensInOrder(
      source,
      [
        'target.id === "friendly-frequency"',
        "if (!e.__friendlyFrequencyHandled)",
        "syncFriendlyFrequencySelection();",
      ],
      "delegated frequency fallback should skip events already handled directly",
    );
    assert.ok(
      sourceContainsToken(source, 'target.id === "friendly-frequency"'),
      "delegated frequency fallback should still recognize friendly-frequency.",
    );
    assert.ok(
      sourceContainsToken(source, '"friendly-interval"'),
      "friendly interval changes should auto-apply.",
    );
    assert.ok(
      sourceContainsToken(source, '"friendly-minute"'),
      "friendly minute changes should auto-apply.",
    );
    assert.ok(
      sourceContainsToken(source, '"friendly-hour"'),
      "friendly hour changes should auto-apply.",
    );
    assert.ok(
      sourceContainsToken(source, '"friendly-dow"'),
      "friendly day-of-week changes should auto-apply.",
    );
    assert.ok(
      sourceContainsToken(source, '"friendly-dom"'),
      "friendly day-of-month changes should auto-apply.",
    );
  });

  test("edit mode clears friendly cron selection before loading task cron", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    assertTokensInOrder(
      source,
      [
        "window.editTask = function (id)",
        'if (cronExpression) cronExpression.value = task.cronExpression || "";',
        "updateScheduleMode();",
        'if (cronPreset) cronPreset.value = "";',
        'if (friendlyFrequency) friendlyFrequency.value = "";',
        "updateFriendlyVisibility();",
        "updateCronPreview();",
      ],
      "edit mode should clear stale friendly cron selection before showing task cron",
    );
  });

  test("one-time form validates runAt instead of requiring a cron expression", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    assertTokensInOrder(
      source,
      [
        "function updateScheduleMode()",
        "if (runAtInput) runAtInput.required = once;",
        "if (cronExpression) cronExpression.required = !once;",
        "if (isOneTimeMode() && !taskData.runAt)",
        "if (!isOneTimeMode() && !cronValue)",
      ],
      "one-time form must not reject an empty cron expression",
    );
    assertTokensInOrder(
      source,
      [
        "var parsedRunAt =",
        "var runAtDateParts =",
        "!Number.isFinite(parsedRunAt.getTime())",
        "parsedRunAt.getDate() !== Number(runAtDateParts[3])",
        'failValidation(strings.invalidRunAt || "", runAtInput);',
        "var taskData =",
        "parsedRunAt.toISOString()",
      ],
      "invalid one-time dates must be rejected before ISO conversion",
    );
    const webviewSource = fs.readFileSync(
      path.resolve(__dirname, "../../../src/schedulerWebview.ts"),
      "utf8",
    );
    assert.ok(
      sourceContainsToken(
        webviewSource,
        "invalidRunAt: messages.invalidRunAt()",
      ),
      "one-time date errors must be localized before reaching the form",
    );
    const guardStart = source.indexOf("var parsedRunAt =");
    const guardEnd = source.indexOf("var taskData =", guardStart);
    assert.ok(guardStart >= 0 && guardEnd > guardStart);
    const validate = new Function(
      "runAtInput",
      "failValidation",
      `var strings = { invalidRunAt: "invalid date" }; function isOneTimeMode() { return true; } ${source.slice(guardStart, guardEnd)} return parsedRunAt && parsedRunAt.toISOString();`,
    ) as (
      input: { value: string },
      onInvalid: (message: string, input: { value: string }) => void,
    ) => string | undefined;
    for (const value of ["not-a-date", "2026-02-31T12:00"]) {
      let error = "";
      const input = { value };
      assert.strictEqual(
        validate(input, (message, field) => {
          error = message;
          assert.strictEqual(field, input);
        }),
        undefined,
      );
      assert.strictEqual(error, "invalid date");
    }
    assert.strictEqual(
      validate({ value: "2030-09-26T21:00" }, () =>
        assert.fail("valid date rejected"),
      ),
      new Date("2030-09-26T21:00").toISOString(),
    );
  });

  test("webview cron preview stays aligned with extension display formatter", async () => {
    const { formatCronForDisplay } = await import("../../i18n");
    const summarizeInWebview = loadWebviewCronSummaryFunction();
    const expressions = [
      "*/20 * * * *",
      "0 * * * *",
      "0 */2 * * *",
      "0 9 * * *",
      "0 9 * * 1-5",
      "0 9 * * 1",
      "0 9 1 * *",
      ["0 0,3,6,9,12,15,18,21 * * *", "30 1,4,7,10,13,16,19,22 * * *"].join(
        "\n",
      ),
      "0 0,3 * * *\n30 1,4 * * *",
    ];

    for (const expression of expressions) {
      assert.strictEqual(
        summarizeInWebview(expression),
        formatCronForDisplay(expression),
      );
    }
  });
});

suite("SchedulerWebview model list retry", () => {
  type RetryInternals = {
    panel?: unknown;
    cachedModels: unknown[];
    modelRetryIntervalMs: number;
    modelRetryTimer?: unknown;
    modelRetryCount: number;
    webviewReady: boolean;
    refreshAgentsAndModels(force?: boolean, isModelRetry?: boolean): Promise<void>;
    refreshCachesAndNotifyPanel(force?: boolean): Promise<void>;
    refreshPromptTemplates(force?: boolean): Promise<void>;
  };
  const wv = SchedulerWebview as unknown as RetryInternals;
  const apiModels = [
    { id: "", name: "Default", description: "", vendor: "" },
    { id: "m1", name: "Model 1", description: "x", vendor: "copilot" },
  ] as ModelInfo[];

  async function withCatalog(
    sources: Array<"api" | "fallback">,
    run: (calls: () => number) => Promise<void>,
  ): Promise<void> {
    const descriptor = Object.getOwnPropertyDescriptor(CopilotExecutor, "getAvailableModelsWithSource")!;
    const templates = wv.refreshPromptTemplates;
    const original = {
      panel: wv.panel,
      interval: wv.modelRetryIntervalMs,
      ready: wv.webviewReady,
      models: wv.cachedModels,
    };
    let count = 0;
    Object.defineProperty(CopilotExecutor, "getAvailableModelsWithSource", {
      configurable: true,
      value: async () => {
        const source = sources[Math.min(count, sources.length - 1)];
        count++;
        return source === "api"
          ? { models: apiModels, source }
          : { models: CopilotExecutor.getFallbackModels(), source };
      },
    });
    wv.refreshPromptTemplates = async () => undefined;
    wv.panel = {
      webview: { postMessage: () => Promise.resolve(true) },
      dispose: () => undefined,
    };
    wv.webviewReady = true;
    wv.modelRetryIntervalMs = 10;
    wv.modelRetryCount = 0;
    wv.cachedModels = [];
    try {
      await run(() => count);
    } finally {
      SchedulerWebview.dispose();
      Object.defineProperty(CopilotExecutor, "getAvailableModelsWithSource", descriptor);
      wv.refreshPromptTemplates = templates;
      wv.panel = original.panel;
      wv.modelRetryIntervalMs = original.interval;
      wv.webviewReady = original.ready;
      wv.cachedModels = original.models;
      wv.modelRetryCount = 0;
    }
  }

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  // Fixed waits are too short when the machine is busy, so poll for the end state.
  const waitFor = async (done: () => boolean, timeoutMs = 5000) => {
    const deadline = Date.now() + timeoutMs;
    while (!done() && Date.now() < deadline) await wait(10);
  };

  test("keeps asking while the list is the fallback and stops once it is available", async () => {
    await withCatalog(["fallback", "fallback", "api"], async (calls) => {
      await wv.refreshAgentsAndModels(true);
      await waitFor(() => calls() >= 3 && wv.modelRetryTimer === undefined);
      assert.strictEqual(calls(), 3);
      assert.strictEqual(wv.modelRetryTimer, undefined);
      assert.strictEqual(wv.modelRetryCount, 0);
      assert.ok((wv.cachedModels as ModelInfo[]).some((model) => model.id === "m1"));
    });
  });

  test("gives up after five retries and a manual reload starts over", async () => {
    await withCatalog(["fallback"], async (calls) => {
      await wv.refreshAgentsAndModels(true);
      await waitFor(() => calls() >= 6 && wv.modelRetryTimer === undefined);
      assert.strictEqual(calls(), 6, "one request plus five retries");
      assert.strictEqual(wv.modelRetryTimer, undefined);
      await wv.refreshAgentsAndModels(true);
      await waitFor(() => calls() >= 12 && wv.modelRetryTimer === undefined);
      assert.strictEqual(calls(), 12, "reloading restarts the five retries");
    });
  });

  test("closing the panel stops the retries", async () => {
    // A stalled event loop can fire early retries before the panel closes, so only
    // requests made after the close are counted.
    await withCatalog(["fallback"], async (calls) => {
      await wv.refreshAgentsAndModels(true);
      wv.panel = undefined;
      const atClose = calls();
      await wait(150);
      assert.strictEqual(calls(), atClose);
    });
    await withCatalog(["fallback"], async (calls) => {
      await wv.refreshAgentsAndModels(true);
      SchedulerWebview.dispose();
      const atClose = calls();
      await wait(150);
      assert.strictEqual(calls(), atClose);
      assert.strictEqual(wv.modelRetryTimer, undefined);
    });
  });

  test("only the retry timer's own refresh keeps the retry count; any other forced refresh resets it", async () => {
    await withCatalog(["fallback"], async () => {
      wv.modelRetryIntervalMs = 60_000;
      wv.modelRetryCount = 3;
      await wv.refreshAgentsAndModels(true, true);
      assert.strictEqual(wv.modelRetryCount, 3);
      await wv.refreshAgentsAndModels(true);
      assert.strictEqual(wv.modelRetryCount, 0);
    });
  });

  test("a closed panel is not scheduled to retry at all", async () => {
    await withCatalog(["fallback"], async (calls) => {
      wv.panel = undefined;
      await wv.refreshAgentsAndModels(true);
      await wait(100);
      assert.strictEqual(calls(), 1);
      assert.strictEqual(wv.modelRetryTimer, undefined);
    });
  });
});

suite("SchedulerWebview Message Queue Tests", () => {
  test("Queues messages until ready and flushes (dedup by type)", () => {
    const wv = SchedulerWebview as unknown as {
      panel?: WebviewPanelLike;
      webviewReady?: boolean;
      pendingMessages?: unknown[];
      postMessage?: (message: unknown) => void;
      flushPendingMessages?: () => void;
    };

    const originalPanel = wv.panel;
    const originalReady = wv.webviewReady;
    const originalPending = wv.pendingMessages;

    const sent: unknown[] = [];

    try {
      wv.panel = {
        webview: {
          postMessage: (message: unknown) => {
            sent.push(message);
            return Promise.resolve(true);
          },
        },
      };

      wv.webviewReady = false;
      wv.pendingMessages = [];

      assert.ok(typeof wv.postMessage === "function");
      assert.ok(typeof wv.flushPendingMessages === "function");

      wv.postMessage({ type: "updateTasks", tasks: [1] });
      wv.postMessage({ type: "updateTasks", tasks: [2] });
      wv.postMessage({ type: "updateAgents", agents: ["a"] });

      const queued = wv.pendingMessages as Array<{
        type?: unknown;
        [k: string]: unknown;
      }>;
      assert.strictEqual(queued.length, 2);

      const updateTasks = queued.find((m) => m.type === "updateTasks") as
        | { tasks?: unknown }
        | undefined;
      assert.ok(updateTasks);
      assert.deepStrictEqual(updateTasks?.tasks, [2]);

      wv.webviewReady = true;
      wv.flushPendingMessages();

      assert.strictEqual(sent.length, 2);

      const sentMessages = sent as Array<{
        type?: unknown;
        [k: string]: unknown;
      }>;
      const sentUpdateTasks = sentMessages.find(
        (m) => m.type === "updateTasks",
      ) as { tasks?: unknown } | undefined;
      assert.ok(sentUpdateTasks);
      assert.deepStrictEqual(sentUpdateTasks?.tasks, [2]);

      const sentUpdateAgents = sentMessages.find(
        (m) => m.type === "updateAgents",
      ) as { agents?: unknown } | undefined;
      assert.ok(sentUpdateAgents);
      assert.deepStrictEqual(sentUpdateAgents?.agents, ["a"]);

      assert.strictEqual((wv.pendingMessages ?? []).length, 0);
    } finally {
      wv.panel = originalPanel;
      wv.webviewReady = originalReady;
      wv.pendingMessages = originalPending;
    }
  });

  test("Host catalog replies from a previous webview generation are discarded", async () => {
    const wv = SchedulerWebview as unknown as {
      webviewGeneration: number;
      postMessage(message: unknown): void;
      handleMessage(message: unknown): Promise<void>;
    };
    const originalGeneration = wv.webviewGeneration;
    const originalPost = wv.postMessage;
    const originalList = CopilotExecutor.listAvailableAgentHostModels;
    const posted: unknown[] = [];
    try {
      wv.postMessage = (message) => { posted.push(message); };
      let finishOlder!: () => void;
      CopilotExecutor.listAvailableAgentHostModels = () => new Promise((resolve) => {
        finishOlder = () => resolve([{ id: "old", name: "Old" }]);
      });
      const older = wv.handleMessage({ type: "refreshAgentHostModels" });
      wv.webviewGeneration++;
      CopilotExecutor.listAvailableAgentHostModels = async () => [{ id: "new", name: "New" }];
      await wv.handleMessage({ type: "refreshAgentHostModels" });
      finishOlder();
      await older;
      assert.deepStrictEqual(posted, [
        { type: "updateAgentHostModels", models: [{ id: "new", name: "New" }] },
      ]);
    } finally {
      wv.webviewGeneration = originalGeneration;
      wv.postMessage = originalPost;
      CopilotExecutor.listAvailableAgentHostModels = originalList;
    }
  });

  test("updateTasks message includes workspacePaths and schedule summaries", () => {
    const wv = SchedulerWebview as unknown as {
      panel?: WebviewPanelLike;
      webviewReady?: boolean;
      pendingMessages?: unknown[];
      currentTasks?: unknown[];
      updateTasks?: (tasks: ScheduledTask[]) => void;
    };

    const originalPanel = wv.panel;
    const originalReady = wv.webviewReady;
    const originalPending = wv.pendingMessages;
    const originalTasks = wv.currentTasks;

    const sent: unknown[] = [];

    try {
      wv.panel = {
        webview: {
          postMessage: (message: unknown) => {
            sent.push(message);
            return Promise.resolve(true);
          },
        },
      };
      wv.webviewReady = true;
      wv.pendingMessages = [];

      assert.ok(typeof SchedulerWebview.updateTasks === "function");
      SchedulerWebview.updateTasks([
        {
          id: "task-webview-summary",
          name: "Summary task",
          cronExpression: "*/20 * * * *",
          prompt: "hello",
          enabled: true,
          scope: "workspace",
          promptSource: "inline",
          createdAt: new Date("2026-05-15T00:00:00Z"),
          updatedAt: new Date("2026-05-15T00:00:00Z"),
        },
        {
          id: "task-webview-once",
          name: "Once",
          cronExpression: "",
          runAt: "2030-09-26T12:00:00.000Z",
          afterRun: "disable",
          prompt: "hello",
          enabled: true,
          scope: "global",
          promptSource: "inline",
          createdAt: new Date("2026-05-15T00:00:00Z"),
          updatedAt: new Date("2026-05-15T00:00:00Z"),
        },
      ]);

      assert.strictEqual(sent.length, 1);
      const m = sent[0] as {
        type?: unknown;
        workspacePaths?: unknown;
        tasks?: Array<{ scheduleSummary?: unknown }>;
      };
      assert.strictEqual(m.type, "updateTasks");
      assert.ok(
        Array.isArray(m.workspacePaths),
        "updateTasks message must carry workspacePaths array",
      );
      assert.strictEqual(
        m.tasks?.[0]?.scheduleSummary,
        messages.cronPreviewEveryNMinutes().replace("{n}", "20"),
      );
      assert.ok(
        String(m.tasks?.[1]?.scheduleSummary).startsWith(
          messages.labelRunOnceAt(),
        ),
      );
    } finally {
      wv.panel = originalPanel;
      wv.webviewReady = originalReady;
      wv.pendingMessages = originalPending;
      wv.currentTasks = originalTasks;
    }
  });

  test("updatePromptPreviews keeps the newest resolution per task", () => {
    const wv = SchedulerWebview as unknown as {
      panel?: WebviewPanelLike;
      webviewReady?: boolean;
      pendingMessages?: unknown[];
      promptPreviews?: Map<string, PromptPreview>;
      currentTasks?: ScheduledTask[];
    };
    const originalPanel = wv.panel;
    const originalReady = wv.webviewReady;
    const originalPending = wv.pendingMessages;
    const originalPreviews = wv.promptPreviews;
    const originalTasks = wv.currentTasks;

    try {
      wv.panel = {
        webview: { postMessage: () => Promise.resolve(true) },
      };
      wv.webviewReady = true;
      wv.pendingMessages = [];
      wv.promptPreviews = new Map<string, PromptPreview>();

      const base: PromptPreview = {
        taskId: "preview-task",
        promptPath: ".github/prompts/daily.md",
        promptPathDisplay: "daily.md",
        source: "file",
        hash: "new-hash",
        resolvedAt: "2026-07-30T10:00:00.000Z",
        canOpenPromptFile: true,
        hasSnapshotDiff: true,
        prompt: "new",
      };
      SchedulerWebview.updatePromptPreviews([base]);
      SchedulerWebview.updatePromptPreviews([
        {
          ...base,
          hash: "old-hash",
          prompt: "old",
          resolvedAt: "2026-07-30T09:00:00.000Z",
        },
      ]);

      assert.strictEqual(wv.promptPreviews.get("preview-task")?.prompt, "new");

      SchedulerWebview.updateTasks([
        {
          id: "preview-task",
          name: "Preview task",
          cronExpression: "0 * * * *",
          prompt: "snapshot",
          enabled: true,
          scope: "workspace",
          promptSource: "local",
          promptPath: ".github/prompts/other.md",
          createdAt: new Date("2026-07-30T00:00:00.000Z"),
          updatedAt: new Date("2026-07-30T00:00:00.000Z"),
        },
      ]);
      assert.strictEqual(wv.promptPreviews.has("preview-task"), false);
    } finally {
      wv.panel = originalPanel;
      wv.webviewReady = originalReady;
      wv.pendingMessages = originalPending;
      wv.promptPreviews = originalPreviews;
      wv.currentTasks = originalTasks;
    }
  });
});

suite("SchedulerWebview Test Prompt Routing Tests", () => {
  test("handleMessage forwards testPrompt to callback", async () => {
    const wv = SchedulerWebview as unknown as {
      onTestPromptCallback?: (request: {
        prompt: string;
        agent?: string;
        model?: string;
        modelVendor?: string;
        modelFamily?: string;
        modelVersion?: string;
        agentHostModelId?: string;
        agentHostWorkspaceMode?: "folder" | "worktree";
        chatSession?: "new" | "continue";
        modelFallback?: boolean;
        modelFallbackPolicy?: ModelFallbackPolicy;
        preventAgentHostFallback?: boolean;
        useCopilotCli?: boolean;
        attachments?: Array<{ source: "local" | "global"; path: string }>;
      }) => void;
      handleMessage?: (message: unknown) => Promise<void>;
    };

    const originalCallback = wv.onTestPromptCallback;
    const fallbackPolicy: ModelFallbackPolicy = {
      strategy: "similar",
      chatModel: { id: "fallback", vendor: "chat-vendor" },
      agentHostModelId: "vendor/group/fallback",
    };
    let received:
      | {
          prompt: string;
          agent?: string;
          model?: string;
          agentHostModelId?: string;
          agentHostWorkspaceMode?: "folder" | "worktree";
          chatSession?: "new" | "continue";
          modelFallback?: boolean;
          modelFallbackPolicy?: ModelFallbackPolicy;
          preventAgentHostFallback?: boolean;
          useCopilotCli?: boolean;
          attachments?: Array<{ source: "local" | "global"; path: string }>;
        }
      | undefined;

    try {
      wv.onTestPromptCallback = (request) => {
        received = {
          prompt: request.prompt,
          agent: request.agent,
          model: request.model,
          agentHostModelId: request.agentHostModelId,
          agentHostWorkspaceMode: request.agentHostWorkspaceMode,
          chatSession: request.chatSession,
          modelFallback: request.modelFallback,
          modelFallbackPolicy: request.modelFallbackPolicy,
          preventAgentHostFallback: request.preventAgentHostFallback,
          useCopilotCli: request.useCopilotCli,
          attachments: request.attachments,
        };
      };

      assert.ok(typeof wv.handleMessage === "function");

      await wv.handleMessage?.({
        type: "testPrompt",
        prompt: "hello",
        agent: "@workspace",
        model: "gpt-4o",
        modelVendor: "copilot",
        modelFamily: "gpt-4o",
        modelVersion: "2026-01-01",
        agentHostModelId: "vendor/group/model",
        agentHostWorkspaceMode: "folder",
        chatSession: "continue",
        modelFallback: true,
        modelFallbackPolicy: fallbackPolicy,
        preventAgentHostFallback: true,
        useCopilotCli: true,
        attachments: [{ source: "local", path: "AGENTS.md" }],
      });

      assert.deepStrictEqual(received, {
        prompt: "hello",
        agent: "@workspace",
        model: "gpt-4o",
        agentHostModelId: "vendor/group/model",
        agentHostWorkspaceMode: "folder",
        chatSession: "continue",
        modelFallback: true,
        modelFallbackPolicy: fallbackPolicy,
        preventAgentHostFallback: true,
        useCopilotCli: true,
        attachments: [{ source: "local", path: "AGENTS.md" }],
      });
      await wv.handleMessage?.({
        type: "testPrompt",
        prompt: "disabled",
        modelFallback: false,
        modelFallbackPolicy: fallbackPolicy,
      });
      assert.strictEqual(received?.modelFallback, undefined);
      assert.strictEqual(received?.modelFallbackPolicy, undefined);
    } finally {
      wv.onTestPromptCallback = originalCallback;
    }
  });

  test("handleMessage forwards prompt preview and open-file requests by task id", async () => {
    const wv = SchedulerWebview as unknown as {
      onPromptPreviewRequestCallback?: (taskId: string) => void;
      onOpenPromptFileCallback?: (taskId: string) => void;
      handleMessage?: (message: unknown) => Promise<void>;
    };
    const originalPreview = wv.onPromptPreviewRequestCallback;
    const originalOpen = wv.onOpenPromptFileCallback;
    const calls: string[] = [];

    try {
      wv.onPromptPreviewRequestCallback = (taskId) =>
        calls.push(`preview:${taskId}`);
      wv.onOpenPromptFileCallback = (taskId) => calls.push(`open:${taskId}`);

      await wv.handleMessage?.({
        type: "requestPromptPreview",
        taskId: "task-a",
      });
      await wv.handleMessage?.({ type: "openPromptFile", taskId: "task-a" });

      assert.deepStrictEqual(calls, ["preview:task-a", "open:task-a"]);
    } finally {
      wv.onPromptPreviewRequestCallback = originalPreview;
      wv.onOpenPromptFileCallback = originalOpen;
    }
  });

  test("webviewReady requests previews only for file-backed tasks", async () => {
    const wv = SchedulerWebview as unknown as {
      currentTasks?: ScheduledTask[];
      webviewReady?: boolean;
      pendingMessages?: unknown[];
      onPromptPreviewRequestCallback?: (taskId: string) => void;
      handleMessage?: (message: unknown) => Promise<void>;
    };
    const originalTasks = wv.currentTasks;
    const originalReady = wv.webviewReady;
    const originalPending = wv.pendingMessages;
    const originalPreview = wv.onPromptPreviewRequestCallback;
    const requested: string[] = [];

    try {
      wv.currentTasks = [
        {
          id: "local-task",
          name: "Local",
          cronExpression: "0 * * * *",
          prompt: "snapshot",
          enabled: true,
          scope: "workspace",
          promptSource: "local",
          promptPath: ".github/prompts/local.md",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: "inline-task",
          name: "Inline",
          cronExpression: "0 * * * *",
          prompt: "inline",
          enabled: true,
          scope: "workspace",
          promptSource: "inline",
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ];
      wv.webviewReady = false;
      wv.pendingMessages = [];
      wv.onPromptPreviewRequestCallback = (taskId) => requested.push(taskId);

      await wv.handleMessage?.({ type: "webviewReady" });

      assert.strictEqual(wv.webviewReady, true);
      assert.deepStrictEqual(requested, ["local-task"]);
    } finally {
      wv.currentTasks = originalTasks;
      wv.webviewReady = originalReady;
      wv.pendingMessages = originalPending;
      wv.onPromptPreviewRequestCallback = originalPreview;
    }
  });

  test("webview script includes test button -> testPrompt postMessage flow", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const testButtonClickStart = source.indexOf(
      'testBtn.addEventListener("click"',
    );
    assert.ok(
      testButtonClickStart >= 0,
      "test button click handler was not found.",
    );

    const testButtonBlockStart = source.lastIndexOf(
      "if (testBtn)",
      testButtonClickStart,
    );
    assert.ok(
      testButtonBlockStart >= 0,
      "test button guard block was not found.",
    );

    const testButtonBlockEnd = source.indexOf(
      "if (refreshBtn)",
      testButtonBlockStart,
    );
    assert.ok(
      testButtonBlockEnd > testButtonBlockStart,
      "test button block end anchor was not found. Check refresh button guard in media/schedulerWebview.js",
    );

    const block = source.slice(testButtonBlockStart, testButtonBlockEnd);
    assert.ok(
      sourceContainsToken(block, 'type: "testPrompt"'),
      "test button does not post testPrompt message.",
    );
    assert.ok(
      sourceContainsToken(
        block,
        'failValidation( strings.promptRequired || "",',
      ),
      "empty prompt should show promptRequired error in test button flow.",
    );
  });

  test("template loading helpers also toggle test button disabled state", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const setStart = source.indexOf("function setTemplateLoading(pathValue)");
    const clearStart = source.indexOf(
      "function clearTemplateLoading(pathValue)",
    );
    assert.ok(setStart >= 0, "setTemplateLoading was not found.");
    assert.ok(clearStart > setStart, "clearTemplateLoading was not found.");

    const setBlock = source.slice(setStart, clearStart);
    assert.ok(
      sourceContainsToken(setBlock, "if (testBtn)"),
      "setTemplateLoading should handle testBtn disabled state.",
    );
    assert.ok(
      sourceContainsToken(setBlock, "testBtn.disabled = !!templateLoadingPath"),
      "setTemplateLoading should disable testBtn while loading.",
    );

    // Note: "source" in the search string below is a parameter name in the
    // JS function, not the outer `source` variable (file contents).
    const requestStart = source.indexOf(
      "function requestTemplateLoad(selectedPath, source)",
      clearStart,
    );
    assert.ok(
      requestStart > clearStart,
      "requestTemplateLoad anchor was not found.",
    );
    const clearBlock = source.slice(clearStart, requestStart);
    assert.ok(
      sourceContainsToken(clearBlock, "if (testBtn)"),
      "clearTemplateLoading should handle testBtn disabled state.",
    );
    assert.ok(
      sourceContainsToken(clearBlock, "testBtn.disabled = false"),
      "clearTemplateLoading should re-enable testBtn.",
    );
  });
});

suite("SchedulerWebview failure recovery draft protection", () => {
  class TestElement {
    value = "";
    parent?: TestElement;
    children: TestElement[] = [];
    private readonly listeners = new Map<string, Array<() => void>>();

    set innerHTML(_value: string) { this.children = []; }
    setAttribute(): void {}
    appendChild(child: TestElement): void { this.children.push(child); }

    addEventListener(type: string, listener: () => void): void {
      const current = this.listeners.get(type) ?? [];
      current.push(listener);
      this.listeners.set(type, current);
    }

    fire(type: string): void {
      for (const listener of this.parent?.listeners.get(type) ?? []) listener();
      for (const listener of this.listeners.get(type) ?? []) listener();
    }
  }

  function createDraftHarness() {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const handlerStart = source.indexOf('window.addEventListener("message", function (event) {');
    const handlerEnd = source.indexOf("  // Initial render", handlerStart);
    assert.ok(handlerStart >= 0 && handlerEnd > handlerStart);
    const latestClick = source.indexOf('loadLatestPromptBtn.addEventListener("click"');
    const latestBlock = source.lastIndexOf("if (loadLatestPromptBtn) {", latestClick);
    assert.ok(latestBlock >= 0 && latestClick > latestBlock);

    const form = new TestElement();
    const prompt = new TestElement();
    prompt.parent = form;
    const latest = new TestElement();
    const modelReset = new TestElement();
    const friendlyGenerate = new TestElement();
    const cron = new TestElement();
    const attachmentList = new TestElement();
    const api: {
      posted: Array<Record<string, unknown>>;
      opened: string[];
      tabs: string[];
      errors: string[];
      receiver?: (event: { data: unknown }) => void;
      form: TestElement;
      prompt: TestElement;
      latest: TestElement;
      modelReset: TestElement;
      friendlyGenerate: TestElement;
      cron: TestElement;
      attachmentList: TestElement;
      createElement(): TestElement;
      preview: { source: string; prompt: string } | null;
      scope: string;
    } = {
      posted: [], opened: [], tabs: [], errors: [],
      form, prompt, latest, modelReset, friendlyGenerate, cron,
      attachmentList, createElement: () => new TestElement(),
      preview: { source: "file", prompt: "file content" },
      scope: "workspace",
    };

    const snippets = [
      `var taskForm = api.form, promptTextInput = api.prompt;
       var loadLatestPromptBtn = api.latest, modelConfigurationReset = api.modelReset;
       var friendlyGenerate = api.friendlyGenerate, cronExpression = api.cron;
       var taskFormDirty = false, taskFormRevision = 0, taskFormGeneration = 0;
       var formConfirmationSequence = 0, pendingFormConfirmation = null;
       var promptUserEdited = false, editingTaskId = null;
       var templateLoadingPath = "", templateRequestSequence = 0, activeTemplateRequestId = 0;
       var promptEditRevision = 0, templatePromptEditRevision = 0;
       var templatePromptBaseline = null, pendingSubmit = false, submitBtn = null, testBtn = null;
       var modelConfigurationState = {}, pendingModelReasoningEffort = "", activeConfigurationModel = null;
       var attachmentsState = [], maxAttachments = 10;
       var attachmentList = api.attachmentList, attachmentEmpty = null, addAttachmentBtn = null;
       var templateSelect = { value: "a.prompt.md" };
       var document = {
         querySelector: function() { return { value: "local" }; },
         getElementById: function(id) { return id === "prompt-text" ? api.prompt : null; },
         createElement: api.createElement
       };
       var strings = { taskFormChangedDuringConfirmation: "stale confirmation",
         taskFormFileResultOutdated: "stale file result",
         taskFormSaveInProgress: "saving form", webviewUnknown: "unknown" };
       var vscode = { postMessage: function(message) { api.posted.push(message); } };
       var window = {
         addEventListener: function(_type, listener) { api.receiver = listener; },
         editTask: function(id) { api.opened.push(id); editingTaskId = id; resetTaskFormTracking(); }
       };
       function switchTab(tab) { api.tabs.push(tab); }
       function showFormError(text) { api.errors.push(text); }
       function updatePromptFileNotice() {}
       function getEffectivePromptSource() { return "local"; }
       function getActivePromptFilePreview() { return api.preview; }
       function getCurrentScopeValue() { return api.scope; }
       function announceAttachmentStatus() {}
       function renderModelConfigurationControls() {}
       function applyFriendlyCronSelection() { cronExpression.value = "0 * * * *"; return true; }
       function sanitizeAbsolutePaths(text) { return text; }
       function clearPendingSubmitState() {}`,
      ...[
        "markTaskFormDirty", "resetTaskFormTracking", "requestTaskFormConfirmation",
        "finishTaskFormConfirmation", "openTaskFromNotification", "attachmentKey",
        "getAttachmentFileName", "renderAttachments", "addAttachments",
        "normalizePromptNewlines", "setTemplatePromptBaseline",
        "syncEditingPromptFromPreview", "setTemplateLoading", "clearTemplateLoading",
        "requestTemplateLoad",
      ].map((name) => extractStringAwareFunctionSource(source, name)),
      ...[
        "if (taskForm) {",
        "if (promptTextInput) {",
        "if (modelConfigurationReset) {",
        "if (friendlyGenerate) {",
      ].map((token) => extractBlockFromStartToken(source, token)),
      extractBlockFromStartToken(
        source.slice(latestBlock),
        "if (loadLatestPromptBtn) {",
      ),
      source.slice(handlerStart, handlerEnd),
      `return {
        receive: function(message) { api.receiver({ data: message }); },
        setEditing: function(id) { editingTaskId = id; resetTaskFormTracking(); },
        reset: resetTaskFormTracking,
        sync: syncEditingPromptFromPreview,
        load: requestTemplateLoad,
        clearLoad: clearTemplateLoading,
        setSaving: function(value) { pendingSubmit = value; },
        generation: function() { return taskFormGeneration; },
        activeRequest: function() { return activeTemplateRequestId; },
        loadingPath: function() { return templateLoadingPath; },
        baseline: function() { return templatePromptBaseline; },
        dirty: function() { return taskFormDirty; },
        attachments: function() { return attachmentsState.slice(); }
      };`,
    ].join("\n");
    const factory = new Function("api", snippets) as (state: typeof api) => {
      receive(message: Record<string, unknown>): void;
      setEditing(id: string): void;
      reset(): void;
      sync(): void;
      load(path: string, source: string): void;
      clearLoad(): void;
      setSaving(value: boolean): void;
      generation(): number;
      activeRequest(): number;
      loadingPath(): string;
      baseline(): string | null;
      dirty(): boolean;
      attachments(): Array<{ source: string; path: string }>;
    };
    return { api, client: factory(api) };
  }

  test("protects dirty forms across same-task, cancel, acceptance and stale confirmation", () => {
    const { api, client } = createDraftHarness();
    client.receive({ type: "editTask", taskId: "first", protectUnsavedForm: true });
    assert.deepStrictEqual(api.opened, ["first"]);
    api.form.fire("input");
    client.receive({ type: "editTask", taskId: "first", protectUnsavedForm: true });
    assert.deepStrictEqual(api.opened, ["first"]);
    assert.deepStrictEqual(api.tabs, ["create"]);
    assert.strictEqual(api.posted.length, 0);

    client.receive({ type: "editTask", taskId: "second", protectUnsavedForm: true });
    const cancelled = api.posted.at(-1)!;
    assert.strictEqual(cancelled.kind, "openTask");
    client.receive({ type: "confirmUnsavedFormChangesResult", requestId: cancelled.requestId, confirmed: false });
    assert.deepStrictEqual(api.opened, ["first"]);
    assert.strictEqual(client.dirty(), true);

    client.receive({ type: "editTask", taskId: "second", protectUnsavedForm: true });
    const outdated = api.posted.at(-1)!;
    api.form.fire("change");
    client.receive({ type: "confirmUnsavedFormChangesResult", requestId: outdated.requestId, confirmed: true });
    assert.deepStrictEqual(api.opened, ["first"]);
    assert.deepStrictEqual(api.errors, ["stale confirmation"]);

    client.receive({ type: "editTask", taskId: "second", protectUnsavedForm: true });
    const older = api.posted.at(-1)!;
    client.receive({ type: "editTask", taskId: "third", protectUnsavedForm: true });
    const current = api.posted.at(-1)!;
    client.receive({ type: "confirmUnsavedFormChangesResult", requestId: older.requestId, confirmed: true });
    client.receive({ type: "confirmUnsavedFormChangesResult", requestId: current.requestId, confirmed: true });
    assert.deepStrictEqual(api.opened, ["first", "third"]);
    assert.strictEqual(client.dirty(), false);
  });

  test("does not replace another task's form while its save is pending", () => {
    const { api, client } = createDraftHarness();
    client.setEditing("first");
    api.form.fire("input");
    client.setSaving(true);
    client.receive({ type: "editTask", taskId: "second", protectUnsavedForm: true });
    assert.deepStrictEqual(api.opened, []);
    assert.strictEqual(api.posted.length, 0);
    assert.deepStrictEqual(api.errors, ["saving form"]);

    client.setSaving(false);
    client.receive({ type: "editTask", taskId: "second", protectUnsavedForm: true });
    const confirmation = api.posted.at(-1)!;
    client.setSaving(true);
    client.receive({
      type: "confirmUnsavedFormChangesResult",
      requestId: confirmation.requestId,
      confirmed: true,
    });
    assert.deepStrictEqual(api.opened, []);
    assert.deepStrictEqual(api.errors, ["saving form", "saving form"]);
  });

  test("preserves typed prompt edits on preview updates and confirms replacement", () => {
    const { api, client } = createDraftHarness();
    client.setEditing("first");
    api.prompt.value = "initial";
    client.sync();
    assert.strictEqual(api.prompt.value, "file content");
    assert.strictEqual(client.baseline(), "file content");

    api.prompt.value = "my unsaved prompt";
    api.prompt.fire("input");
    api.preview = { source: "file", prompt: "new file content" };
    client.sync();
    assert.strictEqual(api.prompt.value, "my unsaved prompt");
    client.receive({ type: "showError", text: "unrelated error" });
    assert.strictEqual(client.baseline(), null);
    client.sync();
    assert.strictEqual(api.prompt.value, "my unsaved prompt");
    api.latest.fire("click");
    const cancelled = api.posted.at(-1)!;
    assert.strictEqual(cancelled.kind, "replacePrompt");
    client.receive({ type: "confirmUnsavedFormChangesResult", requestId: cancelled.requestId, confirmed: false });
    assert.strictEqual(api.prompt.value, "my unsaved prompt");

    api.latest.fire("click");
    const accepted = api.posted.at(-1)!;
    api.preview = { source: "file", prompt: "newest file content" };
    client.receive({ type: "confirmUnsavedFormChangesResult", requestId: accepted.requestId, confirmed: true });
    assert.strictEqual(api.prompt.value, "newest file content");
    assert.strictEqual(client.baseline(), "newest file content");
    assert.strictEqual(client.dirty(), true);
    assert.deepStrictEqual(api.errors, ["unrelated error"]);

    api.prompt.value = "another unsaved edit";
    api.prompt.fire("input");
    api.latest.fire("click");
    const unavailable = api.posted.at(-1)!;
    api.preview = null;
    client.receive({ type: "confirmUnsavedFormChangesResult", requestId: unavailable.requestId, confirmed: true });
    assert.strictEqual(api.prompt.value, "another unsaved edit");
    assert.deepStrictEqual(api.errors, ["unrelated error", "stale file result"]);
  });

  test("marks programmatic model, cron and attachment changes as unsaved", () => {
    const { api, client } = createDraftHarness();
    for (const control of [api.modelReset, api.friendlyGenerate]) {
      client.reset();
      control.fire("click");
      assert.strictEqual(client.dirty(), true);
      client.receive({ type: "editTask", taskId: "another", protectUnsavedForm: true });
      assert.strictEqual(api.posted.at(-1)?.kind, "openTask");
    }
    client.reset();
    client.receive({
      type: "attachmentsPicked", formGeneration: client.generation(), scope: "workspace",
      attachments: [{ source: "local", path: "reference.md" }],
    });
    assert.strictEqual(client.dirty(), true);
    assert.deepStrictEqual(client.attachments(), [{ source: "local", path: "reference.md" }]);
    client.reset();
    api.attachmentList.children[0].children[1].fire("click");
    assert.strictEqual(client.dirty(), true);
    assert.deepStrictEqual(client.attachments(), []);
  });

  test("rejects stale file successes and failures without corrupting a newer form or request", () => {
    const { api, client } = createDraftHarness();
    const oldGeneration = client.generation();
    client.reset();
    client.receive({
      type: "attachmentsPicked", formGeneration: oldGeneration, scope: "workspace",
      attachments: [{ source: "local", path: "old.md" }],
    });
    client.receive({
      type: "attachmentsPicked", formGeneration: client.generation(), scope: "global",
      attachments: [{ source: "global", path: "wrong-scope.md" }],
    });
    assert.deepStrictEqual(client.attachments(), []);
    assert.deepStrictEqual(api.errors, ["stale file result", "stale file result"]);

    api.prompt.value = "current draft";
    client.load("a.prompt.md", "local");
    const oldRequest = api.posted.at(-1)!;
    client.load("a.prompt.md", "local");
    const currentRequest = api.posted.at(-1)!;
    client.receive({
      type: "promptTemplateLoaded", path: "a.prompt.md", content: "old",
      formGeneration: oldRequest.formGeneration, templateRequestId: oldRequest.templateRequestId,
    });
    client.receive({
      type: "showError", text: "old error",
      formGeneration: oldRequest.formGeneration, templateRequestId: oldRequest.templateRequestId,
    });
    assert.strictEqual(api.prompt.value, "current draft");
    assert.strictEqual(client.loadingPath(), "a.prompt.md");
    assert.strictEqual(client.activeRequest(), currentRequest.templateRequestId);
    client.receive({
      type: "promptTemplateLoaded", path: "a.prompt.md", content: "current",
      formGeneration: currentRequest.formGeneration, templateRequestId: currentRequest.templateRequestId,
    });
    assert.strictEqual(api.prompt.value, "current");
    assert.strictEqual(client.baseline(), "current");
    assert.strictEqual(client.loadingPath(), "");
  });

  test("replacing a form clears an outstanding template load", () => {
    const { api, client } = createDraftHarness();
    client.load("a.prompt.md", "local");
    const previous = api.posted.at(-1)!;
    assert.strictEqual(client.loadingPath(), "a.prompt.md");

    client.reset();
    assert.strictEqual(client.loadingPath(), "");
    assert.strictEqual(client.activeRequest(), 0);
    api.prompt.value = "new form";
    client.receive({
      type: "promptTemplateLoaded", path: "a.prompt.md", content: "old content",
      formGeneration: previous.formGeneration, templateRequestId: previous.templateRequestId,
    });
    assert.strictEqual(api.prompt.value, "new form");
  });

  test("a template load does not overwrite prompt edits made while it was pending", () => {
    const { api, client } = createDraftHarness();
    client.load("a.prompt.md", "local");
    const request = api.posted.at(-1)!;
    api.prompt.value = "typed while loading";
    api.prompt.fire("input");
    client.receive({
      type: "promptTemplateLoaded", path: "a.prompt.md", content: "late content",
      formGeneration: request.formGeneration, templateRequestId: request.templateRequestId,
    });
    assert.strictEqual(api.prompt.value, "typed while loading");
    assert.strictEqual(client.loadingPath(), "");
    assert.strictEqual(client.activeRequest(), 0);
    assert.strictEqual(client.dirty(), true);
    assert.deepStrictEqual(api.errors, ["stale file result"]);

    client.load("a.prompt.md", "local");
    const next = api.posted.at(-1)!;
    api.form.fire("input");
    client.receive({
      type: "promptTemplateLoaded", path: "a.prompt.md", content: "new content",
      formGeneration: next.formGeneration, templateRequestId: next.templateRequestId,
    });
    assert.strictEqual(api.prompt.value, "new content", "unrelated form edits do not block the load");
  });

  test("a template load does not overwrite an explicitly selected latest prompt", () => {
    const { api, client } = createDraftHarness();
    client.load("a.prompt.md", "local");
    const request = api.posted.at(-1)!;
    api.latest.fire("click");
    assert.strictEqual(api.prompt.value, "file content");
    client.receive({
      type: "promptTemplateLoaded", path: "a.prompt.md", content: "late content",
      formGeneration: request.formGeneration, templateRequestId: request.templateRequestId,
    });
    assert.strictEqual(api.prompt.value, "file content");
    assert.strictEqual(client.loadingPath(), "");
    assert.deepStrictEqual(api.errors, ["stale file result"]);
  });

  test("a template result invalidates a pending discard confirmation", () => {
    const { api, client } = createDraftHarness();
    client.setEditing("first");
    api.form.fire("input");
    client.load("a.prompt.md", "local");
    const request = api.posted.at(-1)!;
    client.receive({ type: "editTask", taskId: "second", protectUnsavedForm: true });
    const confirmation = api.posted.at(-1)!;
    client.receive({
      type: "promptTemplateLoaded", path: "a.prompt.md", content: "loaded after confirmation",
      formGeneration: request.formGeneration, templateRequestId: request.templateRequestId,
    });
    client.receive({ type: "confirmUnsavedFormChangesResult", requestId: confirmation.requestId, confirmed: true });
    assert.strictEqual(api.prompt.value, "loaded after confirmation");
    assert.deepStrictEqual(api.opened, []);
    assert.deepStrictEqual(api.errors, ["stale confirmation"]);
  });

  test("loading equivalent CRLF content does not mark the form dirty", () => {
    const { api, client } = createDraftHarness();
    api.prompt.value = "first line\nsecond line";
    client.load("a.prompt.md", "local");
    const request = api.posted.at(-1)!;
    client.receive({
      type: "promptTemplateLoaded", path: "a.prompt.md", content: "first line\r\nsecond line",
      formGeneration: request.formGeneration, templateRequestId: request.templateRequestId,
    });
    assert.strictEqual(client.dirty(), false);
  });

  test("native confirmation keeps request identity and ignores a replaced webview", async () => {
    const wv = SchedulerWebview as unknown as {
      panel?: WebviewPanelLike;
      webviewGeneration: number;
      postMessage(message: unknown): void;
      handleMessage(message: unknown): Promise<void>;
    };
    const original = {
      panel: wv.panel,
      generation: wv.webviewGeneration,
      post: wv.postMessage,
      warning: vscode.window.showWarningMessage,
    };
    const sent: unknown[] = [];
    const dialogs: Array<{ text: string; options: { modal: boolean }; action: string }> = [];
    let response: string | undefined;
    try {
      wv.panel = { webview: { postMessage: async () => true } };
      wv.postMessage = (message) => { sent.push(message); };
      Object.defineProperty(vscode.window, "showWarningMessage", {
        configurable: true,
        value: async (text: string, options: { modal: boolean }, action: string) => {
          dialogs.push({ text, options, action });
          return response;
        },
      });
      response = messages.actionDiscardAndOpen();
      await wv.handleMessage({ type: "confirmUnsavedFormChanges", kind: "openTask", requestId: 7 });
      response = undefined;
      await wv.handleMessage({ type: "confirmUnsavedFormChanges", kind: "replacePrompt", requestId: 8 });
      assert.deepStrictEqual(sent, [
        { type: "confirmUnsavedFormChangesResult", requestId: 7, confirmed: true },
        { type: "confirmUnsavedFormChangesResult", requestId: 8, confirmed: false },
      ]);
      assert.deepStrictEqual(dialogs, [
        { text: messages.confirmDiscardTaskFormEdits(), options: { modal: true }, action: messages.actionDiscardAndOpen() },
        { text: messages.confirmReplacePromptEdits(), options: { modal: true }, action: messages.actionReplacePrompt() },
      ]);

      let finish!: (value: string) => void;
      Object.defineProperty(vscode.window, "showWarningMessage", {
        configurable: true,
        value: () => new Promise<string>((resolve) => { finish = resolve; }),
      });
      const pending = wv.handleMessage({ type: "confirmUnsavedFormChanges", kind: "openTask", requestId: 9 });
      wv.webviewGeneration++;
      finish(messages.actionDiscardAndOpen());
      await pending;
      assert.strictEqual(sent.length, 2);
    } finally {
      wv.panel = original.panel;
      wv.webviewGeneration = original.generation;
      wv.postMessage = original.post;
      Object.defineProperty(vscode.window, "showWarningMessage", { configurable: true, value: original.warning });
    }
  });

  test("protected edit and attachment results retain their request context in the host", async () => {
    const wv = SchedulerWebview as unknown as {
      panel?: WebviewPanelLike;
      webviewGeneration: number;
      postMessage(message: unknown): void;
      handleMessage(message: unknown): Promise<void>;
      getAttachmentRoots(): unknown[];
      pickAttachmentsWithQuickPick(): Promise<Array<{ source: string; path: string }>>;
    };
    const original = {
      panel: wv.panel, generation: wv.webviewGeneration, post: wv.postMessage,
      roots: wv.getAttachmentRoots, pick: wv.pickAttachmentsWithQuickPick,
    };
    const sent: unknown[] = [];
    try {
      wv.panel = { webview: { postMessage: async () => true } };
      wv.postMessage = (message) => { sent.push(message); };
      SchedulerWebview.editTask("task-1", true);
      assert.deepStrictEqual(sent.shift(), {
        type: "editTask", taskId: "task-1", protectUnsavedForm: true,
      });

      wv.getAttachmentRoots = () => [{}];
      let finish!: (value: Array<{ source: string; path: string }>) => void;
      wv.pickAttachmentsWithQuickPick = () => new Promise((resolve) => { finish = resolve; });
      const oldPick = wv.handleMessage({
        type: "pickAttachments", scope: "workspace", existing: [], formGeneration: 4,
      });
      wv.webviewGeneration++;
      finish([{ source: "local", path: "old.md" }]);
      await oldPick;
      assert.deepStrictEqual(sent, []);
      wv.pickAttachmentsWithQuickPick = async () => [{ source: "local", path: "new.md" }];
      await wv.handleMessage({
        type: "pickAttachments", scope: "workspace", existing: [], formGeneration: 5,
      });
      assert.deepStrictEqual(sent, [{
        type: "attachmentsPicked", scope: "workspace", formGeneration: 5,
        attachments: [{ source: "local", path: "new.md" }],
      }]);
    } finally {
      wv.panel = original.panel;
      wv.webviewGeneration = original.generation;
      wv.postMessage = original.post;
      wv.getAttachmentRoots = original.roots;
      wv.pickAttachmentsWithQuickPick = original.pick;
    }
  });
});

suite("SchedulerWebview Script Contract Tests", () => {
  test("Edit form delete button is wired with delete-availability guard", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const expectedTokens = [
      'var editDeleteBtn = document.getElementById("edit-delete-btn")',
      "var editingTaskCanDelete = false",
      "editingTaskCanDelete =",
      "setEditingMode(id, { canDelete: canDeleteInEdit });",
      "if (!editingTaskId || !editingTaskCanDelete)",
      "window.deleteTask(editingTaskId)",
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(source, token),
        `Expected token not found for edit delete wiring: ${token}`,
      );
    }
  });

  test("updateTasks message refreshes workspacePaths and edit delete state", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const updateTasksStart = source.indexOf('case "updateTasks":');
    assert.ok(updateTasksStart >= 0, "updateTasks case was not found.");

    const updateAgentsStart = source.indexOf(
      'case "updateAgents":',
      updateTasksStart,
    );
    assert.ok(
      updateAgentsStart > updateTasksStart,
      "updateTasks case end anchor was not found.",
    );

    const updateTasksSource = source.slice(updateTasksStart, updateAgentsStart);

    const expectedTokens = [
      "if (Array.isArray(message.workspacePaths))",
      "workspacePaths = message.workspacePaths.filter(Boolean);",
      "if (editingTaskId)",
      "setEditingMode(null);",
      "setEditingMode(editingTaskId, { canDelete: canDeleteInEdit });",
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(updateTasksSource, token),
        `Expected token not found in updateTasks flow: ${token}`,
      );
    }
  });

  test("refreshFormDefaults posts bounded defaults to the webview", () => {
    const wv = SchedulerWebview as unknown as {
      panel?: WebviewPanelLike;
      webviewReady?: boolean;
      pendingMessages?: unknown[];
      refreshFormDefaults?: () => void;
    };
    const originalPanel = wv.panel;
    const originalReady = wv.webviewReady;
    const originalPending = wv.pendingMessages;
    const originalGetConfiguration = vscode.workspace.getConfiguration;
    const sent: unknown[] = [];

    try {
      wv.panel = {
        webview: {
          postMessage: (message: unknown) => {
            sent.push(message);
            return Promise.resolve(true);
          },
        },
      };
      wv.webviewReady = true;
      wv.pendingMessages = [];

      (
        vscode.workspace as typeof vscode.workspace & {
          getConfiguration: typeof vscode.workspace.getConfiguration;
        }
      ).getConfiguration = (() => {
        return {
          get<T>(section: string, defaultValue?: T): T {
            if (section === "defaultScope") {
              return "global" as T;
            }
            if (section === "autoModeDefault") {
              return true as T;
            }
            if (section === "chatSession") {
              return "new" as T;
            }
            if (section === "jitterSeconds") {
              return 9999 as T;
            }
            return defaultValue as T;
          },
        } as vscode.WorkspaceConfiguration;
      }) as typeof vscode.workspace.getConfiguration;

      assert.ok(typeof wv.refreshFormDefaults === "function");
      wv.refreshFormDefaults();

      assert.strictEqual(sent.length, 1);
      assert.deepStrictEqual(sent[0], {
        type: "updateDefaults",
        defaultScope: "global",
        defaultAutoMode: true,
        defaultChatSession: "new",
        defaultChatSessionNote: messages.webviewChatSessionNote(
          messages.labelChatSessionNew(),
        ),
        defaultJitterSeconds: 1800,
      });
    } finally {
      (
        vscode.workspace as typeof vscode.workspace & {
          getConfiguration: typeof vscode.workspace.getConfiguration;
        }
      ).getConfiguration = originalGetConfiguration;
      wv.panel = originalPanel;
      wv.webviewReady = originalReady;
      wv.pendingMessages = originalPending;
    }
  });

  test("skill picker is wired into the form and its helpers behave", () => {
    const script = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const html = fs.readFileSync(
      path.resolve(__dirname, "../../../src/schedulerWebview.ts"),
      "utf8",
    );
    for (const token of [
      'var skillSelect = document.getElementById("skill-select");',
      "skillRef: getSelectedSkillRefForSubmit(promptSourceValue),",
      "skillTemplates = Array.isArray(message.skills) ? message.skills : [];",
      "selectedSkillRef = normalizeSkillRefClient(task.skillRef);",
      "selectedSkillRef = null;",
      "getEffectivePromptSource()",
      "updateTemplateGroupVisibility(effectiveSource);",
    ]) {
      assert.ok(
        sourceContainsToken(script, token),
        `Expected token not found in schedulerWebview.js: ${token}`,
      );
    }
    assert.ok(html.includes('id="skill-select-group"'));
    assert.ok(html.includes('id="skill-show-all"'));
    // The kind/description note must be read with the select and when it changes.
    assert.ok(
      html.includes('<select id="skill-select" aria-describedby="skill-detail">'),
    );
    assert.ok(
      html.includes(
        'id="skill-detail" role="status" aria-live="polite" aria-atomic="true"',
      ),
    );

    const helpers = new Function(
      [
        extractFunctionSource(script, "promptInvokesSkill"),
        extractFunctionSource(script, "normalizeSkillRefClient"),
        "return { promptInvokesSkill, normalizeSkillRefClient };",
      ].join("\n"),
    )() as {
      promptInvokesSkill: (text: string, name: string) => boolean;
      normalizeSkillRefClient: (ref: unknown) => unknown;
    };
    assert.strictEqual(helpers.promptInvokesSkill("/my-skill a b", "my-skill"), true);
    assert.strictEqual(helpers.promptInvokesSkill("  /my-skill", "my-skill"), true);
    assert.strictEqual(helpers.promptInvokesSkill("/my-skill\nx", "my-skill"), true);
    assert.strictEqual(helpers.promptInvokesSkill("/my-skills x", "my-skill"), false);
    assert.strictEqual(helpers.promptInvokesSkill("run /my-skill", "my-skill"), false);
    assert.deepStrictEqual(
      helpers.normalizeSkillRefClient({
        name: "a",
        scope: "user",
        root: ".copilot/skills",
        extra: 1,
      }),
      { name: "a", scope: "user", root: ".copilot/skills" },
    );
    assert.strictEqual(helpers.normalizeSkillRefClient({ name: "a", scope: "x", root: "r" }), null);
    assert.strictEqual(helpers.normalizeSkillRefClient(null), null);
  });

  test("skill picker shows explicit skills first, keeps the selected skill visible, and replaces only an earlier skill command", () => {
    const script = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const names = [
      "skillKey",
      "getSkillScopeFilter",
      "getVisibleSkills",
      "skillScopeLabel",
      "updateSkillDetail",
      "updateSkillGroupVisibility",
      "renderSkillOption",
      "renderSkillOptionList",
      "renderSkillOptions",
      "applySkillToPrompt",
      "escapeHtml",
      "escapeAttr",
    ];
    const factory = new Function(
      "document",
      "Event",
      [
        'var strings = { placeholderSelectSkill: "Pick", skillScopeWorkspace: "workspace", skillScopeUser: "user", skillGroupExplicit: "Only when invoked", skillGroupAuto: "Also automatic", skillKindExplicit: "Only when invoked", skillKindAuto: "May also run on its own" };',
        "var LEADING_SLASH_COMMAND = /^\\/[A-Za-z0-9][\\w.:-]*(?=\\s|$)/;",
        "var skillTemplates = [];",
        "var selectedSkillRef = null;",
        "var skillsEnabled = true;",
        "var skillShowAllInput = { checked: false };",
        'var skillSelect = { innerHTML: "", value: "" };',
        'var skillDetail = { textContent: "", style: {} };',
        'var skillSelectGroup = { style: { display: "none" } };',
        'var promptTextInput = { value: "", dispatchEvent: function () { inputEvents += 1; } };',
        "var inputEvents = 0;",
        "function rescueFocusFrom() {}",
        ...names.map((name) => extractFunctionSource(script, name)),
        "return {",
        "  setSkills: function (value) { skillTemplates = value; },",
        "  select: function (value) { selectedSkillRef = value; },",
        "  setEnabled: function (value) { skillsEnabled = value; },",
        "  showAll: function (value) { skillShowAllInput.checked = value; },",
        "  prompt: promptTextInput,",
        "  group: skillSelectGroup,",
        "  detail: skillDetail,",
        "  select$: skillSelect,",
        "  events: function () { return inputEvents; },",
        "  getVisibleSkills: getVisibleSkills,",
        "  renderSkillOptions: renderSkillOptions,",
        "  applySkillToPrompt: applySkillToPrompt,",
        "};",
      ].join("\n"),
    );
    let radioValue = "inline";
    const fakeDocument = {
      createElement: () => {
        let text = "";
        return {
          set textContent(value: string) {
            text = value;
          },
          get innerHTML() {
            return text
              .replace(/&/g, "&amp;")
              .replace(/</g, "&lt;")
              .replace(/>/g, "&gt;");
          },
        };
      },
      querySelector: () => ({ value: radioValue }),
    };
    const api = factory(fakeDocument, class FakeEvent {}) as {
      setSkills: (value: unknown[]) => void;
      select: (value: unknown) => void;
      setEnabled: (value: boolean) => void;
      showAll: (value: boolean) => void;
      prompt: { value: string };
      group: { style: { display: string } };
      detail: { textContent: string; style: { display?: string } };
      select$: { innerHTML: string };
      events: () => number;
      getVisibleSkills: () => Array<{ name: string }>;
      renderSkillOptions: () => void;
      applySkillToPrompt: (name: string) => void;
    };

    const explicit = {
      name: "weekly-report",
      scope: "workspace",
      root: ".github/skills",
      description: "Weekly <report>",
      argumentHint: "[team]",
      explicit: true,
    };
    const open = {
      name: "triage",
      scope: "user",
      root: "~/.copilot/skills",
      description: "",
      explicit: false,
    };

    api.setSkills([explicit, open]);
    assert.deepStrictEqual(
      api.getVisibleSkills().map((skill) => skill.name),
      ["weekly-report"],
      "only explicit skills are listed by default",
    );
    api.showAll(true);
    assert.strictEqual(api.getVisibleSkills().length, 2);
    api.showAll(false);

    api.select({ name: "triage", scope: "user", root: "~/.copilot/skills" });
    assert.deepStrictEqual(
      api.getVisibleSkills().map((skill) => skill.name),
      ["weekly-report", "triage"],
      "the selected skill stays listed even when it is not explicit",
    );

    api.renderSkillOptions();
    assert.strictEqual(api.group.style.display, "block");
    assert.ok(api.select$.innerHTML.includes("/weekly-report (workspace)"));
    assert.ok(api.select$.innerHTML.includes("/triage (user)"));
    assert.strictEqual(
      api.detail.textContent,
      "May also run on its own",
      "a selected skill without a description still states its kind",
    );
    assert.strictEqual(api.detail.style.display, "block");
    const grouped = api.select$.innerHTML;
    assert.ok(
      grouped.indexOf('<optgroup label="Only when invoked">') <
        grouped.indexOf("/weekly-report (workspace)") &&
        grouped.indexOf("/weekly-report (workspace)") <
          grouped.indexOf('<optgroup label="Also automatic">') &&
        grouped.indexOf('<optgroup label="Also automatic">') <
          grouped.indexOf("/triage (user)"),
      "both kinds listed together are split under their own headings",
    );

    api.select(null);
    api.renderSkillOptions();
    assert.strictEqual(
      api.select$.innerHTML.includes("<optgroup"),
      false,
      "a single kind stays a flat list",
    );

    api.select({ name: "weekly-report", scope: "workspace", root: ".github/skills" });
    api.renderSkillOptions();
    assert.strictEqual(
      api.detail.textContent,
      "Only when invoked — Weekly <report> — [team]",
    );

    api.setEnabled(false);
    api.renderSkillOptions();
    assert.strictEqual(api.group.style.display, "none");
    api.setEnabled(true);

    api.select(null);
    api.showAll(true);
    radioValue = "local";
    assert.deepStrictEqual(
      api.getVisibleSkills().map((skill) => skill.name),
      ["weekly-report"],
      "Local lists workspace skills only",
    );
    radioValue = "global";
    assert.deepStrictEqual(
      api.getVisibleSkills().map((skill) => skill.name),
      ["triage"],
      "Global lists user skills only",
    );
    api.setSkills([]);
    api.renderSkillOptions();
    assert.strictEqual(
      api.group.style.display,
      "block",
      "the Local/Global list stays visible when it is empty",
    );
    radioValue = "inline";
    api.setSkills([explicit, open]);
    api.showAll(false);
    api.select({ name: "weekly-report", scope: "workspace", root: ".github/skills" });

    api.prompt.value = "";
    api.applySkillToPrompt("weekly-report");
    assert.strictEqual(api.prompt.value, "/weekly-report ");

    api.prompt.value = "/weekly-report team-a\nsecond line";
    api.applySkillToPrompt("triage");
    assert.strictEqual(
      api.prompt.value,
      "/triage team-a\nsecond line",
      "an earlier skill command is replaced and the arguments are kept",
    );

    api.prompt.value = "  /plan write the report";
    api.applySkillToPrompt("weekly-report");
    assert.strictEqual(
      api.prompt.value,
      "/weekly-report /plan write the report",
      "a command that is not a known skill is kept as an argument",
    );

    api.prompt.value = "Summarize the week";
    api.applySkillToPrompt("weekly-report");
    assert.strictEqual(api.prompt.value, "/weekly-report Summarize the week");
    assert.strictEqual(api.events(), 4, "each insertion notifies the form");
  });

  test("model fallback checkbox is wired through the form, edit mode, reset and payload", () => {
    const script = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const html = fs.readFileSync(
      path.resolve(__dirname, "../../../src/schedulerWebview.ts"),
      "utf8",
    );
    for (const token of [
      'var modelFallbackInput = document.getElementById("model-fallback");',
      "modelFallback: source.modelFallback === true,",
      "modelFallback: modelFallbackInput",
      'getSavedTaskField("modelFallback", false) === true',
      "setModelFallbackSelection(null);",
      "setModelFallbackSelection(task);",
      "modelFallbackPolicy: getModelFallbackPolicyForSubmit()",
      'var useCopilotCliInput = document.getElementById("use-copilot-cli");',
      "useCopilotCli: source.useCopilotCli === true,",
      "useCopilotCli: getUseCopilotCliForSubmit(),",
      "if (useCopilotCliInput) useCopilotCliInput.checked = false;",
      "useCopilotCliInput.checked = task.useCopilotCli === true;",
      'var allowSchedulerToolsInput = document.getElementById("allow-scheduler-tools");',
      "allowSchedulerTools: source.allowSchedulerTools === true,",
      "if (allowSchedulerToolsInput) allowSchedulerToolsInput.checked = false;",
      "allowSchedulerToolsInput.checked = task.allowSchedulerTools === true;",
    ]) {
      assert.ok(
        sourceContainsToken(script, token),
        `Expected token not found in schedulerWebview.js: ${token}`,
      );
    }
    assert.match(html, /<input type="checkbox" id="model-fallback"[^>]* checked>/);
    assert.ok(html.includes("strings.webviewModelFallbackNote"));
    assert.ok(html.includes('id="use-copilot-cli"'));
    assert.ok(html.includes("strings.webviewUseCopilotCliNote"));
    assert.ok(html.includes('id="allow-scheduler-tools"'));
    assert.ok(html.includes("strings.webviewAllowSchedulerToolsNote"));

    // "Test prompt" must take the same route as the saved task, or testing would not show what a run does.
    const testPromptStart = script.indexOf('type: "testPrompt"');
    const testPromptEnd = script.indexOf("attachments: attachmentsState", testPromptStart);
    assert.ok(testPromptStart > 0 && testPromptEnd > testPromptStart);
    assert.ok(
      script
        .slice(testPromptStart, testPromptEnd)
        .includes("useCopilotCli: getUseCopilotCliForSubmit(),"),
    );
    assert.ok(
      script
        .slice(testPromptStart, testPromptEnd)
        .includes('getSavedTaskField("allowSchedulerTools", false) === true'),
    );
    const webviewHost = fs.readFileSync(
      path.resolve(__dirname, "../../../src/schedulerWebview.ts"),
      "utf8",
    );
    const hostStart = webviewHost.indexOf('case "testPrompt":');
    assert.ok(hostStart >= 0);
    assert.ok(
      webviewHost
        .slice(hostStart)
        .split(/\n\s*(?:case |default:)/, 1)[0]
        .includes("message.useCopilotCli === true"),
    );
    assert.ok(
      webviewHost
        .slice(hostStart)
        .split(/\n\s*(?:case |default:)/, 1)[0]
        .includes("message.allowSchedulerTools === true"),
    );
  });

  test("CLI marker follows the visible control and current selection", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const control = { checked: true };
    const controls = { hidden: false };
    const marker = { hidden: true };
    const details = { open: false };
    const factory = new Function(
      "useCopilotCliInput",
      "editingTaskSnapshot",
      "copilotCliControls",
      "copilotCliConfigured",
      "advancedSettings",
      "advancedSummary",
      "rescueFocusFrom",
      [
        "var showCopilotCliControls = false;",
        extractFunctionSource(source, "getSavedTaskField"),
        extractFunctionSource(source, "getUseCopilotCliForSubmit"),
        extractFunctionSource(source, "updateCliControlVisibility"),
        "return { update: updateCliControlVisibility, show: function (value) { showCopilotCliControls = value; } };",
      ].join("\n"),
    );
    const visibility = factory(
      control,
      { useCopilotCli: true },
      controls,
      marker,
      details,
      null,
      () => undefined,
    ) as { update: () => void; show: (value: boolean) => void };
    visibility.update();
    assert.strictEqual(controls.hidden, true);
    assert.strictEqual(marker.hidden, false);

    visibility.show(true);
    visibility.update();
    assert.strictEqual(controls.hidden, false);
    assert.strictEqual(marker.hidden, false, "collapsed Advanced still hides the control");
    details.open = true;
    visibility.update();
    assert.strictEqual(marker.hidden, true);
    control.checked = false;
    details.open = false;
    visibility.update();
    assert.strictEqual(marker.hidden, true, "an unchecked draft must not claim CLI is selected");

    const unrendered = factory(
      null,
      { useCopilotCli: true },
      null,
      marker,
      details,
      null,
      () => undefined,
    ) as { update: () => void };
    unrendered.update();
    assert.strictEqual(marker.hidden, false, "unrendered saved CLI still needs a marker");
  });

  test("display setting updates preserve dirty create and edit fields", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const start = source.indexOf('case "updateDisplaySettings":');
    const end = source.indexOf("break;", start);
    assert.ok(start >= 0 && end > start);
    const branch = source.slice(start, end + "break;".length);
    const dirty = {
      name: { value: "dirty name" },
      jitter: { value: "17" },
      autoMode: { checked: true },
      cli: { checked: true },
    };
    const controls = { hidden: true };
    const marker = { hidden: true };
    const details = { open: false };
    const unexpectedReset = () => assert.fail("display-only update reset form data");
    const factory = new Function(
      "useCopilotCliInput",
      "editingTaskSnapshot",
      "copilotCliControls",
      "copilotCliConfigured",
      "advancedSettings",
      "advancedSummary",
      "rescueFocusFrom",
      "resetForm",
      "applyUpdatedDefaultsToCreateForm",
      [
        "var showCopilotCliControls = false;",
        extractFunctionSource(source, "getSavedTaskField"),
        extractFunctionSource(source, "getUseCopilotCliForSubmit"),
        extractFunctionSource(source, "updateCliControlVisibility"),
        `return function (message) { switch (message.type) { ${branch} } };`,
      ].join("\n"),
    );
    for (const snapshot of [null, { useCopilotCli: true }]) {
      const receive = factory(
        dirty.cli,
        snapshot,
        controls,
        marker,
        details,
        null,
        () => undefined,
        unexpectedReset,
        unexpectedReset,
      ) as (message: { type: string; showCopilotCliControls: boolean }) => void;
      receive({ type: "updateDisplaySettings", showCopilotCliControls: true });
      assert.strictEqual(controls.hidden, false);
      receive({ type: "updateDisplaySettings", showCopilotCliControls: false });
      assert.strictEqual(controls.hidden, true);
      assert.strictEqual(marker.hidden, false);
      assert.deepStrictEqual(dirty, {
        name: { value: "dirty name" },
        jitter: { value: "17" },
        autoMode: { checked: true },
        cli: { checked: true },
      });
    }
  });

  test("the timeout selector submits inherit, off or on and restores a saved value", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const mode = { value: "inherit" };
    const minutes = { value: "" };
    const group = { hidden: true };
    const factory = new Function(
      "taskTimeoutModeSelect",
      "taskTimeoutMinutesInput",
      "taskTimeoutMinutesGroup",
      "editingTaskSnapshot",
      [
        extractFunctionSource(source, "boundedNumber"),
        extractFunctionSource(source, "getSavedTaskField"),
        extractFunctionSource(source, "updateTaskTimeoutControls"),
        extractFunctionSource(source, "setTaskTimeoutSelection"),
        extractFunctionSource(source, "getTimeoutForSubmit"),
        "return { submit: getTimeoutForSubmit, restore: setTaskTimeoutSelection, update: updateTaskTimeoutControls };",
      ].join("\n"),
    );
    const form = factory(mode, minutes, group, null) as {
      submit: () => unknown;
      restore: (value: unknown) => void;
      update: () => void;
    };
    assert.deepStrictEqual(form.submit(), { mode: "inherit" });
    mode.value = "off";
    assert.deepStrictEqual(form.submit(), { mode: "off" });
    mode.value = "on";
    form.update();
    assert.strictEqual(group.hidden, false);
    assert.deepStrictEqual(form.submit(), { mode: "on" }, "empty minutes use the configured ones");
    minutes.value = "45";
    assert.deepStrictEqual(form.submit(), { mode: "on", minutes: 45 });
    minutes.value = "99999";
    assert.deepStrictEqual(form.submit(), { mode: "on", minutes: 720 });
    form.restore({ mode: "off" });
    assert.strictEqual(mode.value, "off");
    assert.strictEqual(group.hidden, true);
    form.restore({ mode: "on", minutes: 30 });
    assert.strictEqual(mode.value, "on");
    assert.strictEqual(minutes.value, "30");
    assert.strictEqual(group.hidden, false);
    form.restore(undefined);
    assert.strictEqual(mode.value, "inherit");
    assert.strictEqual(minutes.value, "");

    // Without the controls the saved value is carried through unchanged.
    const missing = factory(null, null, null, { timeout: { mode: "on", minutes: 5 } }) as typeof form;
    assert.deepStrictEqual(missing.submit(), { mode: "on", minutes: 5 });
    assert.deepStrictEqual((factory(null, null, null, null) as typeof form).submit(), { mode: "inherit" });
  });

  test("one-time mode disables overlap without clearing the saved choice", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const selection = { value: "cron" };
    const overlap = { checked: true, disabled: false };
    const onceFields = { hidden: true };
    const cronFields = { hidden: false };
    const runAtInput = { required: false };
    const cronExpression = { required: true };
    const factory = new Function(
      "document",
      "allowOverlappingRunsInput",
      "onceFields",
      "cronFields",
      "runAtInput",
      "cronExpression",
      [
        extractFunctionSource(source, "isOneTimeMode"),
        extractFunctionSource(source, "updateScheduleMode"),
        "return updateScheduleMode;",
      ].join("\n"),
    );
    const updateMode = factory(
      { querySelector: () => selection },
      overlap,
      onceFields,
      cronFields,
      runAtInput,
      cronExpression,
    ) as () => void;
    selection.value = "once";
    updateMode();
    assert.strictEqual(overlap.disabled, true);
    assert.strictEqual(overlap.checked, true);
    selection.value = "cron";
    updateMode();
    assert.strictEqual(overlap.disabled, false);
    assert.strictEqual(overlap.checked, true);
  });

  test("validation opens Advanced and restores the original field description", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const details = { open: false, parentElement: null };
    const attributes: Record<string, string> = { "aria-describedby": "guard-note" };
    let focused = false;
    const field = {
      closest: () => details,
      getAttribute: (name: string) => attributes[name] ?? null,
      setAttribute: (name: string, value: string) => { attributes[name] = value; },
      removeAttribute: (name: string) => { delete attributes[name]; },
      focus: () => { focused = true; },
    };
    const factory = new Function(
      "showFormError",
      [
        "var invalidFieldElement = null, invalidFieldOriginalDescription = null;",
        extractFunctionSource(source, "clearInvalidField"),
        extractFunctionSource(source, "revealFieldForValidation"),
        extractFunctionSource(source, "failValidation"),
        "return { fail: failValidation, clear: clearInvalidField };",
      ].join("\n"),
    );
    const validation = factory(() => undefined) as {
      fail: (message: string, target: typeof field) => void;
      clear: () => void;
    };
    validation.fail("invalid", field);
    assert.strictEqual(details.open, true);
    assert.strictEqual(focused, true);
    assert.strictEqual(attributes["aria-invalid"], "true");
    assert.strictEqual(attributes["aria-describedby"], "guard-note form-error");
    validation.clear();
    assert.strictEqual(attributes["aria-invalid"], undefined);
    assert.strictEqual(attributes["aria-describedby"], "guard-note");

    delete attributes["aria-describedby"];
    validation.fail("invalid", field);
    assert.strictEqual(attributes["aria-describedby"], "form-error");
    validation.clear();
    assert.strictEqual(attributes["aria-describedby"], undefined);
  });

  test("editor order and overlap controls match their manifest contract", () => {
    const hostSource = fs.readFileSync(
      path.resolve(__dirname, "../../../src/schedulerWebview.ts"),
      "utf8",
    );
    const formStart = hostSource.indexOf('<form id="task-form"');
    const formEnd = hostSource.indexOf("</form>", formStart);
    assert.ok(formStart >= 0 && formEnd > formStart);
    const form = hostSource.slice(formStart, formEnd);
    const ordered = [
      'id="task-name"',
      'name="schedule-mode"',
      'name="scope"',
      'id="agent-host-workspace-mode"',
      'id="prompt-text"',
      'id="attachments-label"',
      'id="agent-select"',
      'id="model-select"',
      'id="agent-host-model"',
      'id="model-fallback-strategy"',
      'id="chat-fallback-model"',
      'id="host-fallback-model"',
      'id="advanced-settings"',
      'id="allow-overlapping-runs"',
    ].map((token) => form.indexOf(token));
    assert.ok(ordered.every((position) => position >= 0));
    assert.deepStrictEqual(ordered, [...ordered].sort((a, b) => a - b));
    // The timeout controls live in Advanced and are wired for labels and the minutes toggle.
    const advancedStart = form.indexOf('id="advanced-settings"');
    for (const token of [
      '<label for="task-timeout-mode">',
      '<select id="task-timeout-mode" aria-describedby="task-timeout-note">',
      '<option value="inherit">',
      '<option value="off">',
      '<option value="on">',
      'id="task-timeout-minutes-group" hidden',
      '<label for="task-timeout-minutes">',
      'id="task-timeout-minutes" min="1" max="720" step="1"',
      'id="task-timeout-note"',
    ]) {
      assert.ok(form.indexOf(token) > advancedStart, token);
    }
    assert.ok(form.indexOf('id="task-timeout-mode"') < form.indexOf('id="chat-session"'));
    const advancedTag = form.match(/<details id="advanced-settings"[^>]*>/)?.[0];
    assert.ok(advancedTag && !/\sopen(?:[=\s>])/.test(advancedTag));
    assert.ok(form.indexOf('id="copilot-cli-configured"') < ordered[8]);

    type Schema = {
      type?: string;
      default?: unknown;
      properties?: Record<string, Schema>;
    };
    const manifest = JSON.parse(fs.readFileSync(
      path.resolve(__dirname, "../../../package.json"),
      "utf8",
    )) as {
      contributes: {
        configuration: { properties: Record<string, { default?: unknown }> };
        languageModelTools: Array<{
          name: string;
          inputSchema: { properties: Record<string, Schema> };
        }>;
      };
    };
    const settings = manifest.contributes.configuration.properties;
    assert.strictEqual(settings["copilotScheduler.showCopilotCliControls"].default, false);
    assert.ok(!Object.hasOwn(settings, "copilotScheduler.maxConcurrentAutomaticRuns"));
    const manage = manifest.contributes.languageModelTools.find(
      (tool) => tool.name === "scheduler_manage",
    );
    const create = manage?.inputSchema.properties.task.properties;
    assert.strictEqual(create?.allowOverlappingRuns.type, "boolean");
    assert.strictEqual(create?.allowOverlappingRuns.default, true);
    const updates = manage?.inputSchema.properties.updates.properties;
    assert.strictEqual(updates?.allowOverlappingRuns.type, "boolean");
    assert.ok(!Object.hasOwn(updates?.allowOverlappingRuns ?? {}, "default"));
    assert.ok(!Object.hasOwn(create ?? {}, "useCopilotCli"));
    assert.ok(!Object.hasOwn(updates ?? {}, "useCopilotCli"));
  });

  test("Model fallback form retains saved choices and diffs by identity across catalog refreshes", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const makeSelect = () => {
      const options = [{ value: "", textContent: "Not selected" }];
      return {
        options,
        value: "",
        disabled: false,
        appendChild: (option: { value: string; textContent: string }) =>
          options.push(option),
        remove: (index: number) => options.splice(index, 1),
      };
    };
    const select = makeSelect();
    const hostFallback = makeSelect();
    const chatFallback = makeSelect();
    const checkbox = { checked: false };
    const strategy = { value: "", disabled: false };
    const requests: unknown[] = [];
    const status = { textContent: "" };
    const models = [
      { id: "vendor/group/model", name: "<unsafe label>" },
      { id: "vendor/duplicate" },
      { id: "vendor/duplicate" },
    ];
    let selection = { model: "model", modelVendor: "vendor" };
    const context = {
      document: { createElement: () => ({ value: "", textContent: "" }) },
      agentHostModelSelect: select,
      hostFallbackModelSelect: hostFallback,
      chatFallbackModelSelect: chatFallback,
      modelFallbackInput: checkbox,
      modelFallbackStrategy: strategy,
      agentHostModelStatus: status,
      strings: {
        agentHostModelSavedUnverified: "saved-unverified",
        agentHostModelsDuplicate: "duplicates",
        agentHostModelsEmpty: "empty",
        agentHostModelsLoading: "loading",
        labelModelUnavailableSuffix: "unavailable",
      },
      chatFallbackModels: [
        { id: "same", vendor: "vendor-a", name: "Same" },
        { id: "same", vendor: "vendor-b", name: "Same" },
        { id: "ambiguous", vendor: "vendor-b", name: "Duplicate A" },
        { id: "ambiguous", vendor: "vendor-b", name: "Duplicate B" },
      ],
      vscode: { postMessage: (message: unknown) => requests.push(message) },
      getCurrentModelSelection: () => selection,
      defaultJitterSeconds: 0,
      serializeAttachments: () => "[]",
    };
    const factory = new Function(
      ...Object.keys(context),
      `var agentHostBindingKey = "", agentHostModelsError = "";
       var agentHostModels = [], agentHostModelsLoaded = false, agentHostModelsLoading = false;
       var pendingModelValue = "", pendingModelVendor = "", pendingModelFamily = "", pendingModelVersion = "";
       var editingTaskSnapshot, editingTaskNormalizedSnapshot;
       ${[
         "getAgentHostBindingSelection", "getAgentHostBindingKey",
         "setAgentHostModelSelection", "selectHasOptionValue", "renderModelChoiceOptions",
         "updateAgentHostModelOptions", "clearChangedAgentHostBinding",
         "refreshAgentHostModels", "applyAgentHostModelCatalog",
         "normalizeModelFallbackPolicy", "updateChatFallbackModelOptions",
         "setModelFallbackSelection", "updateModelFallbackControls", "getModelFallbackPolicyForSubmit",
         "normalizeTaskForEditDiff", "serializeModelConfigurationForDiff",
         "normalizeSkillRefClient", "boundedNumber", "buildTaskUpdateData",
       ].map((name) => extractFunctionSource(source, name)).join("\n")}
       return {
         setAgentHostModelSelection, clearChangedAgentHostBinding, refreshAgentHostModels,
         applyAgentHostModelCatalog, setModelFallbackSelection, getModelFallbackPolicyForSubmit,
         updateModelFallbackControls, updateChatFallbackModelOptions,
         beginEdit(task) {
           editingTaskSnapshot = task;
           editingTaskNormalizedSnapshot = normalizeTaskForEditDiff(task);
         },
         diff: buildTaskUpdateData,
       };`,
    )(...Object.values(context));
    factory.setModelFallbackSelection(null);
    assert.strictEqual(checkbox.checked, true);
    assert.strictEqual(strategy.value, "diverse");
    assert.strictEqual(select.value, "");
    factory.refreshAgentHostModels();
    factory.refreshAgentHostModels();
    assert.deepStrictEqual(requests, [{ type: "refreshAgentHostModels" }]);
    assert.strictEqual(status.textContent, "loading");

    // A response requested by the create form must not replace the edit form's picks.
    const saved = {
      modelFallback: true,
      modelFallbackPolicy: {
        agentHostModelId: "saved/fallback/id",
        chatModel: { vendor: "saved-vendor", id: "saved-chat" },
        strategy: "similar",
      },
    };
    factory.beginEdit(saved);
    factory.setModelFallbackSelection(saved);
    factory.setAgentHostModelSelection("saved/opaque/id", selection);
    factory.applyAgentHostModelCatalog(models);
    assert.strictEqual(select.value, "saved/opaque/id");
    assert.strictEqual(hostFallback.value, "saved/fallback/id");
    assert.strictEqual(status.textContent, "saved-unverified duplicates");
    assert.strictEqual(select.options.some((option) => option.value === "vendor/duplicate"), false);
    assert.ok(select.options.some((option) => option.textContent === "<unsafe label> — vendor/group/model"));
    assert.ok(chatFallback.options.some((option) => option.textContent === "saved-vendor / saved-chat unavailable"));
    assert.ok(chatFallback.options.some((option) => option.value === '["same","vendor-a"]'));
    assert.ok(!chatFallback.options.some((option) => option.value === '["ambiguous","vendor-b"]'));
    assert.deepStrictEqual(factory.diff({ ...saved, modelFallbackPolicy: factory.getModelFallbackPolicyForSubmit() }), {});

    // A failed manual refresh keeps the last good choices and any in-progress edits.
    factory.refreshAgentHostModels();
    hostFallback.value = "vendor/group/model";
    chatFallback.value = JSON.stringify(["same", "vendor-b"]);
    factory.updateChatFallbackModelOptions();
    factory.applyAgentHostModelCatalog([], "offline");
    assert.strictEqual(status.textContent, "offline");
    assert.ok(select.options.some((option) => option.value === "vendor/group/model"));
    const policy = factory.getModelFallbackPolicyForSubmit();
    assert.deepStrictEqual(policy, {
      strategy: "similar",
      chatModel: { id: "same", vendor: "vendor-b" },
      agentHostModelId: "vendor/group/model",
    });
    assert.deepStrictEqual(factory.diff({ ...saved, modelFallbackPolicy: policy }), { modelFallbackPolicy: policy });
    selection = { model: "different", modelVendor: "vendor" };
    factory.clearChangedAgentHostBinding();
    assert.strictEqual(select.value, "");
    assert.strictEqual(hostFallback.value, "vendor/group/model");
    assert.strictEqual(status.textContent, "offline");
    factory.applyAgentHostModelCatalog([]);
    assert.strictEqual(status.textContent, "offline", "Unsolicited replies must be ignored");
    factory.refreshAgentHostModels();
    factory.applyAgentHostModelCatalog([]);
    assert.strictEqual(status.textContent, "saved-unverified empty");
    assert.strictEqual(hostFallback.value, "vendor/group/model");

    checkbox.checked = false;
    factory.updateModelFallbackControls();
    assert.strictEqual(hostFallback.disabled, true);
    assert.strictEqual(hostFallback.value, "vendor/group/model");
    assert.deepStrictEqual(factory.diff({ modelFallback: false }), { modelFallback: false });
    const legacy = { modelFallback: true };
    factory.beginEdit(legacy);
    factory.setModelFallbackSelection(legacy);
    assert.strictEqual(checkbox.checked, true);
    assert.deepStrictEqual(factory.getModelFallbackPolicyForSubmit(), { strategy: "diverse" });
    assert.deepStrictEqual(factory.diff({ ...legacy, modelFallbackPolicy: { strategy: "diverse" } }), {});
    for (const disabled of [{}, { modelFallback: false }]) {
      factory.setModelFallbackSelection(disabled);
      assert.strictEqual(checkbox.checked, false);
      assert.strictEqual(strategy.disabled, true);
    }
  });

  test("updateDefaults applies new defaults immediately only in create mode", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const applyDefaultsSource = extractBlockFromStartToken(
      source,
      "function applyUpdatedDefaultsToCreateForm() {",
    );

    const applyDefaultsTokens = [
      "updateChatSessionDefaultNote();",
      "if (editingTaskId)",
      "return;",
      "if (autoModeInput) autoModeInput.checked = defaultAutoMode;",
      "jitterSecondsInput.value = String(defaultJitterSeconds);",
      'input[name="scope"][value="\' + defaultScope + \'"]',
      "defaultScopeInput.checked = true;",
    ];

    for (const token of applyDefaultsTokens) {
      assert.ok(
        sourceContainsToken(applyDefaultsSource, token),
        `Expected token not found in applyUpdatedDefaultsToCreateForm: ${token}`,
      );
    }

    const updateDefaultsStart = source.indexOf('case "updateDefaults":');
    assert.ok(updateDefaultsStart >= 0, "updateDefaults case was not found.");

    const promptTemplateLoadedStart = source.indexOf(
      'case "promptTemplateLoaded":',
      updateDefaultsStart,
    );
    assert.ok(
      promptTemplateLoadedStart > updateDefaultsStart,
      "updateDefaults case end anchor was not found.",
    );

    const updateDefaultsSource = source.slice(
      updateDefaultsStart,
      promptTemplateLoadedStart,
    );
    assert.ok(
      sourceContainsToken(
        updateDefaultsSource,
        "applyUpdatedDefaultsToCreateForm();",
      ),
      "updateDefaults should apply defaults to the create form immediately.",
    );
  });

  test("resetForm reapplies settings-backed default scope", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const resetSource = extractBlockFromStartToken(
      source,
      "function resetForm() {",
    );

    const expectedTokens = [
      "document.querySelector(",
      'input[name="scope"][value="\' + defaultScope + \'"]',
      "defaultScopeInput.checked = true;",
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(resetSource, token),
        `Expected token not found in resetForm default-scope flow: ${token}`,
      );
    }
  });

  test("Host model selection explains the identity check in both languages", async () => {
    let onDispose: (() => void) | undefined;
    const panel = {
      webview: {
        html: "",
        cspSource: "vscode-webview://test",
        asWebviewUri: (uri: vscode.Uri) => uri,
        postMessage: async () => true,
        onDidReceiveMessage: () => ({ dispose() {} }),
      },
      reveal: () => undefined,
      dispose: () => onDispose?.(),
      onDidDispose: (listener: () => void) => {
        onDispose = listener;
        return { dispose() {} };
      },
    } as unknown as vscode.WebviewPanel;
    const originalCreate = vscode.window.createWebviewPanel;
    const originalConfig = vscode.workspace.getConfiguration;
    let language = "en";
    Object.defineProperty(vscode.window, "createWebviewPanel", {
      value: (() => panel) as typeof vscode.window.createWebviewPanel,
      configurable: true,
    });
    Object.defineProperty(vscode.workspace, "getConfiguration", {
      configurable: true,
      value: ((section?: string) => {
        const config = originalConfig.call(vscode.workspace, section);
        if (section !== "copilotScheduler") return config;
        return {
          ...config,
          get<T>(key: string, defaultValue?: T): T {
            return key === "language"
              ? (language as T)
              : config.get<T>(key, defaultValue as T);
          },
        };
      }) as typeof vscode.workspace.getConfiguration,
    });
    try {
      for (const [locale, expected] of [
        ["en", /Scheduler cannot verify the match/],
        ["ja", /Scheduler は対応関係を検証できません/],
      ] as const) {
        language = locale;
        await SchedulerWebview.show(
          vscode.Uri.file(path.resolve(__dirname, "../../..")),
          [],
          () => {},
        );
        const html = panel.webview.html;
        assert.match(html, /aria-describedby="agent-host-model-note agent-host-model-status"/);
        const note = /id="agent-host-model-note">([^<]+)<\/p>/.exec(html);
        assert.ok(note, "Host model note should be rendered");
        assert.match(note[1], expected);
        SchedulerWebview.dispose();
      }
    } finally {
      SchedulerWebview.dispose();
      Object.defineProperty(vscode.window, "createWebviewPanel", {
        value: originalCreate,
        configurable: true,
      });
      Object.defineProperty(vscode.workspace, "getConfiguration", {
        value: originalConfig,
        configurable: true,
      });
    }
  });

  test("guardrail number inputs use integer steps in the initial HTML", async () => {
    const panel = {
      webview: {
        html: "",
        cspSource: "vscode-webview://test",
        asWebviewUri: (uri: vscode.Uri) => uri,
        postMessage: async () => true,
        onDidReceiveMessage: () => ({ dispose() {} }),
      },
      reveal: () => undefined,
      dispose: () => undefined,
      onDidDispose: () => ({ dispose() {} }),
    } as unknown as vscode.WebviewPanel;
    const originalCreateWebviewPanel = vscode.window.createWebviewPanel;

    Object.defineProperty(vscode.window, "createWebviewPanel", {
      value: (() => panel) as typeof vscode.window.createWebviewPanel,
      configurable: true,
    });
    try {
      await SchedulerWebview.show(
        vscode.Uri.file(path.resolve(__dirname, "../../..")),
        [],
        () => {},
      );

      const html = panel.webview.html;
      assert.match(
        html,
        /id="jitter-seconds"[^>]*step="1"/,
        "jitter seconds input should use integer steps",
      );
      assert.match(
        html,
        /id="max-executions-per-day"[^>]*step="1"/,
        "max executions per day input should use integer steps",
      );
    } finally {
      SchedulerWebview.dispose();
      Object.defineProperty(vscode.window, "createWebviewPanel", {
        value: originalCreateWebviewPanel,
        configurable: true,
      });
    }
  });

  test("form submission normalizes guardrail number inputs to bounded integers", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const submitSource = extractBlockFromStartToken(
      source,
      'taskForm.addEventListener("submit", function (e) {',
    );

    const expectedTokens = [
      'getSavedTaskField("chatSession", "default")',
      "jitterSeconds: jitterSecondsInput",
      "? boundedNumber(jitterSecondsInput.value || 0, 0, 1800, 0)",
      "maxExecutionsPerDay: maxExecutionsPerDayInput",
      "? boundedNumber(maxExecutionsPerDayInput.value || 0, 0, 100, 0)",
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(submitSource, token),
        `Expected token not found in submit normalization flow: ${token}`,
      );
    }
  });

  test("submit never implicitly converts a file-backed prompt to inline", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const submitSource = extractBlockFromStartToken(
      source,
      'taskForm.addEventListener("submit", function (e) {',
    );

    const expectedTokens = [
      "templatePromptBaseline === null",
      "strings.promptFileNotLoadedNote",
      "promptSource: promptSourceValue",
      "promptPath: promptPathValue",
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(submitSource, token),
        `Expected token not found in submit source-preservation flow: ${token}`,
      );
    }
    assert.ok(!submitSource.includes('taskData.promptSource = "inline"'));
    assert.ok(!submitSource.includes('taskData.promptPath = ""'));
  });

  test("task submissions carry the selected Host ID, route guard and workspace location", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const submitSource = extractBlockFromStartToken(
      source,
      'taskForm.addEventListener("submit", function (e) {',
    );
    const callback = submitSource.slice(submitSource.indexOf("function (e)"));
    for (const {
      editing, hostId, guard, workspaceMode, savedMode, cliChecked, overlapChecked,
    } of [
      {
        editing: false, hostId: "vendor/group/new", guard: true,
        workspaceMode: "folder",
      },
      {
        editing: true, hostId: "vendor/group/new", guard: true,
        workspaceMode: "worktree", savedMode: "folder",
      },
      {
        editing: true, hostId: "", guard: false,
        workspaceMode: undefined, savedMode: "folder",
      },
      { editing: true, hostId: "", guard: false },
      {
        editing: true, hostId: "", guard: false,
        workspaceMode: "unknown", savedMode: "unknown",
      },
      {
        editing: true, hostId: "", guard: false,
        workspaceMode: undefined, savedMode: "default",
      },
      {
        editing: true, hostId: "vendor/group/new", guard: true,
        workspaceMode: "folder", savedMode: "folder",
        cliChecked: false, overlapChecked: false,
      },
      {
        editing: true, hostId: "vendor/group/new", guard: true,
        workspaceMode: "folder", savedMode: "folder",
        cliChecked: true, overlapChecked: true,
      },
    ]) {
      const original = {
        id: "edit-task",
        name: "Synthetic task",
        prompt: "synthetic",
        cronExpression: "0 9 * * *",
        promptSource: "inline",
        scope: "global",
        model: "model",
        modelVendor: "vendor",
        agentHostModelId: "vendor/group/old",
        agentHostWorkspaceMode: savedMode,
        preventAgentHostFallback: !guard,
        useCopilotCli: true,
        allowOverlappingRuns: true,
        modelFallback: true,
        autoMode: true,
        chatSession: "continue",
        enabled: false,
      };
      const posted: Array<{ type: string; data: Partial<ScheduledTask> }> = [];
      const fields: Record<string, { value?: string; checked?: boolean }> = {
        "task-name": { value: original.name },
        "prompt-text": { value: original.prompt },
        "run-first": { checked: false },
      };
      const context = {
        document: {
          getElementById: (id: string) => fields[id] ?? null,
          querySelector: (selector: string) => ({
            value: selector.includes("prompt-source") ? "inline" : "global",
          }),
        },
        pendingSubmit: false,
        formErr: null,
        agentSelect: null,
        editingTaskId: editing ? original.id : "",
        pendingAgentValue: "",
        getCurrentModelSelection: () => ({ model: "model", modelVendor: "vendor" }),
        pendingModelName: "",
        pendingModelVendor: "",
        pendingModelFamily: "",
        pendingModelVersion: "",
        pendingModelReasoningEffort: "",
        modelConfigurationState: undefined,
        templateSelect: null,
        pendingTemplatePath: "",
        allowedTimeEnabledInput: null,
        allowedTimeStartInput: null,
        allowedTimeEndInput: null,
        isOneTimeMode: () => false,
        runAtInput: null,
        editingTaskSnapshot: editing ? original : null,
        editingTaskNormalizedSnapshot: null,
        afterRunSelect: null,
        cronExpression: { value: original.cronExpression },
        autoModeInput: null,
        allowOverlappingRunsInput:
          overlapChecked === undefined ? null : { checked: overlapChecked },
        modelFallbackInput: null,
        agentHostModelSelect: { value: hostId },
        preventAgentHostFallbackInput: { checked: guard },
        allowSchedulerToolsInput: { checked: true },
        useCopilotCliInput:
          cliChecked === undefined ? null : { checked: cliChecked },
        taskTimeoutModeSelect: null,
        taskTimeoutMinutesInput: null,
        getSelectedSkillRefForSubmit: () => null,
        getEffectivePromptSource: () => "inline",
        getAgentHostWorkspaceModeForSubmit: () => workspaceMode,
        chatSessionSelect: null,
        targetChatSelect: { value: "" },
        jitterSecondsInput: null,
        maxExecutionsPerDayInput: null,
        attachmentsState: [],
        editingTaskEnabled: false,
        strings: {},
        templateLoadingPath: "",
        templatePromptBaseline: null,
        submitBtn: { disabled: false },
        defaultJitterSeconds: 0,
        defaultAutoMode: false,
        serializeAttachments: (value: unknown) => JSON.stringify(value ?? []),
        clearInvalidField: () => undefined,
        failValidation: (message: string) => assert.fail(message),
        vscode: {
          postMessage: (message: (typeof posted)[number]) => posted.push(message),
        },
      };
      const factory = new Function(
        ...Object.keys(context),
        [
          extractFunctionSource(source, "boundedNumber"),
          extractFunctionSource(source, "getSavedTaskField"),
          extractFunctionSource(source, "getUseCopilotCliForSubmit"),
          extractFunctionSource(source, "getTimeoutForSubmit"),
          extractFunctionSource(source, "copyModelConfigurationForForm"),
          extractFunctionSource(source, "serializeModelConfigurationForDiff"),
          extractFunctionSource(source, "normalizeSkillRefClient"),
          extractFunctionSource(source, "normalizeModelFallbackPolicy"),
          extractFunctionSource(source, "normalizeTaskForEditDiff"),
          extractFunctionSource(source, "buildTaskUpdateData"),
          `return (${callback});`,
        ].join("\n"),
      );
      const submit = factory(...Object.values(context)) as (event: {
        preventDefault: () => void;
      }) => void;
      submit({ preventDefault: () => undefined });
      assert.strictEqual(posted.length, 1);
      assert.strictEqual(posted[0].type, editing ? "updateTask" : "createTask");
      assert.strictEqual(posted[0].data.agentHostModelId, hostId);
      assert.strictEqual(posted[0].data.preventAgentHostFallback, guard);
      assert.strictEqual(posted[0].data.allowSchedulerTools, true);
      if (editing) {
        for (const field of ["modelFallback", "autoMode", "chatSession"]) {
          assert.ok(!Object.hasOwn(posted[0].data, field), field);
        }
        for (const [field, checked] of [
          ["useCopilotCli", cliChecked],
          ["allowOverlappingRuns", overlapChecked],
        ] as const) {
          if (checked === false) {
            assert.strictEqual(posted[0].data[field], false, field);
          } else {
            assert.ok(!Object.hasOwn(posted[0].data, field), field);
          }
        }
      } else {
        assert.strictEqual(posted[0].data.useCopilotCli, false);
        assert.strictEqual(posted[0].data.allowOverlappingRuns, true);
      }
      assert.strictEqual(
        posted[0].data.agentHostWorkspaceMode,
        editing && workspaceMode === savedMode
          ? undefined
          : workspaceMode === undefined
            ? "default"
            : workspaceMode,
      );
    }
  });

  test("submit handler preserves file references across model and prompt refresh changes", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const submitSource = extractBlockFromStartToken(
      source,
      'taskForm.addEventListener("submit", function (e) {',
    );
    const callback = submitSource.slice(submitSource.indexOf("function (e)"));
    for (const promptSource of ["local", "global", "inline"]) {
      for (const baseline of ["old\r\ntext", "latest file text", "", null]) {
        const posted: Array<{ type: string; data: Partial<ScheduledTask> }> =
          [];
        const errors: string[] = [];
        const original = {
          id: "edit-file",
          name: "file task",
          prompt: "old\r\ntext",
          cronExpression: "*/5 * * * *",
          promptSource: promptSource === "inline" ? "local" : promptSource,
          promptPath: "review.prompt.md",
          scope: "workspace",
          model: "old-model",
          modelReasoningEffort: "low",
          enabled: false,
        };
        const fields: Record<string, { value?: string; checked?: boolean }> = {
          "task-name": { value: original.name },
          "prompt-text": { value: baseline === "" ? "" : "old\ntext" },
          "run-first": { checked: false },
        };
        const context = {
          document: {
            getElementById: (id: string) => fields[id] ?? null,
            querySelector: (selector: string) => ({
              value: selector.includes("prompt-source")
                ? promptSource
                : "workspace",
            }),
          },
          pendingSubmit: false,
          formErr: null,
          agentSelect: null,
          editingTaskId: original.id,
          pendingAgentValue: "",
          getCurrentModelSelection: () => ({
            model: "new-model",
            modelReasoningEffort: "high",
          }),
          pendingModelName: "",
          pendingModelVendor: "",
          pendingModelFamily: "",
          pendingModelVersion: "",
          pendingModelReasoningEffort: "",
          modelConfigurationState: undefined,
          templateSelect: {
            value: promptSource === "inline" ? "" : original.promptPath,
          },
          pendingTemplatePath: original.promptPath,
          allowedTimeEnabledInput: null,
          allowedTimeStartInput: null,
          allowedTimeEndInput: null,
          isOneTimeMode: () => false,
          runAtInput: null,
          editingTaskSnapshot: original,
          editingTaskNormalizedSnapshot: null,
          afterRunSelect: null,
          cronExpression: { value: original.cronExpression },
          autoModeInput: null,
          allowOverlappingRunsInput: null,
          modelFallbackInput: null,
          agentHostModelSelect: null,
          preventAgentHostFallbackInput: null,
          allowSchedulerToolsInput: null,
          useCopilotCliInput: null,
        taskTimeoutModeSelect: null,
        taskTimeoutMinutesInput: null,
          getSelectedSkillRefForSubmit: () => null,
          getEffectivePromptSource: () => promptSource,
          getAgentHostWorkspaceModeForSubmit: () => undefined,
          chatSessionSelect: null,
          targetChatSelect: { value: "" },
          jitterSecondsInput: null,
          maxExecutionsPerDayInput: null,
          attachmentsState: [],
          editingTaskEnabled: false,
          strings: {
            promptFileNotLoadedNote: "not loaded",
            promptRequired: "empty prompt",
          },
          templateLoadingPath: "",
          templatePromptBaseline: baseline,
          submitBtn: { disabled: false },
          defaultJitterSeconds: 0,
          defaultAutoMode: false,
          serializeAttachments: (value: unknown) => JSON.stringify(value ?? []),
          clearInvalidField: () => undefined,
          failValidation: (message: string, field: unknown) => {
            errors.push(message);
            assert.strictEqual(
              field,
              promptSource === "inline"
                ? fields["prompt-text"]
                : context.templateSelect,
            );
          },
          vscode: {
            postMessage: (message: (typeof posted)[number]) =>
              posted.push(message),
          },
        };
        const factory = new Function(
          ...Object.keys(context),
          [
            extractFunctionSource(source, "boundedNumber"),
            extractFunctionSource(source, "getSavedTaskField"),
            extractFunctionSource(source, "getUseCopilotCliForSubmit"),
            extractFunctionSource(source, "getTimeoutForSubmit"),
            extractFunctionSource(source, "copyModelConfigurationForForm"),
            extractFunctionSource(source, "serializeModelConfigurationForDiff"),
            extractFunctionSource(source, "normalizeSkillRefClient"),
            extractFunctionSource(source, "normalizeTaskForEditDiff"),
            extractFunctionSource(source, "buildTaskUpdateData"),
            `return (${callback});`,
          ].join("\n"),
        );
        const submit = factory(...Object.values(context)) as (event: {
          preventDefault: () => void;
        }) => void;
        submit({ preventDefault: () => undefined });
        if (promptSource !== "inline" && baseline === null) {
          assert.deepStrictEqual(errors, ["not loaded"]);
          assert.strictEqual(posted.length, 0);
          continue;
        }
        if (baseline === "") {
          assert.deepStrictEqual(errors, ["empty prompt"]);
          assert.strictEqual(posted.length, 0);
          continue;
        }
        assert.deepStrictEqual(errors, []);
        assert.strictEqual(posted.length, 1);
        assert.strictEqual(posted[0].type, "updateTask");
        assert.strictEqual(posted[0].data.model, "new-model");
        assert.strictEqual(posted[0].data.modelReasoningEffort, "high");
        if (promptSource === "inline") {
          assert.strictEqual(posted[0].data.promptSource, "inline");
          assert.strictEqual(posted[0].data.promptPath, "");
        } else {
          assert.strictEqual(posted[0].data.promptSource, undefined);
          assert.strictEqual(posted[0].data.promptPath, undefined);
        }
      }
    }
  });

  test("prompt file notice mirrors template save states", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const noticeSource = extractBlockFromStartToken(
      source,
      "function updatePromptFileNotice() {",
    );

    const expectedTokens = [
      'source === "inline"',
      "loadingCurrentTemplate",
      "templatePromptBaseline === null",
      "strings.promptFileExecutionNote",
      "strings.promptFileNotLoadedNote",
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(noticeSource, token),
        `Expected token not found in prompt file notice flow: ${token}`,
      );
    }
  });

  test("prompt file metadata reports path, resolution time, diff, and stale state", () => {
    const scriptSource = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const metaSource = extractBlockFromStartToken(
      scriptSource,
      "function buildPromptFileMeta(preview) {",
    );

    for (const token of [
      "strings.labelPromptFileSource",
      "basenameFromPathLike(preview.promptPathDisplay)",
      "strings.labelPromptFileSynced",
      'preview.source !== "file"',
      "strings.promptFileStaleHint",
      "preview.hasSnapshotDiff",
      "strings.labelPromptFileDiff",
    ]) {
      assert.ok(
        sourceContainsToken(metaSource, token),
        `Expected token not found in prompt metadata flow: ${token}`,
      );
    }
  });

  test("prompt file notice keeps actions outside the live region and recovers focus", () => {
    const htmlSource = fs.readFileSync(
      path.resolve(__dirname, "../../../src/schedulerWebview.ts"),
      "utf8",
    );
    const scriptSource = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const noticeStart = htmlSource.indexOf('id="prompt-file-notice"');
    const liveStart = htmlSource.indexOf(
      'id="prompt-file-notice-live" role="status" aria-live="polite" aria-atomic="true"',
      noticeStart,
    );
    const liveEnd = htmlSource.indexOf("</div>", liveStart);
    const actionsStart = htmlSource.indexOf(
      'class="prompt-file-notice-actions"',
      liveStart,
    );

    assert.ok(noticeStart >= 0 && liveStart > noticeStart);
    assert.ok(liveEnd > liveStart && actionsStart > liveEnd);
    assert.ok(
      sourceContainsToken(
        scriptSource,
        "document.activeElement === loadLatestPromptBtn",
      ),
    );
    assert.ok(
      sourceContainsToken(
        scriptSource,
        "document.activeElement === openPromptFileBtn",
      ),
    );
    assert.ok(sourceContainsToken(scriptSource, "promptTextInput.focus()"));
  });

  test("task list rendering prunes removed and path-mismatched previews", () => {
    const scriptSource = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const pruneSource = extractBlockFromStartToken(
      scriptSource,
      "function prunePromptFilePreviews() {",
    );
    const renderSource = extractBlockFromStartToken(
      scriptSource,
      "function renderTaskList(nextTasks) {",
    );

    assert.ok(
      sourceContainsToken(pruneSource, "delete promptFilePreviews[taskId]"),
    );
    assert.ok(
      sourceContainsToken(pruneSource, 'String(task.promptPath || "").trim()'),
    );
    assert.ok(sourceContainsToken(renderSource, "prunePromptFilePreviews()"));
  });

  test("latest prompt action applies preview text and resets the baseline", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");
    const start = source.indexOf(
      'loadLatestPromptBtn.addEventListener("click", function () {',
    );
    const end = source.indexOf("if (openPromptFileBtn) {", start);
    assert.ok(start >= 0 && end > start, "Latest prompt handler was not found");
    const handler = source.slice(start, end);

    const expectedTokens = [
      "getActivePromptFilePreview()",
      'preview.source !== "file"',
      'requestTaskFormConfirmation("replacePrompt", applyLatestPrompt)',
      "promptTextInput.value = latestPreview.prompt",
      "setTemplatePromptBaseline(latestPreview.prompt)",
    ];
    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(handler, token),
        `Expected token not found in latest prompt handler: ${token}`,
      );
    }
  });

  test("prompt file actions ignore previews for a non-selected template", () => {
    const scriptSource = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const resolverSource = extractBlockFromStartToken(
      scriptSource,
      "function getActivePromptFilePreview() {",
    );

    for (const token of [
      "if (!editingTaskId) return null",
      "getPromptFilePreview(getTaskById(editingTaskId))",
      'selectedPath !== String(preview.promptPath || "")',
      "return null",
    ]) {
      assert.ok(
        sourceContainsToken(resolverSource, token),
        `Expected token not found in active preview resolver: ${token}`,
      );
    }

    const noticeSource = extractBlockFromStartToken(
      scriptSource,
      "function updatePromptFileNotice() {",
    );
    assert.ok(
      sourceContainsToken(noticeSource, "getActivePromptFilePreview()"),
      "Prompt file notice must resolve the preview through the selection-aware helper",
    );

    const openStart = scriptSource.indexOf(
      'openPromptFileBtn.addEventListener("click", function () {',
    );
    assert.ok(openStart >= 0, "Open prompt file handler was not found");
    const openHandler = scriptSource.slice(openStart, openStart + 600);
    assert.ok(
      sourceContainsToken(
        openHandler,
        "if (!preview || !preview.canOpenPromptFile) return",
      ),
      "Open prompt file must be blocked when the preview does not match the selection",
    );
  });

  test("prompt field is hidden and excluded from native validation for file-backed sources", () => {
    const scriptSource = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const noticeSource = extractBlockFromStartToken(
      scriptSource,
      "function updatePromptFileNotice() {",
    );

    const expectedTokens = [
      'var isFileBackedSource = source === "local" || source === "global"',
      "promptText.readOnly = isFileBackedSource",
      "promptText.disabled = isFileBackedSource",
      'inlineFields.style.display = isFileBackedSource ? "none" : "block"',
      "rescueFocusFrom(inlineFields, sourceInput)",
      'promptText.setAttribute("aria-readonly", "true")',
      'promptText.removeAttribute("aria-readonly")',
    ];
    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(noticeSource, token),
        `Expected token not found in prompt read-only flow: ${token}`,
      );
    }
  });

  test("prompt source transitions hide file text and restore inline native validation", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const attributes = new Map<string, string>();
    const prompt = {
      value: "snapshot",
      readOnly: false,
      disabled: false,
      setAttribute: (key: string, value: string) => attributes.set(key, value),
      removeAttribute: (key: string) => attributes.delete(key),
    };
    const inlineFields = { style: { display: "block" } };
    const sourceInput = { value: "inline" };
    const elements: Record<string, unknown> = {
      "prompt-file-notice": { style: {}, className: "" },
      "prompt-file-notice-message": {},
      "prompt-file-notice-meta": { style: {} },
      "prompt-text": prompt,
      "prompt-inline-fields": inlineFields,
    };
    const context = {
      document: {
        getElementById: (id: string) => elements[id] ?? null,
        querySelector: () => sourceInput,
      },
      strings: { promptFileExecutionNote: "file reference" },
      templateSelect: { value: "review.prompt.md" },
      templateLoadingPath: "",
      templatePromptBaseline: "snapshot",
      loadLatestPromptBtn: null,
      openPromptFileBtn: null,
      getActivePromptFilePreview: () => null,
      buildPromptFileMeta: () => "",
      rescueFocusFrom: () => undefined,
      editingTaskId: null,
      pendingTemplatePath: "",
    };
    const updateNotice = new Function(
      ...Object.keys(context),
      `${extractFunctionSource(source, "getEffectivePromptSource")}\n${extractFunctionSource(source, "updatePromptFileNotice")}\nreturn updatePromptFileNotice;`,
    )(...Object.values(context)) as () => void;
    for (const promptSource of ["inline", "local", "global", "inline"]) {
      sourceInput.value = promptSource;
      updateNotice();
      const fileBacked = promptSource !== "inline";
      assert.strictEqual(
        inlineFields.style.display,
        fileBacked ? "none" : "block",
      );
      assert.strictEqual(prompt.disabled, fileBacked);
      assert.strictEqual(prompt.readOnly, fileBacked);
      assert.strictEqual(attributes.has("aria-readonly"), fileBacked);
      assert.strictEqual(prompt.value, "snapshot");
    }
  });

  test("Local/Global radios stay inline until a prompt file is chosen", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const radio = { value: "local" };
    const context = {
      document: { querySelector: () => radio },
      templateSelect: { value: "" },
      editingTaskId: null as string | null,
      pendingTemplatePath: "",
    };
    const effective = new Function(
      ...Object.keys(context),
      `${extractFunctionSource(source, "getEffectivePromptSource")}\nreturn function () { return getEffectivePromptSource(); };`,
    );
    const read = (ctx: typeof context) =>
      (effective(...Object.values(ctx)) as () => string)();

    assert.strictEqual(read(context), "inline", "a skill is saved as inline");
    context.templateSelect.value = "a.prompt.md";
    assert.strictEqual(read(context), "local");
    radio.value = "global";
    assert.strictEqual(read(context), "global");
    context.templateSelect.value = "";
    context.editingTaskId = "task-1";
    context.pendingTemplatePath = "a.prompt.md";
    assert.strictEqual(
      read(context),
      "global",
      "an edited prompt-file task stays file-backed while its file is pending",
    );
    context.pendingTemplatePath = "";
    radio.value = "inline";
    context.templateSelect.value = "a.prompt.md";
    assert.strictEqual(read(context), "inline");
  });

  test("editing form re-syncs the prompt field from the latest file preview", () => {
    const scriptSource = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const syncSource = extractBlockFromStartToken(
      scriptSource,
      "function syncEditingPromptFromPreview() {",
    );

    const expectedTokens = [
      'source !== "local" && source !== "global"',
      "if (templateLoadingPath) return",
      "getActivePromptFilePreview()",
      'preview.source !== "file"',
      "normalizePromptNewlines(promptTextInput.value) !== normalizePromptNewlines(preview.prompt)",
      "promptTextInput.value = preview.prompt",
      "setTemplatePromptBaseline(preview.prompt)",
    ];
    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(syncSource, token),
        `Expected token not found in prompt preview sync flow: ${token}`,
      );
    }

    assert.ok(
      !sourceContainsToken(
        syncSource,
        "if (promptTextInput.value === preview.prompt) return",
      ),
      "Baseline must be re-anchored even when the textarea already matches the file",
    );

    assert.ok(
      sourceContainsToken(scriptSource, "syncEditingPromptFromPreview();"),
      "syncEditingPromptFromPreview is never called",
    );
  });

  test("file-backed prompt baseline ignores CRLF vs textarea LF differences", () => {
    const scriptSource = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const helperSource = extractBlockFromStartToken(
      scriptSource,
      "function normalizePromptNewlines(value) {",
    );
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const normalize = new Function(
      `${helperSource}; return normalizePromptNewlines;`,
    )() as (value: unknown) => string;
    assert.strictEqual(normalize("a\r\nb\rc\nd"), "a\nb\nc\nd");
    assert.strictEqual(normalize(undefined), "");

    const baselineSource = extractBlockFromStartToken(
      scriptSource,
      "function setTemplatePromptBaseline(value) {",
    );
    assert.ok(
      sourceContainsToken(baselineSource, "normalizePromptNewlines(value)"),
      "Baseline must be stored with LF newlines so it matches textarea.value",
    );

    const noticeSource = extractBlockFromStartToken(
      scriptSource,
      "function updatePromptFileNotice() {",
    );
    assert.ok(
      sourceContainsToken(
        noticeSource,
        "normalizePromptNewlines(promptText.value) !== normalizePromptNewlines(preview.prompt)",
      ),
      "Latest-prompt availability must compare newline-normalized text",
    );
  });

  test("tabs, feedback banners, and cron controls expose ARIA semantics", () => {
    const htmlSource = fs.readFileSync(
      path.resolve(__dirname, "../../../src/schedulerWebview.ts"),
      "utf8",
    );

    for (const token of [
      '<div class="tabs" role="tablist">',
      'id="create-tab-button"',
      'role="tab" aria-selected="true" aria-controls="create-tab" tabindex="0"',
      'id="list-tab-button"',
      'role="tab" aria-selected="false" aria-controls="list-tab" tabindex="-1"',
      'id="create-tab" class="tab-content active" role="tabpanel" aria-labelledby="create-tab-button"',
      'id="list-tab" class="tab-content" role="tabpanel" aria-labelledby="list-tab-button"',
      'id="form-error" class="feedback-banner feedback-banner-error" role="alert"',
      'id="success-toast" class="feedback-banner feedback-banner-success" role="status" aria-live="polite"',
      '<label for="cron-preset">',
      '<label for="cron-expression">',
      '<select id="target-chat" aria-describedby="target-chat-note">',
      'id="target-chat-note" role="status" aria-live="polite" aria-atomic="true"',
      'id="chat-refresh-btn" aria-label="',
    ]) {
      assert.ok(
        sourceContainsToken(htmlSource, token),
        `Expected accessibility token not found in webview HTML: ${token}`,
      );
    }
  });

  for (const replacementDelay of [2500, 3250]) {
    test(`success toast restarts its lifetime after replacement at ${replacementDelay}ms`, () => {
      const source = fs.readFileSync(
        path.resolve(__dirname, "../../../media/schedulerWebview.js"),
        "utf8",
      );
      const stateEnd = source.indexOf("// Initial data");
      const caseStart = source.indexOf('case "switchToList":');
      const caseEnd = source.indexOf('case "focusTask":', caseStart);
      assert.ok(stateEnd > 0 && caseStart > stateEnd && caseEnd > caseStart);

      const toast = {
        textContent: "",
        style: { display: "none", opacity: "1" },
      };
      let now = 0;
      let nextTimerId = 0;
      const timers = new Map<number, { dueAt: number; callback: () => void }>();
      const setTimer = (callback: () => void, delay: number): number => {
        const timerId = ++nextTimerId;
        timers.set(timerId, { dueAt: now + delay, callback });
        return timerId;
      };
      const clearTimer = (timerId: number): void => {
        timers.delete(timerId);
      };
      const advanceClock = (duration: number): void => {
        const target = now + duration;
        while (true) {
          const pending = [...timers.entries()]
            .filter(([, timer]) => timer.dueAt <= target)
            .sort((first, second) => first[1].dueAt - second[1].dueAt)[0];
          if (!pending) break;
          now = pending[1].dueAt;
          timers.delete(pending[0]);
          pending[1].callback();
        }
        now = target;
      };
      const documentStub = {
        getElementById: (id: string) => (id === "success-toast" ? toast : null),
      };
      const factory = new Function(
        "document",
        "setTimeout",
        "clearTimeout",
        [
          source.slice(source.indexOf("{") + 1, stateEnd),
          "function clearPendingSubmitState() {}",
          "function resetForm() {}",
          "function switchTab() {}",
          "return function(message) { switch (message.type) {",
          source.slice(caseStart, caseEnd),
          "} };",
        ].join("\n"),
      ) as (
        doc: typeof documentStub,
        schedule: typeof setTimer,
        cancel: typeof clearTimer,
      ) => (message: { type: string; successMessage: string }) => void;
      const onMessage = factory(documentStub, setTimer, clearTimer);
      const showToast = (successMessage: string): void => {
        onMessage({ type: "switchToList", successMessage });
      };

      showToast("First saved");
      advanceClock(replacementDelay);
      showToast("Second saved");
      assert.ok(toast.textContent.endsWith("Second saved"));
      assert.strictEqual(toast.style.display, "block");
      assert.strictEqual(toast.style.opacity, "1");

      advanceClock(3500 - replacementDelay);
      assert.strictEqual(
        toast.style.display,
        "block",
        "old hide must not hide the replacement",
      );
      assert.strictEqual(
        toast.style.opacity,
        "1",
        "old fade must not fade the replacement",
      );
      advanceClock(replacementDelay - 501);
      assert.strictEqual(toast.style.opacity, "1");
      advanceClock(1);
      assert.strictEqual(toast.style.opacity, "0");
      assert.strictEqual(toast.style.display, "block");
      advanceClock(500);
      assert.strictEqual(toast.style.display, "none");
      assert.strictEqual(toast.style.opacity, "1");
      assert.strictEqual(timers.size, 0);

      showToast("Third saved");
      assert.strictEqual(toast.style.display, "block");
      advanceClock(3500);
      assert.strictEqual(toast.style.display, "none");
      assert.strictEqual(timers.size, 0);
    });
  }

  test("tabs support keyboard navigation and keep selection, tab stops and focus aligned", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );

    type StubElement = {
      children: StubElement[];
      classList: {
        add(name: string): void;
        remove(name: string): void;
        contains(name: string): boolean;
      };
      setAttribute(name: string, value: string): void;
      getAttribute(name: string): string | null;
      contains(node: unknown): boolean;
      focus(): void;
      hasClass(name: string): boolean;
    };

    const state: { activeElement: StubElement | null } = {
      activeElement: null,
    };

    const makeElement = (className = ""): StubElement => {
      const classes = new Set(className.split(" ").filter(Boolean));
      const attrs = new Map<string, string>();
      const children: StubElement[] = [];
      const element: StubElement = {
        children,
        classList: {
          add: (name: string) => void classes.add(name),
          remove: (name: string) => void classes.delete(name),
          contains: (name: string) => classes.has(name),
        },
        setAttribute: (name: string, value: string) =>
          void attrs.set(name, value),
        getAttribute: (name: string) => attrs.get(name) ?? null,
        contains: (node: unknown) =>
          node === element || children.indexOf(node as StubElement) >= 0,
        focus: () => {
          state.activeElement = element;
        },
        hasClass: (name: string) => classes.has(name),
      };
      return element;
    };

    const createBtn = makeElement("tab-button active");
    const listBtn = makeElement("tab-button");
    createBtn.setAttribute("data-tab", "create");
    listBtn.setAttribute("data-tab", "list");
    const createPanel = makeElement("tab-content active");
    const listPanel = makeElement("tab-content");
    const submitBtn = makeElement();
    createPanel.children.push(submitBtn);

    const documentStub = {
      get activeElement() {
        return state.activeElement;
      },
      querySelector(selector: string) {
        if (selector === '.tab-button[data-tab="create"]') return createBtn;
        if (selector === '.tab-button[data-tab="list"]') return listBtn;
        return null;
      },
      querySelectorAll(selector: string) {
        if (selector === ".tab-button") return [createBtn, listBtn];
        if (selector === ".tab-content") return [createPanel, listPanel];
        return [];
      },
      getElementById(id: string) {
        if (id === "create-tab") return createPanel;
        if (id === "list-tab") return listPanel;
        return null;
      },
    };

    let catalogRefreshes = 0;
    const factory = new Function(
      "document",
      "scheduleLayoutRefresh",
      "refreshAgentHostModels",
      [
        extractFunctionSource(source, "switchTab"),
        extractFunctionSource(source, "resolveTabButton"),
        extractFunctionSource(source, "handleTabKeydown"),
        "return { switchTab, handleTabKeydown };",
      ].join("\n"),
    ) as (
      doc: typeof documentStub,
      refresh: () => void,
      refreshCatalog: () => void,
    ) => {
      switchTab: (tabName: string, formOpened?: boolean) => void;
      handleTabKeydown: (event: Record<string, unknown>) => void;
    };
    const { switchTab, handleTabKeydown } = factory(
      documentStub,
      () => undefined,
      () => { catalogRefreshes++; },
    );
    assert.ok(
      sourceContainsToken(
        source,
        'document.addEventListener("keydown", handleTabKeydown)',
      ),
    );

    submitBtn.focus();
    switchTab("list");

    assert.strictEqual(
      state.activeElement,
      listBtn,
      "Focus must move to the target tab button when the focused panel is hidden",
    );
    assert.strictEqual(createBtn.getAttribute("aria-selected"), "false");
    assert.strictEqual(listBtn.getAttribute("aria-selected"), "true");
    assert.strictEqual(createBtn.getAttribute("tabindex"), "-1");
    assert.strictEqual(listBtn.getAttribute("tabindex"), "0");
    assert.strictEqual(createPanel.hasClass("active"), false);
    assert.strictEqual(listPanel.hasClass("active"), true);

    state.activeElement = null;
    switchTab("create");

    assert.strictEqual(
      state.activeElement,
      null,
      "switchTab must not steal focus when nothing inside a hidden panel was focused",
    );
    assert.strictEqual(createBtn.getAttribute("aria-selected"), "true");
    assert.strictEqual(listBtn.getAttribute("aria-selected"), "false");
    assert.strictEqual(createBtn.getAttribute("tabindex"), "0");
    assert.strictEqual(listBtn.getAttribute("tabindex"), "-1");

    createBtn.focus();
    switchTab("list");
    assert.strictEqual(state.activeElement, listBtn);
    switchTab("create");
    assert.strictEqual(state.activeElement, createBtn);
    assert.strictEqual(catalogRefreshes, 2);
    switchTab("create");
    assert.strictEqual(catalogRefreshes, 2, "Sitting on the current tab is not a form open");
    switchTab("create", true);
    assert.strictEqual(catalogRefreshes, 3, "Opening another form on the current tab refreshes its catalog");
    for (const invalidTab of ["missing", "", '\"']) {
      switchTab(invalidTab);
      assert.strictEqual(state.activeElement, createBtn);
      assert.strictEqual(createBtn.getAttribute("aria-selected"), "true");
      assert.strictEqual(createPanel.hasClass("active"), true);
    }

    function pressKey(
      key: string,
      target: StubElement,
      modifiers = {},
    ): boolean {
      let prevented = false;
      let stopped = false;
      handleTabKeydown({
        key,
        target,
        ...modifiers,
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {
          stopped = true;
        },
      });
      assert.strictEqual(stopped, prevented);
      return prevented;
    }
    for (const [key, expected] of [
      ["ArrowRight", listBtn],
      ["ArrowRight", createBtn],
      ["ArrowLeft", listBtn],
      ["Home", createBtn],
      ["End", listBtn],
    ] as Array<[string, StubElement]>) {
      assert.strictEqual(pressKey(key, state.activeElement!), true);
      assert.strictEqual(state.activeElement, expected);
      assert.strictEqual(expected.getAttribute("aria-selected"), "true");
      assert.strictEqual(expected.getAttribute("tabindex"), "0");
    }
    for (const key of ["Tab", "Enter", " ", "ArrowDown", "ArrowUp"]) {
      assert.strictEqual(pressKey(key, listBtn), false);
      assert.strictEqual(state.activeElement, listBtn);
    }
    for (const modifier of [
      "altKey",
      "ctrlKey",
      "metaKey",
      "shiftKey",
      "isComposing",
    ]) {
      assert.strictEqual(
        pressKey("ArrowLeft", listBtn, { [modifier]: true }),
        false,
      );
      assert.strictEqual(state.activeElement, listBtn);
    }
    assert.strictEqual(pressKey("ArrowRight", submitBtn), false);
  });

  test("submit validation focuses and marks the offending field", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const failValidationSource = extractFunctionSource(
      source,
      "failValidation",
    );

    for (const token of [
      "clearInvalidField()",
      "showFormError(message)",
      'fieldElement.setAttribute("aria-invalid", "true")',
      'fieldElement.getAttribute("aria-describedby")',
      'invalidFieldOriginalDescription + " form-error"',
      ': "form-error"',
      "fieldElement.focus()",
    ]) {
      assert.ok(
        sourceContainsToken(failValidationSource, token),
        `Expected token not found in failValidation: ${token}`,
      );
    }

    const submitSource = extractBlockFromStartToken(
      source,
      'taskForm.addEventListener("submit", function (e) {',
    );
    for (const token of [
      "failValidation(strings.taskNameRequired",
      "failValidation(strings.templateRequired",
      'strings.promptRequired || "", promptSourceValue === "inline" ? promptTextEl : templateSelect',
      "cronExpression,",
      "allowedTimeStartInput,",
      "allowedTimeEndInput,",
      "clearInvalidField();",
    ]) {
      assert.ok(
        sourceContainsToken(submitSource, token),
        `Expected token not found in submit validation flow: ${token}`,
      );
    }

    assert.ok(
      !sourceContainsToken(
        submitSource,
        "formErr.textContent = strings.taskNameRequired",
      ),
      "Validation errors must go through failValidation, not raw banner writes",
    );
  });

  test("hiding a focusable container rescues keyboard focus", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const rescueSource = extractFunctionSource(source, "rescueFocusFrom");

    for (const token of [
      "var active = document.activeElement",
      "!container.contains(active)",
      "fallbackElement.focus()",
      "active.blur()",
    ]) {
      assert.ok(
        sourceContainsToken(rescueSource, token),
        `Expected token not found in rescueFocusFrom: ${token}`,
      );
    }

    for (const callSite of [
      "rescueFocusFrom( templateSelectGroup,",
      "rescueFocusFrom(el, friendlyFrequency)",
      "rescueFocusFrom(modelVariantGroup, modelSelect)",
    ]) {
      assert.ok(
        sourceContainsToken(source, callSite),
        `Expected focus rescue call site not found: ${callSite}`,
      );
    }
  });

  test("webview rejects mismatched and older prompt previews", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");
    const messageHandler = extractBlockFromStartToken(
      source,
      'case "updatePromptPreviews":',
    );

    const expectedTokens = [
      'String(preview.promptPath || "") !==',
      'String(task.promptPath || "").trim()',
      "Date.parse(existing.resolvedAt) > Date.parse(preview.resolvedAt)",
      "updatePromptFileNotice()",
    ];
    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(messageHandler, token),
        `Expected token not found in preview message flow: ${token}`,
      );
    }
  });

  test("editTask re-establishes template baseline after prompt source apply", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const editSource = extractBlockFromStartToken(
      source,
      "window.editTask = function (id) {",
    );

    const orderedTokens = [
      "applyPromptSource(radioValue, true);",
      'pendingTemplatePath = task.promptPath || "";',
      'if (sourceValue === "inline")',
      "setTemplatePromptBaseline(null);",
      'setTemplatePromptBaseline(String(promptTextEl.value || ""));',
    ];

    assertTokensInOrder(
      editSource,
      orderedTokens,
      "Expected token not found in editTask baseline flow",
    );
  });

  test("deleteTask posts to extension without local task lookup", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const deleteStart = source.indexOf("window.deleteTask = function (id) {");
    assert.ok(deleteStart >= 0, "window.deleteTask was not found.");

    const handlerEnd = source.indexOf("};", deleteStart);
    assert.ok(handlerEnd > deleteStart, "window.deleteTask end was not found.");

    const deleteSource = source.slice(deleteStart, handlerEnd + 2);

    assert.ok(
      sourceContainsToken(
        deleteSource,
        'vscode.postMessage({ type: "deleteTask", taskId: id });',
      ),
      "window.deleteTask should post deleteTask message.",
    );
    assert.ok(
      !deleteSource.includes("tasks.find("),
      "window.deleteTask should not rely on local tasks.find lookup.",
    );
  });

  test("Message handler catch keeps create-tab recovery flow", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const messageHandlerStart = source.indexOf(
      'window.addEventListener("message",',
    );
    assert.ok(messageHandlerStart >= 0, "Message handler was not found.");

    const handlerEnd = source.indexOf(
      'vscode.postMessage({ type: "webviewReady" });',
      messageHandlerStart,
    );
    assert.ok(
      handlerEnd > messageHandlerStart,
      "Message handler end anchor was not found.",
    );

    const handlerSource = source.slice(messageHandlerStart, handlerEnd);
    const outerCatchPattern = /\n\s*\}\s*catch\s*\(e\)\s*\{/g;
    let catchStart = -1;
    let match: RegExpExecArray | null = null;
    while ((match = outerCatchPattern.exec(handlerSource)) !== null) {
      catchStart = match.index;
    }
    assert.ok(
      catchStart >= 0,
      "Expected outer message-handler catch block was not found.",
    );

    const catchBraceStart = handlerSource.indexOf("{", catchStart);
    assert.ok(
      catchBraceStart >= 0,
      "Expected opening brace for catch block was not found.",
    );

    let depth = 0;
    let catchEnd = -1;
    for (let i = catchBraceStart; i < handlerSource.length; i++) {
      const ch = handlerSource[i];
      if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          catchEnd = i + 1;
          break;
        }
      }
    }
    assert.ok(catchEnd > catchBraceStart, "Catch block end was not found.");

    const catchSource = handlerSource.slice(catchStart, catchEnd);

    const recoveryTokensInOrder = [
      "sanitizeAbsolutePaths(rawError)",
      "showFormError(prefix + displayError)",
      "clearPendingSubmitState()",
      'switchTab("create")',
    ];

    assertTokensInOrder(
      catchSource,
      recoveryTokensInOrder,
      "Expected token not found in catch flow",
    );
  });

  test("Unhandled rejection path falls back to localized unknown text", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const unhandledStart = source.indexOf("window.onunhandledrejection");
    assert.ok(
      unhandledStart >= 0,
      "onunhandledrejection handler was not found.",
    );

    const acquireApiAnchor = source.indexOf(
      'if (typeof acquireVsCodeApi === "function")',
      unhandledStart,
    );
    assert.ok(
      acquireApiAnchor > unhandledStart,
      "onunhandledrejection handler end anchor was not found.",
    );

    const unhandledSource = source.slice(unhandledStart, acquireApiAnchor);

    const expectedTokensInOrder = [
      "raw = String(raw).split(/\\r?\\n/)[0];",
      "var safeRaw = sanitizeAbsolutePaths(raw);",
      "var displayRaw = safeRaw.trim()",
      "? safeRaw",
      ': String(strings.webviewUnknown || "");',
      "showFormError(prefix + displayRaw);",
    ];

    assertTokensInOrder(
      unhandledSource,
      expectedTokensInOrder,
      "Expected token not found in unhandled rejection flow",
    );
  });

  test("list tab HTML exposes summary cards and create shortcut", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../src/schedulerWebview.ts"),
      "utf8",
    );

    const expectedTokens = [
      'id="open-create-btn"',
      'id="summary-total"',
      'id="summary-enabled"',
      'id="summary-paused"',
      'data-open-create="true"',
      "strings.emptyStateDescription",
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(source, token),
        `Expected list-tab summary token not found: ${token}`,
      );
    }
  });

  test("initial HTML includes grouped model picker controls", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../src/schedulerWebview.ts"),
      "utf8",
    );

    const expectedTokens = [
      "const initialModelPickerPayload = this.buildModelPickerPayload(initialModels);",
      "modelPickerDefault: initialModelPickerPayload.modelPickerDefault",
      'id="model-experimental-note"',
      'id="model-variant-group"',
      'id="model-variant-select"',
      'id="model-selection-status"',
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(source, token),
        `Expected initial model option token not found: ${token}`,
      );
    }

    const removedTokens = [
      'id="show-all-models"',
      "modelPickerAll: initialModelPickerPayload.modelPickerAll",
    ];

    for (const token of removedTokens) {
      assert.ok(
        !sourceContainsToken(source, token),
        `Initial HTML should no longer include token: ${token}`,
      );
    }
  });

  test("allowed time window UI uses explicit enable checkbox", () => {
    const htmlSource = fs.readFileSync(
      path.resolve(__dirname, "../../../src/schedulerWebview.ts"),
      "utf8",
    );
    const scriptSource = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );

    const expectedHtmlTokens = [
      "labelAllowedTimeWindowEnabled:",
      'id="allowed-time-enabled"',
      'id="allowed-time-fields"',
      "strings.labelAllowedTimeWindowEnabled",
    ];

    for (const token of expectedHtmlTokens) {
      assert.ok(
        sourceContainsToken(htmlSource, token),
        `Expected allowed time window HTML token not found: ${token}`,
      );
    }

    const expectedScriptTokens = [
      'document.getElementById("allowed-time-enabled")',
      "function setAllowedTimeWindowEnabled(enabled, clearValues) {",
      'allowedTimeFields.classList.toggle("disabled", !isEnabled);',
      "allowedTimeStartInput.disabled = !isEnabled;",
      "var isAllowedTimeWindowEnabled = allowedTimeEnabledInput",
      "setAllowedTimeWindowEnabled(false, false);",
      "setAllowedTimeWindowEnabled(\n      !!(task.allowedTimeStart || task.allowedTimeEnd),",
      'allowedTimeEnabledInput.addEventListener("change", function () {',
    ];

    for (const token of expectedScriptTokens) {
      assert.ok(
        sourceContainsToken(scriptSource, token),
        `Expected allowed time window script token not found: ${token}`,
      );
    }
  });

  test("webview script removes stale show-all-models references", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );

    const removedTokens = ["showAllModelsInput"];

    for (const token of removedTokens) {
      assert.ok(
        !sourceContainsToken(source, token),
        `Webview script should no longer reference removed model toggle token: ${token}`,
      );
    }
  });

  test("renderTaskList updates summary counters and empty-state create CTA", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );

    const renderSource = extractBlockFromStartToken(
      source,
      "function renderTaskList(nextTasks) {",
    );

    const expectedTokens = [
      "summaryTotal.textContent = String(taskItems.length);",
      "summaryEnabled.textContent = String(enabledCount);",
      "summaryPaused.textContent = String(taskItems.length - enabledCount);",
      'data-open-create="true"',
      'escapeHtml(strings.emptyStateDescription || "")',
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(renderSource, token),
        `Expected task list summary token not found: ${token}`,
      );
    }
  });

  test("task cards use edit-title interaction and labeled action chips", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );

    const renderSource = extractBlockFromStartToken(
      source,
      "function renderTaskList(nextTasks) {",
    );

    const expectedTokens = [
      'class="task-title-button task-name" data-action="edit"',
      'class="btn-primary action-chip" data-action="run"',
      'class="btn-secondary action-chip" data-action="toggle"',
      "escapeHtml(strings.actionDelete)",
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(renderSource, token),
        `Expected labeled action token not found: ${token}`,
      );
    }

    assert.ok(
      !renderSource.includes('task-name clickable" data-action="toggle"'),
      "Task title should no longer toggle enabled state directly.",
    );
  });

  test("updateModelOptions renders grouped model entries and variant metadata", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );

    const updateModelOptionsSource = extractBlockFromStartToken(
      source,
      "function updateModelOptions(selection) {",
    );

    const updateVariantOptionsSource = extractBlockFromStartToken(
      source,
      "function updateModelVariantOptions(group, selection) {",
    );

    const groupTokens = [
      "var groups = Array.isArray(getActiveModelPickerGroups())",
      'escapeAttr(group.key || "")',
      'escapeHtml(group.label || "")',
      "updateModelVariantOptions(selectedGroup, selection);",
    ];

    for (const token of groupTokens) {
      assert.ok(
        sourceContainsToken(updateModelOptionsSource, token),
        `Expected updateModelOptions token not found: ${token}`,
      );
    }

    const variantTokens = [
      'data-model-id="',
      'escapeAttr(model.id || "")',
      'data-model-name="',
      'escapeAttr(model.name || "")',
      'data-model-vendor="',
      'escapeAttr(model.vendor || "")',
      'data-model-family="',
      'escapeAttr(model.family || "")',
      'data-model-version="',
      'escapeAttr(model.version || "")',
      'data-model-reasoning-effort="',
      'escapeAttr(variant.reasoningEffort || "")',
      "variants.length <= 1",
      "escapeHtml(",
      'variant.label || model.label || model.name || model.id || ""',
    ];

    for (const token of variantTokens) {
      assert.ok(
        sourceContainsToken(updateVariantOptionsSource, token),
        `Expected updateModelVariantOptions token not found: ${token}`,
      );
    }
  });

  test("model options render escaped provider headings with distinct selections", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const render = extractBlockFromStartToken(
      source,
      "function updateModelOptions(selection) {",
    );
    const groups = ["copilot", "openai-codex", 'ollama\"><script>'].map(
      (vendor, index) => ({
        key: `provider-${index}`,
        vendor,
        label: "Shared Model",
        variants: [{ model: { id: "shared", name: "Shared Model", vendor } }],
      }),
    );
    const select = { value: "", innerHTML: "" };
    const escape = (value: string) =>
      value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    const renderOptions = new Function(
      "modelSelect",
      "getActiveModelPickerGroups",
      "strings",
      "escapeAttr",
      "escapeHtml",
      `
      const clearUnavailableModelOptions = () => {};
      const findModelPickerSelection = () => null;
      const clearModelVariantOptions = () => {};
      const updateModelSelectionStatus = () => {};
      const selectHasOptionValue = () => false;
      const findModelPickerGroup = () => null;
      const updateModelVariantOptions = () => {};
      const scheduleLayoutRefresh = () => {};
      ${render}
      return updateModelOptions();
    `,
    );
    renderOptions(
      select,
      () => groups,
      { placeholderSelectModel: "Select" },
      escape,
      escape,
    );
    assert.strictEqual((select.innerHTML.match(/<optgroup /g) || []).length, 3);
    assert.ok(select.innerHTML.includes('<optgroup label="openai-codex">'));
    assert.ok(
      select.innerHTML.includes('label="ollama&quot;&gt;&lt;script&gt;"'),
    );
    assert.ok(!select.innerHTML.includes("<script>"));
    for (let index = 0; index < groups.length; index++) {
      assert.ok(select.innerHTML.includes(`value="provider-${index}"`));
    }
  });

  test("empty model catalogs invalidate configuration controls while retaining saved options", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const select = { value: "old-model", innerHTML: "" };
    let rendered: unknown;
    const update = new Function(
      "modelSelect",
      "updateModelVariantOptions",
      `
      const getActiveModelPickerGroups = () => [];
      const clearUnavailableModelOptions = () => {};
      const clearModelVariantOptions = () => {};
      const updateModelSelectionStatus = () => {};
      const strings = { placeholderNoModels: "No models" };
      const escapeHtml = value => value;
      ${extractFunctionSource(source, "updateModelOptions")}
      return updateModelOptions;
      `,
    )(select, (group: unknown, selection: unknown) => {
      rendered = { group, selection };
    });
    const saved = {
      model: "missing",
      modelConfiguration: { contextSize: 4096 },
    };
    assert.strictEqual(update(saved), false);
    assert.deepStrictEqual(rendered, { group: null, selection: saved });
    assert.deepStrictEqual(saved.modelConfiguration, { contextSize: 4096 });
  });

  test("unavailable model restoration invalidates stale configuration controls", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const select = {
      options: [] as unknown[],
      selectedIndex: -1,
      appendChild(option: unknown) {
        this.options.push(option);
      },
    };
    let rendered: unknown;
    const restore = new Function(
      "document",
      "updateModelVariantOptions",
      `
      const clearUnavailableModelOptions = () => {};
      const clearModelVariantOptions = () => {};
      const buildUnavailableModelLabel = selection => selection.model;
      const updateModelSelectionStatus = () => {};
      ${extractFunctionSource(source, "ensureUnavailableModelOption")}
      return ensureUnavailableModelOption;
      `,
    )(
      { createElement: () => ({ dataset: {} }) },
      (group: unknown, selection: unknown) => {
        rendered = { group, selection };
      },
    );
    const saved = {
      model: "missing",
      modelConfiguration: { reasoningEffort: "high" },
    };
    assert.strictEqual(restore(select, saved), true);
    assert.deepStrictEqual(rendered, { group: null, selection: saved });
    assert.strictEqual(select.selectedIndex, 0);
  });

  test("model preview note appears only for usable legacy reasoning choices", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const note = { textContent: "", style: { display: "" } };
    const api = new Function(
      "modelExperimentalNote",
      `
      var experimentalModelQualityEnabled = true;
      var experimentalModelQualityNote = "Preview";
      var strings = { labelModelNote: "Legacy" };
      var modelConfigurationState;
      ${extractFunctionSource(source, "updateModelExperimentalNote")}
      return { update: updateModelExperimentalNote, configure: value => modelConfigurationState = value };
      `,
    )(note);
    api.update({ variants: [{ model: { id: "plain" } }] });
    assert.strictEqual(note.style.display, "none");
    const preview = { variants: [{ reasoningEffort: "high" }] };
    api.update(preview);
    assert.strictEqual(note.style.display, "block");
    assert.strictEqual(note.textContent, "Legacy Preview");
    api.configure({});
    api.update(preview);
    assert.strictEqual(note.style.display, "none");
    assert.strictEqual(note.textContent, "");
  });

  test("model selection restores migrated effort without an enable checkbox", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const api = new Function(`
      var modelVariantSelect = {};
      var modelConfigurationExecutionEnabled = true;
      var pendingModelReasoningEffort = "high";
      var modelConfigurationState;
      var restored;
      const findModelPickerSelection = (groups) => ({ variant: groups[0].variants[0] });
      const renderModelConfigurationControls = (_model, selection) => {
        restored = selection;
        modelConfigurationState = selection.modelConfiguration;
      };
      const updateModelExperimentalNote = () => {};
      const clearModelVariantOptions = () => {};
      ${extractFunctionSource(source, "updateModelVariantOptions")}
      return { update: updateModelVariantOptions, restored: () => restored,
        pending: () => pendingModelReasoningEffort, unsupported: () => modelConfigurationExecutionEnabled = false };
    `)();
    const group = {
      variants: [
        {
          model: { id: "shared" },
          reasoningEffort: "high",
          legacyModelConfiguration: { reasoningEffort: "high" },
        },
      ],
    };
    const legacy = { model: "shared", modelReasoningEffort: "high" };
    api.update(group, legacy);
    assert.deepStrictEqual(api.restored().modelConfiguration, {
      reasoningEffort: "high",
    });
    assert.strictEqual(api.restored().modelReasoningEffort, "");
    assert.strictEqual(api.pending(), "");
    const explicit = {
      ...legacy,
      modelConfiguration: { reasoningEffort: "low" },
    };
    api.update(group, explicit);
    assert.strictEqual(api.restored(), explicit);
    const unmatched = { ...legacy, modelReasoningEffort: "medium" };
    api.update(group, unmatched);
    assert.strictEqual(api.restored(), unmatched);
    api.unsupported();
    api.update(group, legacy);
    assert.strictEqual(api.restored(), legacy);
  });

  test("variant changes resolve the selected legacy effort instead of resetting it to inheritance", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    let change: (() => void) | undefined;
    const variant = {
      key: "high",
      reasoningEffort: "high",
      model: { id: "shared", vendor: "copilot", version: "1" },
    };
    const group = { variants: [variant] };
    let rendered: unknown;
    const factory = new Function(
      "modelVariantSelect",
      "findModelPickerGroup",
      "updateModelVariantOptions",
      `
      var modelSelect = { value: "group" };
      var modelConfigurationState;
      var modelConfigurationExecutionEnabled = true;
      const clearPendingModelSelection = () => {};
      const getActiveModelPickerGroups = () => [];
      const renderModelConfigurationControls = () => {};
      const updateModelSelectionStatus = () => {};
      const scheduleLayoutRefresh = () => {};
      const clearChangedAgentHostBinding = () => {};
      ${extractBlockFromStartToken(source, "if (modelVariantSelect) {")}
    `,
    );
    factory(
      {
        value: "high",
        addEventListener: (_event: string, handler: () => void) => {
          change = handler;
        },
      },
      () => group,
      (selectedGroup: unknown, selection: unknown) => {
        rendered = { group: selectedGroup, selection };
      },
    );
    assert.ok(change);
    change!();
    assert.deepStrictEqual(rendered, {
      group,
      selection: {
        model: "shared",
        modelVendor: "copilot",
        modelVersion: "1",
        modelReasoningEffort: "high",
      },
    });
  });

  test("model changes show available schema settings without an enable checkbox", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    let change: (() => void) | undefined;
    let model: Record<string, unknown> = {
      configurationStatus: "available",
      configurationOptions: [{ key: "reasoningEffort" }],
    };
    const select = {
      value: "model",
      addEventListener: (_event: string, handler: () => void) => {
        change = handler;
      },
    };
    const api = new Function(
      "modelSelect",
      "findModelPickerGroup",
      `
      var modelConfigurationState;
      var agentHostModelsLoaded = true;
      const clearUnavailableModelOptions = () => {};
      var modelConfigurationExecutionEnabled = true;
      const clearPendingModelSelection = () => {};
      const getActiveModelPickerGroups = () => [];
      const updateModelVariantOptions = () => {};
      const updateModelSelectionStatus = () => {};
      const scheduleLayoutRefresh = () => {};
      const clearChangedAgentHostBinding = () => {};
      ${extractBlockFromStartToken(source, "if (modelSelect) {")}
      return { state: () => modelConfigurationState, unsupported: () => modelConfigurationExecutionEnabled = false };
      `,
    )(select, () => ({ variants: [{ model }] }));
    assert.ok(change);
    change!();
    assert.deepStrictEqual(api.state(), {});
    model = { configurationStatus: "unavailable", configurationOptions: [] };
    change!();
    assert.strictEqual(api.state(), undefined);
    model = {
      configurationStatus: "available",
      configurationOptions: [{ key: "mode" }],
    };
    change!();
    assert.deepStrictEqual(api.state(), {});
    api.unsupported();
    change!();
    assert.strictEqual(api.state(), undefined);
  });

  test("dynamic model controls retain numeric values and unavailable saved choices", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const render = extractFunctionSource(
      source,
      "renderModelConfigurationControls",
    );
    class Element {
      children: Element[] = [];
      value = "";
      textContent = "";
      id = "";
      htmlFor = "";
      className = "";
      checked = false;
      disabled = false;
      style: Record<string, string> = {};
      listeners: Record<string, () => void> = {};
      set innerHTML(_value: string) {
        this.children = [];
      }
      appendChild(child: Element) {
        this.children.push(child);
      }
      addEventListener(event: string, handler: () => void) {
        this.listeners[event] = handler;
      }
    }
    const controls = new Element();
    const group = new Element();
    const note = new Element();
    const reset = new Element();
    const factory = new Function(
      "document",
      "modelConfigurationControls",
      "modelConfigurationGroup",
      "modelConfigurationNote",
      "modelConfigurationReset",
      `
      var modelConfigurationState = {};
      var modelConfigurationExecutionEnabled = true;
      var activeConfigurationModel = null;
      var editingTaskSnapshot = null;
      var pendingModelReasoningEffort = "";
      var modelSelect = null;
      const rescueFocusFrom = () => {};
      function markTaskFormDirty() {}
      var strings = { labelInheritModelOptions: "Inherit", labelModelUnavailableSuffix: "Unavailable", labelDynamicModelOptionsBlocked: "Blocked" };
      var modelConfigurationSetup = null;
      ${extractFunctionSource(source, "renderModelConfigurationSetup")}
      ${render}
      ${extractFunctionSource(source, "copyModelConfigurationForForm")}
      ${extractFunctionSource(source, "isEditableModelConfiguration")}
      ${extractBlockFromStartToken(source, "if (modelConfigurationReset) {")}
      return { render: renderModelConfigurationControls, state: () => modelConfigurationState, disable: () => modelConfigurationExecutionEnabled = false, enable: () => modelConfigurationExecutionEnabled = true };
    `,
    );
    const api = factory(
      { createElement: () => new Element() },
      controls,
      group,
      note,
      reset,
    );
    const model = {
      configurationStatus: "available",
      configurationOptions: [
        {
          key: "contextSize",
          label: "Context",
          choices: [
            { value: "auto", label: "Auto" },
            { value: 4096, label: "Maximum" },
            { value: "4096", label: "String" },
          ],
        },
      ],
    };
    api.render(model, {});
    assert.deepStrictEqual(api.state(), {});
    assert.strictEqual(controls.children.length, 1);
    assert.ok(!source.includes("model-configuration-enabled"));
    api.render(model, { modelConfiguration: { contextSize: 4096 } });
    const select = controls.children[0].children[1];
    assert.strictEqual(select.value, "1");
    select.value = "2";
    select.listeners.change();
    assert.strictEqual(api.state().contextSize, "4096");
    api.disable();
    api.render(model, {});
    assert.strictEqual(api.state(), undefined);
    assert.strictEqual(
      controls.children.length,
      0,
      "A fresh form must not show detailed inputs without execution permission",
    );
    api.render(model, { modelConfiguration: { contextSize: 4096 } });
    assert.strictEqual(controls.children[0].children[1].disabled, true);
    assert.strictEqual(
      controls.children[0].children[1].children.length,
      2,
      "Read-only controls must contain only inheritance and the saved value, not advertised choices",
    );
    assert.strictEqual(reset.style.display, "inline-flex");
    assert.deepStrictEqual(api.state(), { contextSize: 4096 });
    api.enable();
    api.render(model, null);
    const restored = controls.children[0].children[1];
    assert.strictEqual(restored.disabled, false);
    assert.strictEqual(restored.value, "1");
    assert.strictEqual(restored.children.length, 4);
    assert.deepStrictEqual(
      api.state(),
      { contextSize: 4096 },
      "Restoring permission must preserve the saved numeric setting",
    );
    api.disable();
    api.render(model, null);
    assert.strictEqual(controls.children[0].children[1].disabled, true);
    assert.strictEqual(controls.children[0].children[1].children.length, 2);
    assert.deepStrictEqual(api.state(), { contextSize: 4096 });
    reset.listeners.click();
    assert.deepStrictEqual(api.state(), {});
    assert.strictEqual(controls.children.length, 0);
    assert.strictEqual(group.style.display, "block");
    api.render(model, { modelConfiguration: { contextSize: 8192 } });
    const missing = controls.children[0].children[1];
    assert.strictEqual(missing.value, "unavailable");
    assert.strictEqual(api.state().contextSize, 8192);
    assert.strictEqual(note.textContent, "Blocked");
    for (const rawConfiguration of [
      null,
      ["future"],
      "unexpected",
      { mode: { future: true } },
    ]) {
      api.render(model, { modelConfiguration: rawConfiguration });
      assert.deepStrictEqual(
        api.state(),
        rawConfiguration,
        "Invalid saved configuration must remain unchanged in the editor",
      );
      assert.strictEqual(
        controls.children.length,
        0,
        "Invalid settings must not become editable valid-looking choices",
      );
    }
  });

  test("configuration form copy and diff preserve invalid JSON values without prototype coercion", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const api =
      new Function(`${extractFunctionSource(source, "copyModelConfigurationForForm")}
      ${extractFunctionSource(source, "serializeModelConfigurationForDiff")}
      return { copy: copyModelConfigurationForForm, diff: serializeModelConfigurationForDiff };`)();
    for (const value of [
      null,
      ["future"],
      "raw",
      { mode: { future: true } },
      JSON.parse('{"__proto__":{"future":true}}'),
    ]) {
      const copied = api.copy(value);
      assert.deepStrictEqual(copied, value);
      assert.doesNotThrow(() => api.diff(copied));
      assert.strictEqual(api.diff(copied), api.diff(value));
    }
    assert.strictEqual(
      api.diff({ contextSize: 4096, mode: "fast:high" }),
      api.diff({ mode: "fast:high", contextSize: 4096 }),
    );
    assert.notStrictEqual(api.diff(null), api.diff({}));
  });

  test("unpermitted variant changes preserve saved overrides without clearing pending selection", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    let changed: (() => void) | undefined;
    const selector = {
      addEventListener: (_event: string, listener: () => void) => {
        changed = listener;
      },
    };
    const api = new Function(
      "modelVariantSelect",
      `var modelConfigurationExecutionEnabled=false;var modelConfigurationState={reasoningEffort:'high'};var cleared=0;function clearPendingModelSelection(){cleared++;}${extractBlockFromStartToken(source, "if (modelVariantSelect) {")}return {state:()=>modelConfigurationState,cleared:()=>cleared};`,
    )(selector);
    assert.ok(changed);
    changed!();
    assert.deepStrictEqual(api.state(), { reasoningEffort: "high" });
    assert.strictEqual(api.cleared(), 0);
  });

  test("legacy variant changes still apply when dynamic options are unsupported", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    let changed: (() => void) | undefined;
    const selector = {
      value: "",
      addEventListener: (_event: string, listener: () => void) => {
        changed = listener;
      },
    };
    const api = new Function(
      "modelVariantSelect",
      `var modelConfigurationExecutionEnabled=false;var modelConfigurationState=undefined;var cleared=0;var updated=0;var modelSelect={value:''};function getActiveModelPickerGroups(){return [];}function findModelPickerGroup(){return null;}function updateModelVariantOptions(){updated++;}function updateModelSelectionStatus(){}function scheduleLayoutRefresh(){}function clearChangedAgentHostBinding(){}function clearPendingModelSelection(){cleared++;}${extractBlockFromStartToken(source, "if (modelVariantSelect) {")}return {cleared:()=>cleared,updated:()=>updated};`,
    )(selector);
    assert.ok(changed);
    changed!();
    assert.strictEqual(api.cleared(), 1);
    assert.strictEqual(api.updated(), 1);
  });

  test("model picker gates detailed options on effective System permission but preserves legacy choices", () => {
    const provider = require("../../configured-model-provider");
    const executionDescriptor = Object.getOwnPropertyDescriptor(
      provider,
      "supportsConfiguredModelExecution",
    )!;
    const systemDescriptor = Object.getOwnPropertyDescriptor(
      provider,
      "supportsSystemMessageForwarding",
    )!;
    const declarationDescriptor = Object.getOwnPropertyDescriptor(
      provider,
      "hasSystemMessageDeclaration",
    )!;
    const wv = SchedulerWebview as unknown as {
      buildModelPickerPayload(models: ModelInfo[]): {
        modelConfigurationExecutionEnabled: boolean;
        experimentalModelQualityEnabled: boolean;
        modelPickerDefault: Array<{
          variants: Array<{
            reasoningEffort?: string;
            legacyModelConfiguration?: unknown;
          }>;
        }>;
      };
    };
    const models: ModelInfo[] = [
      {
        id: "gpt-5",
        name: "GPT-5",
        vendor: "copilot",
        family: "gpt-5",
        description: "",
        configurationStatus: "available",
        configurationOptions: [
          {
            key: "reasoningEffort",
            label: "Thinking",
            choices: [{ value: "high", label: "High" }],
          },
        ],
      },
    ];
    try {
      Object.defineProperty(provider, "hasSystemMessageDeclaration", {
        ...declarationDescriptor,
        value: () => true,
      });
      Object.defineProperty(provider, "supportsConfiguredModelExecution", {
        ...executionDescriptor,
        value: () => true,
      });
      Object.defineProperty(provider, "supportsSystemMessageForwarding", {
        ...systemDescriptor,
        value: () => false,
      });
      const payload = wv.buildModelPickerPayload(models);
      assert.strictEqual(payload.modelConfigurationExecutionEnabled, false);
      assert.strictEqual(payload.experimentalModelQualityEnabled, true);
      const variants = payload.modelPickerDefault[0].variants;
      assert.ok(variants.some((variant) => variant.reasoningEffort === "high"));
      for (const variant of variants)
        assert.strictEqual(variant.legacyModelConfiguration, undefined);

      Object.defineProperty(provider, "hasSystemMessageDeclaration", {
        ...declarationDescriptor,
        value: () => false,
      });
      const stable = wv.buildModelPickerPayload(models);
      assert.strictEqual(stable.experimentalModelQualityEnabled, false);
      assert.strictEqual(stable.modelConfigurationExecutionEnabled, false);
      assert.ok(
        stable.modelPickerDefault[0].variants.every(
          (variant) => !variant.reasoningEffort,
        ),
      );
      Object.defineProperty(provider, "hasSystemMessageDeclaration", {
        ...declarationDescriptor,
        value: () => true,
      });

      Object.defineProperty(provider, "supportsSystemMessageForwarding", {
        ...systemDescriptor,
        value: () => true,
      });
      const permitted = wv.buildModelPickerPayload(models);
      assert.strictEqual(permitted.modelConfigurationExecutionEnabled, true);
      assert.deepStrictEqual(
        permitted.modelPickerDefault[0].variants.find(
          (variant) => variant.reasoningEffort === "high",
        )?.legacyModelConfiguration,
        { reasoningEffort: "high" },
      );

      Object.defineProperty(provider, "supportsConfiguredModelExecution", {
        ...executionDescriptor,
        value: () => false,
      });
      assert.strictEqual(
        wv.buildModelPickerPayload(models).modelConfigurationExecutionEnabled,
        false,
      );
    } finally {
      Object.defineProperty(
        provider,
        "hasSystemMessageDeclaration",
        declarationDescriptor,
      );
      Object.defineProperty(
        provider,
        "supportsSystemMessageForwarding",
        systemDescriptor,
      );
      Object.defineProperty(
        provider,
        "supportsConfiguredModelExecution",
        executionDescriptor,
      );
    }
  });

  test("runtime setup payload distinguishes unsupported, undeclared, unenabled and enabled hosts", () => {
    const provider = require("../../configured-model-provider");
    const fields = [
      "supportsConfiguredModelExecution",
      "hasSystemMessageDeclaration",
      "supportsSystemMessageForwarding",
    ];
    const descriptors = fields.map(
      (field) => Object.getOwnPropertyDescriptor(provider, field)!,
    );
    const webview = SchedulerWebview as unknown as {
      buildModelPickerPayload(models: ModelInfo[]): {
        modelConfigurationExecutionEnabled: boolean;
        modelConfigurationSetupAvailable: boolean;
        modelConfigurationSetupNote: string;
      };
    };
    try {
      for (const scenario of [
        {
          support: false,
          declaration: true,
          permission: false,
          setup: false,
          note: messages.modelOptionsHostUnsupported(),
        },
        {
          support: true,
          declaration: false,
          permission: false,
          setup: false,
          note: messages.modelOptionsDeclarationMissing(),
        },
        {
          support: true,
          declaration: true,
          permission: false,
          setup: true,
          note: messages.modelOptionsEnableInstructions(),
        },
        {
          support: true,
          declaration: true,
          permission: true,
          setup: false,
          note: "",
        },
      ]) {
        const values = [
          scenario.support,
          scenario.declaration,
          scenario.permission,
        ];
        fields.forEach((field, index) => {
          Object.defineProperty(provider, field, {
            ...descriptors[index],
            value: () => values[index],
          });
        });
        const payload = webview.buildModelPickerPayload([]);
        assert.strictEqual(
          payload.modelConfigurationExecutionEnabled,
          scenario.support && scenario.permission,
        );
        assert.strictEqual(
          payload.modelConfigurationSetupAvailable,
          scenario.setup,
        );
        assert.strictEqual(payload.modelConfigurationSetupNote, scenario.note);
      }
    } finally {
      fields.forEach((field, index) =>
        Object.defineProperty(provider, field, descriptors[index]),
      );
    }
  });

  test("runtime setup button only opens the fixed settings command on an eligible host", async () => {
    const provider = require("../../configured-model-provider");
    const fields = [
      "supportsConfiguredModelExecution",
      "hasSystemMessageDeclaration",
      "supportsSystemMessageForwarding",
    ];
    const descriptors = fields.map(
      (field) => Object.getOwnPropertyDescriptor(provider, field)!,
    );
    const commandDescriptor = Object.getOwnPropertyDescriptor(
      vscode.commands,
      "executeCommand",
    )!;
    const warningDescriptor = Object.getOwnPropertyDescriptor(
      vscode.window,
      "showWarningMessage",
    )!;
    const warnings: string[] = [];
    const calls: Array<{ command: string; args: unknown[] }> = [];
    const webview = SchedulerWebview as unknown as {
      handleMessage(message: {
        type: "openModelRuntimeArguments";
      }): Promise<void>;
    };
    try {
      Object.defineProperty(vscode.commands, "executeCommand", {
        ...commandDescriptor,
        value: async (command: string, ...args: unknown[]) => {
          calls.push({ command, args });
        },
      });
      for (const values of [
        [false, true, false],
        [true, false, false],
        [true, true, true],
        [true, true, false],
      ]) {
        fields.forEach((field, index) =>
          Object.defineProperty(provider, field, {
            ...descriptors[index],
            value: () => values[index],
          }),
        );
        await webview.handleMessage({ type: "openModelRuntimeArguments" });
      }
      assert.deepStrictEqual(calls, [
        { command: "workbench.action.configureRuntimeArguments", args: [] },
      ]);
      Object.defineProperty(vscode.window, "showWarningMessage", {
        ...warningDescriptor,
        value: async (message: string) => {
          warnings.push(message);
        },
      });
      Object.defineProperty(vscode.commands, "executeCommand", {
        ...commandDescriptor,
        value: async () => {
          throw new Error("synthetic internal command failure");
        },
      });
      await assert.doesNotReject(
        webview.handleMessage({ type: "openModelRuntimeArguments" }),
      );
      assert.deepStrictEqual(warnings, [
        messages.modelRuntimeArgumentsUnavailable(),
      ]);
    } finally {
      Object.defineProperty(
        vscode.window,
        "showWarningMessage",
        warningDescriptor,
      );
      Object.defineProperty(
        vscode.commands,
        "executeCommand",
        commandDescriptor,
      );
      fields.forEach((field, index) =>
        Object.defineProperty(provider, field, descriptors[index]),
      );
    }
  });

  test("release channel navigation opens this extension's details and falls back to the fixed Marketplace page", async () => {
    const command = Object.getOwnPropertyDescriptor(
      vscode.commands,
      "executeCommand",
    )!;
    const external = Object.getOwnPropertyDescriptor(
      vscode.env,
      "openExternal",
    )!;
    const commands: Array<{ command: string; args: unknown[] }> = [];
    const destinations: string[] = [];
    let failCommand = false;
    const webview = SchedulerWebview as unknown as {
      handleMessage(message: { type: "openReleaseChannel" }): Promise<void>;
    };
    try {
      Object.defineProperty(vscode.commands, "executeCommand", {
        ...command,
        value: async (id: string, ...args: unknown[]) => {
          commands.push({ command: id, args });
          if (failCommand) throw new Error("synthetic command failure");
        },
      });
      Object.defineProperty(vscode.env, "openExternal", {
        ...external,
        value: async (uri: vscode.Uri) => {
          destinations.push(uri.toString(true));
          return true;
        },
      });
      await webview.handleMessage({ type: "openReleaseChannel" });
      assert.deepStrictEqual(commands, [
        { command: "extension.open", args: ["yamapan.copilot-scheduler"] },
      ]);
      assert.deepStrictEqual(destinations, []);

      failCommand = true;
      await webview.handleMessage({ type: "openReleaseChannel" });
      assert.deepStrictEqual(destinations, [
        "https://marketplace.visualstudio.com/items?itemName=yamapan.copilot-scheduler",
      ]);
    } finally {
      Object.defineProperty(vscode.commands, "executeCommand", command);
      Object.defineProperty(vscode.env, "openExternal", external);
    }
  });

  test("runtime setup click posts only an eligible fixed action", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    let click: (() => void) | undefined;
    const posted: unknown[] = [];
    const api = new Function(
      "modelConfigurationSetupButton",
      "vscode",
      `
      var modelConfigurationSetupAvailable = false;
      ${extractBlockFromStartToken(source, "if (modelConfigurationSetupButton) {")}
      return { enable: () => modelConfigurationSetupAvailable = true };
    `,
    )(
      {
        addEventListener: (_event: string, handler: () => void) => {
          click = handler;
        },
      },
      { postMessage: (message: unknown) => posted.push(message) },
    );
    assert.ok(click);
    click!();
    assert.deepStrictEqual(posted, []);
    api.enable();
    click!();
    assert.deepStrictEqual(posted, [{ type: "openModelRuntimeArguments" }]);
  });

  test("apply and help buttons post only eligible fixed actions", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    const handlers: Record<string, () => void> = {};
    const posted: unknown[] = [];
    const button = (name: string) => ({
      addEventListener: (_event: string, handler: () => void) => {
        handlers[name] = handler;
      },
    });
    const api = new Function(
      "modelConfigurationApplyButton",
      "modelConfigurationHelpButton",
      "vscode",
      `
      var modelConfigurationSetupAvailable = false;
      ${extractBlockFromStartToken(source, "if (modelConfigurationApplyButton) {")}
      ${extractBlockFromStartToken(source, "if (modelConfigurationHelpButton) {")}
      return { enable: () => modelConfigurationSetupAvailable = true };
    `,
    )(button("apply"), button("help"), {
      postMessage: (message: unknown) => posted.push(message),
    });
    handlers.apply();
    handlers.help();
    assert.deepStrictEqual(posted, []);
    api.enable();
    handlers.apply();
    handlers.help();
    assert.deepStrictEqual(posted, [
      { type: "applyModelRuntimeArguments" },
      { type: "openAutoEnableSettings" },
    ]);
  });

  test("detailed options note distinguishes effective permission from declaration and model consent", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../src/i18n.ts"),
      "utf8",
    );
    for (const token of [
      "Scheduler's languageModelSystem permission",
      "saved overrides stay read-only",
      "languageModelSystem 許可が必要です",
      "読み取り専用のまま保持",
    ])
      assert.ok(
        sourceContainsToken(source, token),
        `Missing note token: ${token}`,
      );
    assert.ok(
      !sourceContainsToken(
        source,
        "must start its prompt with an explicit chat participant",
      ),
    );
  });

  test("invalid model configuration repairs only on explicit reset", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );
    let onClick: (() => void) | undefined;
    const reset = {
      addEventListener: (_event: string, handler: () => void) => {
        onClick = handler;
      },
    };
    const api = new Function(
      "modelConfigurationReset",
      `
      var modelConfigurationState = null;
      var pendingModelReasoningEffort = "high";
      var activeConfigurationModel = null;
      var renders = 0;
      function renderModelConfigurationControls() { renders++; }
      function markTaskFormDirty() {}
      ${extractBlockFromStartToken(source, "if (modelConfigurationReset) {")}
      return { state: () => modelConfigurationState, pending: () => pendingModelReasoningEffort, renders: () => renders };
    `,
    )(reset);
    assert.strictEqual(api.state(), null);
    assert.strictEqual(api.renders(), 0);
    assert.ok(onClick);
    onClick!();
    assert.deepStrictEqual(api.state(), {});
    assert.strictEqual(api.pending(), "");
    assert.strictEqual(api.renders(), 1);
  });

  test("model refresh failure invalidates stale choices without overwriting a newer refresh", async () => {
    const wv = SchedulerWebview as unknown as {
      cachedModels: ModelInfo[];
      cachedAgents: unknown[];
      modelRefreshGeneration: number;
      refreshAgentsAndModels(force: boolean): Promise<void>;
    };
    const originalModels = wv.cachedModels;
    const originalAgents = wv.cachedAgents;
    const originalGeneration = wv.modelRefreshGeneration;
    const getModels = CopilotExecutor.getAvailableModelsWithSource;
    const getAgents = CopilotExecutor.getAllAgents;
    const fresh: ModelInfo = {
      id: "fresh",
      name: "Fresh",
      vendor: "copilot",
      description: "",
      configurationStatus: "available",
      configurationOptions: [
        {
          key: "reasoningEffort",
          label: "Thinking",
          choices: [{ value: "high", label: "High" }],
        },
      ],
    };
    try {
      CopilotExecutor.getAllAgents = async () => [];
      wv.cachedModels = [fresh];
      CopilotExecutor.getAvailableModelsWithSource = async () => {
        throw new Error("catalog failed");
      };
      await wv.refreshAgentsAndModels(true);
      assert.strictEqual(wv.cachedModels[0].id, "fresh");
      assert.strictEqual(wv.cachedModels[0].configurationStatus, "unavailable");
      assert.deepStrictEqual(wv.cachedModels[0].configurationOptions, []);
      let rejectOlder: ((error: Error) => void) | undefined;
      let markStarted: (() => void) | undefined;
      const started = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      CopilotExecutor.getAvailableModelsWithSource = () =>
        new Promise((_, reject) => {
          rejectOlder = reject;
          markStarted!();
        });
      const older = wv.refreshAgentsAndModels(true);
      await started;
      CopilotExecutor.getAvailableModelsWithSource = async () => ({
        source: "api",
        models: [fresh],
      });
      await wv.refreshAgentsAndModels(true);
      rejectOlder!(new Error("old refresh failed"));
      await older;
      assert.strictEqual(wv.cachedModels[0].configurationStatus, "available");
      assert.strictEqual(wv.cachedModels[0].configurationOptions?.length, 1);
    } finally {
      CopilotExecutor.getAvailableModelsWithSource = getModels;
      CopilotExecutor.getAllAgents = getAgents;
      wv.cachedModels = originalModels;
      wv.cachedAgents = originalAgents;
      wv.modelRefreshGeneration = originalGeneration;
    }
  });

  test("webview refresh builds default and expanded model picker payloads", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../src/schedulerWebview.ts"),
      "utf8",
    );

    const expectedTokens = [
      "buildModelPickerGroups,",
      "filterPickerModelCatalog,",
      "modelPickerDefault: relabelDefaultVariant(",
      "includeExperimentalModelQualityVariants:",
      "experimentalModelQualityEnabled",
      "messages.labelModelExperimentalNote()",
      "this.cachedModels = this.localizeCachedModels(result.models);",
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(source, token),
        `Expected picker filter token not found: ${token}`,
      );
    }

    const removedTokens = [
      "filterExpandedPickerModelCatalog,",
      "modelPickerAll: relabelDefaultVariant(",
      "buildModelPickerGroups(filterExpandedPickerModelCatalog(models))",
    ];

    for (const token of removedTokens) {
      assert.ok(
        !sourceContainsToken(source, token),
        `Picker payload should no longer include token: ${token}`,
      );
    }
  });

  test("model catalog diagnostics include reasoning effort metadata", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../src/extension.ts"),
      "utf8",
    );

    const expectedTokens = [
      "readSafeLanguageModelSettings",
      "safeModelSettings",
      "relatedSettings: readRelevantReasoningSettings()",
      "languageModelsConfig:",
      "key: variant.key",
      "reasoningEffort: variant.reasoningEffort",
      "github.copilot.chat.reasoningEffortOverride",
      "github.copilot.chat.responsesApiReasoningEffort",
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(source, token),
        `Expected diagnostic reasoning effort token not found: ${token}`,
      );
    }
  });

  test("unresolved saved model selections remain visible in the webview", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );

    const expectedTokens = [
      'var modelSelectionStatus = document.getElementById("model-selection-status")',
      "function ensureUnavailableModelOption(selectEl, selection) {",
      'option.dataset.unresolved = "true"',
      "option.dataset.modelId = modelId",
      'strings.labelModelUnavailableNote || ""',
      "option.dataset.modelReasoningEffort = String(",
      "getSelectedVariantOption() || getSelectedBaseModelOption()",
      "return ensureUnavailableModelOption(modelSelect, selection);",
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(source, token),
        `Expected unresolved model token not found: ${token}`,
      );
    }
  });

  test("workspace location edit restoration retains corrupt values until explicit repair", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"), "utf8",
    );
    const select = {
      value: "default",
      disabled: false,
      options: [] as Array<{ value: string; remove(): void }>,
      appendChild(option: { value: string; remove(): void }) {
        this.options.push(option);
      },
    };
    const status = { textContent: "" };
    const cli = { checked: false };
    const target = { value: "" };
    let model = "";
    const context = {
      agentHostWorkspaceModeSelect: select,
      agentHostWorkspaceModeStatus: status,
      savedAgentHostWorkspaceMode: undefined,
      useCopilotCliInput: cli,
      taskTimeoutModeSelect: null,
      taskTimeoutMinutesInput: null,
      targetChatSelect: target,
      pendingModelValue: "",
      getCurrentModelSelection: () => ({ model }),
      strings: {
        agentHostWorkspaceModeInvalid: "invalid",
        agentHostWorkspaceModeInactive: "inactive",
      },
      document: {
        createElement: () => {
          const option = {
            value: "",
            textContent: "",
            remove() {
              select.options.splice(select.options.indexOf(option), 1);
            },
          };
          return option;
        },
      },
      editingTaskSnapshot: {} as { agentHostWorkspaceMode?: unknown },
      editingTaskNormalizedSnapshot: null,
      defaultJitterSeconds: 0,
      serializeAttachments: (value: unknown) => JSON.stringify(value ?? []),
    };
    const factory = new Function(...Object.keys(context), [
      ...[
        "getAgentHostWorkspaceModeForSubmit",
        "setAgentHostWorkspaceModeSelection",
        "updateAgentHostWorkspaceModeAvailability",
        "getSavedTaskField",
        "getUseCopilotCliForSubmit",
        "getTimeoutForSubmit",
        "normalizeTaskForEditDiff",
        "serializeModelConfigurationForDiff",
        "normalizeSkillRefClient",
        "boundedNumber",
        "buildTaskUpdateData",
      ].map((name) => extractFunctionSource(source, name)),
      "return { get: getAgentHostWorkspaceModeForSubmit, set: setAgentHostWorkspaceModeSelection, update: updateAgentHostWorkspaceModeAvailability, normalize: normalizeTaskForEditDiff, diff: buildTaskUpdateData };",
    ].join("\n"));
    const form = factory(...Object.values(context));
    for (const saved of [
      undefined, "folder", "worktree", "default", "unknown", null, 0,
      { invalid: true },
    ]) {
      form.set(saved);
      context.editingTaskSnapshot.agentHostWorkspaceMode = saved;
      assert.strictEqual(form.get(), saved);
      assert.deepStrictEqual(form.diff({ agentHostWorkspaceMode: form.get() }), {});
      assert.strictEqual(
        form.normalize({ agentHostWorkspaceMode: form.get() }).agentHostWorkspaceMode,
        form.normalize({ agentHostWorkspaceMode: saved }).agentHostWorkspaceMode,
        "Unrelated edits must not clear saved values",
      );
    }
    select.value = "default";
    assert.strictEqual(form.get(), undefined);
    assert.deepStrictEqual(form.diff({ agentHostWorkspaceMode: undefined }), {
      agentHostWorkspaceMode: "default",
    });
    select.value = "folder";
    cli.checked = true;
    form.update();
    assert.strictEqual(select.disabled, false, "CLI without a model is not an actual CLI route");
    model = "chosen";
    form.update();
    assert.strictEqual(select.disabled, true);
    assert.strictEqual(form.get(), "folder");
    cli.checked = false;
    target.value = "bound-chat";
    form.update();
    assert.strictEqual(select.disabled, true);
    assert.strictEqual(form.get(), "folder");
    target.value = "";
    form.update();
    assert.strictEqual(select.disabled, false);
    form.set(undefined);
    assert.strictEqual(select.value, "default");
    assert.strictEqual(form.get(), undefined);
    for (const token of [
      "setAgentHostWorkspaceModeSelection(task.agentHostWorkspaceMode)",
      "setAgentHostWorkspaceModeSelection(undefined)",
      "agentHostWorkspaceMode: workspaceMode",
    ]) assert.ok(sourceContainsToken(source, token));
  });

  test("edit submit path diffs unchanged fields before posting updateTask", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../../media/schedulerWebview.js"),
      "utf8",
    );

    const expectedTokens = [
      "var editingTaskSnapshot = null;",
      "var editingTaskNormalizedSnapshot = null;",
      "function normalizeTaskForEditDiff(task) {",
      "function buildTaskUpdateData(taskData) {",
      "editingTaskSnapshot = null;",
      "editingTaskNormalizedSnapshot = null;",
      "editingTaskSnapshot = Object.assign({}, task);",
      "editingTaskNormalizedSnapshot = normalizeTaskForEditDiff(task);",
      "var normalizedOriginal = editingTaskNormalizedSnapshot;",
      "var submittedTaskData = editingTaskId",
      "? buildTaskUpdateData(taskData)",
      "data: submittedTaskData,",
    ];

    for (const token of expectedTokens) {
      assert.ok(
        sourceContainsToken(source, token),
        `Expected edit diff token not found: ${token}`,
      );
    }
  });
});

suite("Sanitizer Contract Sync Tests", () => {
  test("Critical sanitizer token sets stay aligned between extension and webview", () => {
    const webviewScriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const extensionSanitizerPath = path.resolve(
      __dirname,
      "../../../src/errorSanitizer.ts",
    );

    const webviewSource = fs.readFileSync(webviewScriptPath, "utf8");
    const extensionSource = fs.readFileSync(extensionSanitizerPath, "utf8");

    const webviewSensitiveSource = extractFunctionSource(
      webviewSource,
      "sanitizeSensitiveDetails",
    );
    const extensionSensitiveSource = extractFunctionSource(
      extensionSource,
      "sanitizeSensitiveDetails",
    );
    const webviewPathSource = extractFunctionSource(
      webviewSource,
      "sanitizeAbsolutePaths",
    );
    const extensionPathSource = extractFunctionSource(
      extensionSource,
      "sanitizeAbsolutePathDetails",
    );

    const sensitiveTokens = [
      "Authorization\\s*:\\s*(?:Bearer|Basic|Token)",
      "access[_-]?token|refresh[_-]?token|id[_-]?token|token|api[_-]?key|apikey|password|passwd",
    ];
    const pathTokens = [
      "open|stat|lstat|scandir|unlink|readFile|writeFile|rename|mkdir|rmdir|readdir|readlink|realpath|opendir|copyfile|access|chmod",
    ];

    for (const token of sensitiveTokens) {
      assert.ok(
        extensionSensitiveSource.includes(token),
        `Extension sensitive-detail sanitizer is missing token set: ${token}`,
      );
      assert.ok(
        webviewSensitiveSource.includes(token),
        `Webview sensitive-detail sanitizer is missing token set: ${token}`,
      );
    }

    for (const token of pathTokens) {
      assert.ok(
        extensionPathSource.includes(token),
        `Extension path sanitizer is missing token set: ${token}`,
      );
      assert.ok(
        webviewPathSource.includes(token),
        `Webview path sanitizer is missing token set: ${token}`,
      );
    }
  });
});

suite("Sanitizer Behavior Parity Tests", () => {
  test("Extension and webview sanitizers produce identical outputs", async () => {
    const { __testOnly } = await import("../../extension");
    const extSanitize = __testOnly.sanitizeErrorDetailsForLog as
      | ((message: string) => string)
      | undefined;
    const webviewSanitize = loadWebviewSanitizeFunction(
      messages.redactedPlaceholder(),
    );

    assert.ok(typeof extSanitize === "function");
    assert.ok(typeof webviewSanitize === "function");

    runSanitizerParityCases(extSanitize!, webviewSanitize);
  });
});

suite("SchedulerWebview Error Detail Sanitization Tests", () => {
  test("Sanitizes absolute paths to basenames (Windows and POSIX)", () => {
    const wv = SchedulerWebview as unknown as {
      sanitizeErrorDetailsForUser?: (message: string) => string;
    };

    assert.ok(typeof wv.sanitizeErrorDetailsForUser === "function");

    const sanitize = wv.sanitizeErrorDetailsForUser!;

    runSharedSanitizerCases(sanitize, messages.redactedPlaceholder());
  });

  test("Falls back to localized unknown on empty/whitespace outputs", () => {
    const wv = SchedulerWebview as unknown as {
      sanitizeErrorDetailsForUser?: (message: string) => string;
    };

    assert.ok(typeof wv.sanitizeErrorDetailsForUser === "function");
    const sanitize = wv.sanitizeErrorDetailsForUser!;

    assert.strictEqual(sanitize(""), messages.webviewUnknown());
    assert.strictEqual(sanitize("   \t\n"), messages.webviewUnknown());
  });
});

suite("SchedulerWebview showError Sanitization Tests", () => {
  test("showError sanitizes absolute paths before posting", () => {
    const wv = SchedulerWebview as unknown as {
      panel?: WebviewPanelLike;
      webviewReady?: boolean;
      pendingMessages?: unknown[];
    };

    const originalPanel = wv.panel;
    const originalReady = wv.webviewReady;
    const originalPending = wv.pendingMessages;

    const sent: unknown[] = [];

    try {
      wv.panel = {
        webview: {
          postMessage: (message: unknown) => {
            sent.push(message);
            return Promise.resolve(true);
          },
        },
      };
      wv.webviewReady = true;
      wv.pendingMessages = [];

      SchedulerWebview.showError(
        "ENOENT: no such file or directory, open 'C:\\Users\\me\\secret folder\\a b.md'",
      );

      assert.strictEqual(sent.length, 1);
      const m = sent[0] as { type?: unknown; text?: unknown };
      assert.strictEqual(m.type, "showError");
      assert.ok(typeof m.text === "string");
      assert.ok(!(m.text as string).includes("C:\\Users\\me"));
      assert.ok((m.text as string).includes("a b.md"));
    } finally {
      wv.panel = originalPanel;
      wv.webviewReady = originalReady;
      wv.pendingMessages = originalPending;
    }
  });

  test("showError falls back to localized unknown text when message is empty", () => {
    const wv = SchedulerWebview as unknown as {
      panel?: WebviewPanelLike;
      webviewReady?: boolean;
      pendingMessages?: unknown[];
    };

    const originalPanel = wv.panel;
    const originalReady = wv.webviewReady;
    const originalPending = wv.pendingMessages;

    const sent: unknown[] = [];

    try {
      wv.panel = {
        webview: {
          postMessage: (message: unknown) => {
            sent.push(message);
            return Promise.resolve(true);
          },
        },
      };
      wv.webviewReady = true;
      wv.pendingMessages = [];

      SchedulerWebview.showError("");

      assert.strictEqual(sent.length, 1);
      const m = sent[0] as { type?: unknown; text?: unknown };
      assert.strictEqual(m.type, "showError");
      assert.strictEqual(m.text, messages.webviewUnknown());
    } finally {
      wv.panel = originalPanel;
      wv.webviewReady = originalReady;
      wv.pendingMessages = originalPending;
    }
  });

  test("showError falls back to localized unknown text when message is whitespace only", () => {
    const wv = SchedulerWebview as unknown as {
      panel?: WebviewPanelLike;
      webviewReady?: boolean;
      pendingMessages?: unknown[];
    };

    const originalPanel = wv.panel;
    const originalReady = wv.webviewReady;
    const originalPending = wv.pendingMessages;

    const sent: unknown[] = [];

    try {
      wv.panel = {
        webview: {
          postMessage: (message: unknown) => {
            sent.push(message);
            return Promise.resolve(true);
          },
        },
      };
      wv.webviewReady = true;
      wv.pendingMessages = [];

      SchedulerWebview.showError("   ");

      assert.strictEqual(sent.length, 1);
      const m = sent[0] as { type?: unknown; text?: unknown };
      assert.strictEqual(m.type, "showError");
      assert.strictEqual(m.text, messages.webviewUnknown());
    } finally {
      wv.panel = originalPanel;
      wv.webviewReady = originalReady;
      wv.pendingMessages = originalPending;
    }
  });
});

suite("SchedulerWebview Template Load Error Feedback Tests", () => {
  test("Template load failure posts showError to webview", async () => {
    const wv = SchedulerWebview as unknown as {
      panel?: WebviewPanelLike;
      webviewReady?: boolean;
      pendingMessages?: unknown[];
      cachedPromptTemplates?: unknown[];
      loadPromptTemplateContent?: (
        templatePath: string,
        source: "local" | "global",
        formGeneration?: number,
        templateRequestId?: number,
      ) => Promise<void>;
    };

    const originalPanel = wv.panel;
    const originalReady = wv.webviewReady;
    const originalPending = wv.pendingMessages;
    const originalTemplates = wv.cachedPromptTemplates;

    const sent: unknown[] = [];

    try {
      wv.panel = {
        webview: {
          postMessage: (message: unknown) => {
            sent.push(message);
            return Promise.resolve(true);
          },
        },
      };
      wv.webviewReady = true;
      wv.pendingMessages = [];
      wv.cachedPromptTemplates = [];

      assert.ok(typeof wv.loadPromptTemplateContent === "function");

      await wv.loadPromptTemplateContent!(
        "C:\\outside\\not-allowed.md",
        "local",
        3,
        42,
      );

      const showErrorMessage = (
        sent as Array<{ type?: unknown; text?: unknown; formGeneration?: unknown; templateRequestId?: unknown }>
      ).find((m) => m.type === "showError");
      assert.ok(showErrorMessage);
      assert.strictEqual(showErrorMessage?.text, messages.templateLoadError());
      assert.strictEqual(showErrorMessage?.formGeneration, 3);
      assert.strictEqual(showErrorMessage?.templateRequestId, 42);
    } finally {
      wv.panel = originalPanel;
      wv.webviewReady = originalReady;
      wv.pendingMessages = originalPending;
      wv.cachedPromptTemplates = originalTemplates;
    }
  });

  test("showError handler clears template-loading submit guard", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");

    const showErrorCaseStart = source.indexOf('case "showError":');
    assert.ok(showErrorCaseStart >= 0, "showError case was not found.");

    const showErrorCaseEnd = source.indexOf(
      "} catch (e) {",
      showErrorCaseStart,
    );
    assert.ok(
      showErrorCaseEnd > showErrorCaseStart,
      "showError case end was not found.",
    );

    const showErrorCaseSource = source.slice(
      showErrorCaseStart,
      showErrorCaseEnd,
    );

    const expectedTokensInOrder = [
      "showFormError(displayText, 8000)",
      "clearTemplateLoading()",
      "clearPendingSubmitState()",
      'switchTab("create")',
    ];

    assertTokensInOrder(
      showErrorCaseSource,
      expectedTokensInOrder,
      "Expected token not found",
    );
  });

  test("refreshCachesAndNotifyPanel keeps cached templates on refresh failure", async () => {
    const wv = SchedulerWebview as unknown as {
      panel?: WebviewPanelLike;
      webviewReady?: boolean;
      pendingMessages?: unknown[];
      cachedPromptTemplates?: unknown[];
      hasShownPromptTemplateRefreshError?: boolean;
      refreshAgentsAndModels?: (force?: boolean) => Promise<void>;
      refreshPromptTemplates?: (force?: boolean) => Promise<void>;
      refreshCachesAndNotifyPanel?: (force?: boolean) => Promise<void>;
    };

    const originalPanel = wv.panel;
    const originalReady = wv.webviewReady;
    const originalPending = wv.pendingMessages;
    const originalTemplates = wv.cachedPromptTemplates;
    const originalRefreshAgentsAndModels = wv.refreshAgentsAndModels;
    const originalRefreshPromptTemplates = wv.refreshPromptTemplates;
    const originalErrorShown = wv.hasShownPromptTemplateRefreshError;

    const sent: unknown[] = [];
    const cachedTemplates = [{ path: "a.md", name: "alpha", source: "local" }];

    try {
      wv.panel = {
        webview: {
          postMessage: (message: unknown) => {
            sent.push(message);
            return Promise.resolve(true);
          },
        },
      };
      wv.webviewReady = true;
      wv.pendingMessages = [];
      wv.cachedPromptTemplates = cachedTemplates;
      wv.hasShownPromptTemplateRefreshError = false;
      wv.refreshAgentsAndModels = async () => {};
      wv.refreshPromptTemplates = async () => {
        throw new Error("template refresh failed");
      };

      assert.ok(typeof wv.refreshCachesAndNotifyPanel === "function");

      await wv.refreshCachesAndNotifyPanel!(true);
      await wv.refreshCachesAndNotifyPanel!(true);

      assert.deepStrictEqual(wv.cachedPromptTemplates, cachedTemplates);

      const templateUpdates = (
        sent as Array<{ type?: unknown; templates?: unknown }>
      ).filter((message) => message.type === "updatePromptTemplates");
      assert.ok(templateUpdates.length >= 1);
      assert.deepStrictEqual(templateUpdates[0]?.templates, cachedTemplates);

      const showErrors = (
        sent as Array<{ type?: unknown; text?: unknown }>
      ).filter((message) => message.type === "showError");
      assert.strictEqual(showErrors.length, 1);
      assert.strictEqual(showErrors[0]?.text, messages.templateLoadError());
    } finally {
      wv.panel = originalPanel;
      wv.webviewReady = originalReady;
      wv.pendingMessages = originalPending;
      wv.cachedPromptTemplates = originalTemplates;
      wv.refreshAgentsAndModels = originalRefreshAgentsAndModels;
      wv.refreshPromptTemplates = originalRefreshPromptTemplates;
      wv.hasShownPromptTemplateRefreshError = originalErrorShown;
    }
  });

  test("refreshPrompts keeps cached templates and shows template error on failure", async () => {
    const wv = SchedulerWebview as unknown as {
      panel?: WebviewPanelLike;
      webviewReady?: boolean;
      pendingMessages?: unknown[];
      cachedPromptTemplates?: unknown[];
      hasShownPromptTemplateRefreshError?: boolean;
      refreshPromptTemplates?: (force?: boolean) => Promise<void>;
      handleMessage?: (message: { type: "refreshPrompts" }) => Promise<void>;
    };

    const originalPanel = wv.panel;
    const originalReady = wv.webviewReady;
    const originalPending = wv.pendingMessages;
    const originalTemplates = wv.cachedPromptTemplates;
    const originalRefreshPromptTemplates = wv.refreshPromptTemplates;
    const originalErrorShown = wv.hasShownPromptTemplateRefreshError;

    const sent: unknown[] = [];
    const cachedTemplates = [{ path: "a.md", name: "alpha", source: "local" }];

    try {
      wv.panel = {
        webview: {
          postMessage: (message: unknown) => {
            sent.push(message);
            return Promise.resolve(true);
          },
        },
      };
      wv.webviewReady = true;
      wv.pendingMessages = [];
      wv.cachedPromptTemplates = cachedTemplates;
      wv.hasShownPromptTemplateRefreshError = true;
      wv.refreshPromptTemplates = async () => {
        throw new Error("template refresh failed");
      };

      assert.ok(typeof wv.handleMessage === "function");

      await wv.handleMessage!({ type: "refreshPrompts" });

      assert.deepStrictEqual(wv.cachedPromptTemplates, cachedTemplates);
      assert.strictEqual(wv.hasShownPromptTemplateRefreshError, true);

      const templateUpdates = (
        sent as Array<{ type?: unknown; templates?: unknown }>
      ).filter((message) => message.type === "updatePromptTemplates");
      assert.strictEqual(templateUpdates.length, 1);
      assert.deepStrictEqual(templateUpdates[0]?.templates, cachedTemplates);

      const showErrors = (
        sent as Array<{ type?: unknown; text?: unknown }>
      ).filter((message) => message.type === "showError");
      assert.strictEqual(showErrors.length, 1);
      assert.strictEqual(showErrors[0]?.text, messages.templateLoadError());
    } finally {
      wv.panel = originalPanel;
      wv.webviewReady = originalReady;
      wv.pendingMessages = originalPending;
      wv.cachedPromptTemplates = originalTemplates;
      wv.refreshPromptTemplates = originalRefreshPromptTemplates;
      wv.hasShownPromptTemplateRefreshError = originalErrorShown;
    }
  });

  test("resetWebviewReadyState clears the prompt template refresh error guard", () => {
    const wv = SchedulerWebview as unknown as {
      webviewReady?: boolean;
      pendingMessages?: unknown[];
      hasShownPromptTemplateRefreshError?: boolean;
      resetWebviewReadyState?: () => void;
    };

    const originalReady = wv.webviewReady;
    const originalPending = wv.pendingMessages;
    const originalErrorShown = wv.hasShownPromptTemplateRefreshError;

    try {
      wv.webviewReady = true;
      wv.pendingMessages = [{ type: "updatePromptTemplates" }];
      wv.hasShownPromptTemplateRefreshError = true;

      assert.ok(typeof wv.resetWebviewReadyState === "function");
      wv.resetWebviewReadyState();

      assert.strictEqual(wv.webviewReady, false);
      assert.deepStrictEqual(wv.pendingMessages, []);
      assert.strictEqual(wv.hasShownPromptTemplateRefreshError, false);
    } finally {
      wv.webviewReady = originalReady;
      wv.pendingMessages = originalPending;
      wv.hasShownPromptTemplateRefreshError = originalErrorShown;
    }
  });

  test("webview script uses displayName when rendering template options", () => {
    const scriptPath = path.resolve(
      __dirname,
      "../../../media/schedulerWebview.js",
    );
    const source = fs.readFileSync(scriptPath, "utf8");
    const updateTemplateOptionsBlock = extractFunctionSource(
      source,
      "updateTemplateOptions",
    );

    assert.ok(
      sourceContainsToken(
        updateTemplateOptionsBlock,
        'var displayName = t.displayName || t.name || "";',
      ),
      "template option rendering should prefer displayName over name.",
    );
    assert.ok(
      sourceContainsToken(
        updateTemplateOptionsBlock,
        "escapeHtml(displayName)",
      ),
      "template option rendering should escape the resolved display name.",
    );
  });

  test("prompt template discovery uses Uri-based directory traversal", async () => {
    const tempRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "copilot-scheduler-webview-templates-"),
    );
    const workspaceOne = path.join(tempRoot, "ws-one");
    const workspaceTwo = path.join(tempRoot, "ws-two");
    const globalPromptsRoot = path.join(tempRoot, "global-prompts");

    const wv = SchedulerWebview as unknown as {
      getPromptTemplates?: () => Promise<
        Array<{
          path: string;
          name: string;
          source: "local" | "global";
          displayName?: string;
        }>
      >;
    };

    const originalWorkspaceFolders = vscode.workspace.workspaceFolders;
    const originalGetConfiguration = vscode.workspace.getConfiguration;

    try {
      fs.mkdirSync(path.join(workspaceOne, ".github", "prompts", "team"), {
        recursive: true,
      });
      fs.mkdirSync(path.join(workspaceTwo, ".github", "prompts"), {
        recursive: true,
      });
      fs.mkdirSync(globalPromptsRoot, { recursive: true });

      fs.writeFileSync(
        path.join(workspaceOne, ".github", "prompts", "daily.prompt.md"),
        "daily",
        "utf8",
      );
      fs.writeFileSync(
        path.join(workspaceOne, ".github", "prompts", "team", "shared.md"),
        "shared one",
        "utf8",
      );
      fs.writeFileSync(
        path.join(workspaceOne, ".github", "prompts", "ignore.agent.md"),
        "agent",
        "utf8",
      );
      fs.writeFileSync(
        path.join(workspaceTwo, ".github", "prompts", "shared.md"),
        "shared two",
        "utf8",
      );
      fs.writeFileSync(
        path.join(globalPromptsRoot, "shared.md"),
        "shared global",
        "utf8",
      );
      fs.writeFileSync(
        path.join(globalPromptsRoot, "ignored.instructions.md"),
        "instructions",
        "utf8",
      );

      Object.defineProperty(vscode.workspace, "workspaceFolders", {
        value: [
          {
            index: 0,
            name: "ws-one",
            uri: vscode.Uri.file(workspaceOne),
          },
          {
            index: 1,
            name: "ws-two",
            uri: vscode.Uri.file(workspaceTwo),
          },
        ] satisfies vscode.WorkspaceFolder[],
        configurable: true,
      });

      (
        vscode.workspace as typeof vscode.workspace & {
          getConfiguration: typeof vscode.workspace.getConfiguration;
        }
      ).getConfiguration = ((section?: string) => {
        const config = originalGetConfiguration.call(vscode.workspace, section);
        if (section !== "copilotScheduler") {
          return config;
        }
        return {
          ...config,
          get<T>(key: string, defaultValue?: T): T {
            if (key === "globalPromptsPath") {
              return globalPromptsRoot as T;
            }
            return config.get<T>(key, defaultValue as T);
          },
        } as vscode.WorkspaceConfiguration;
      }) as typeof vscode.workspace.getConfiguration;

      assert.ok(typeof wv.getPromptTemplates === "function");

      const templates = await wv.getPromptTemplates!();
      const fileNames = templates.map((template) =>
        path.basename(template.path),
      );

      assert.ok(fileNames.includes("daily.prompt.md"));
      assert.ok(!fileNames.includes("ignore.agent.md"));
      assert.ok(!fileNames.includes("ignored.instructions.md"));

      const daily = templates.find(
        (template) => path.basename(template.path) === "daily.prompt.md",
      );
      assert.ok(daily);
      assert.strictEqual(daily?.name, "daily");
      assert.strictEqual(daily?.displayName, undefined);

      const sharedTemplates = templates.filter(
        (template) => template.name === "shared",
      );
      assert.strictEqual(sharedTemplates.length, 3);
      assert.ok(
        sharedTemplates.every(
          (template) =>
            typeof template.displayName === "string" &&
            template.displayName.startsWith("shared ("),
        ),
      );
      assert.strictEqual(
        new Set(sharedTemplates.map((template) => template.displayName)).size,
        3,
      );
    } finally {
      Object.defineProperty(vscode.workspace, "workspaceFolders", {
        value: originalWorkspaceFolders,
        configurable: true,
      });
      (
        vscode.workspace as typeof vscode.workspace & {
          getConfiguration: typeof vscode.workspace.getConfiguration;
        }
      ).getConfiguration = originalGetConfiguration;
      fs.rmSync(tempRoot, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 50,
      });
    }
  });
});
