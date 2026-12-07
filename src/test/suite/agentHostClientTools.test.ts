import * as assert from "assert";

import {
  startAgentHostClientTools,
  type AgentHostClientToolConnection,
  type AgentHostClientToolProvider,
} from "../../agentHostClientTools";

type Action = { type: string; [key: string]: unknown };

const REF = { sessionUri: "ahp-session:/s1", chatUri: "ahp-chat:/c1" };

class FakeConnection implements AgentHostClientToolConnection {
  readonly clientId = "client-1";
  readonly dispatched: Array<{ channel: string; action: Action }> = [];
  registered: unknown[] = [];
  confirmRegistration = true;
  rejectRegistration = false;
  failWithdraw = false;
  failCompletions = 0;
  private clientSeq = 0;
  private readonly listeners = new Set<
    (channel: string, action: Action, envelope: { rejected: boolean; origin: unknown }) => void
  >();

  request<T>(method: string): Promise<T> {
    assert.strictEqual(method, "subscribe");
    return Promise.resolve({
      snapshot: { state: { activeClients: this.registered } },
    } as T);
  }

  dispatch(channel: string, action: Action): Promise<unknown> {
    this.dispatched.push({ channel, action });
    if (action.type === "session/activeClientRemoved" && this.failWithdraw) {
      return Promise.reject(new Error("closed"));
    }
    if (action.type === "chat/toolCallComplete" && this.failCompletions > 0) {
      this.failCompletions -= 1;
      return Promise.reject(new Error("lost"));
    }
    return Promise.resolve(undefined);
  }

  dispatchWithOrigin(channel: string, action: Action) {
    const origin = { clientId: this.clientId, clientSeq: ++this.clientSeq };
    this.dispatched.push({ channel, action });
    if (this.confirmRegistration) this.registered = [action.activeClient];
    if (this.rejectRegistration) {
      queueMicrotask(() => this.emit(channel, action, { rejected: true, origin }));
    }
    return { origin, response: Promise.resolve(undefined) };
  }

  onAction(
    listener: (channel: string, action: Action, envelope: { rejected: boolean; origin: unknown }) => void,
  ): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(
    channel: string,
    action: Action,
    envelope: { rejected: boolean; origin: unknown } = { rejected: false, origin: undefined },
  ): void {
    for (const listener of [...this.listeners]) listener(channel, action, envelope);
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  completions(): Action[] {
    return this.dispatched
      .filter((entry) => entry.action.type === "chat/toolCallComplete")
      .map((entry) => entry.action);
  }
}

function call(
  overrides: {
    id?: string;
    chat?: string;
    turnId?: string;
    clientId?: string;
    toolCallId?: string;
    toolName?: string;
    toolInput?: unknown;
  } = {},
): Action {
  return {
    type: "session/inputNeededSet",
    request: {
      id: overrides.id ?? `toolClientExecution:${overrides.toolCallId ?? "call-1"}`,
      kind: "toolClientExecution",
      chat: overrides.chat ?? REF.chatUri,
      turnId: overrides.turnId ?? "turn-1",
      clientId: overrides.clientId ?? "client-1",
      toolCall: {
        toolCallId: overrides.toolCallId ?? "call-1",
        toolName: overrides.toolName ?? "probe",
        toolInput: Object.hasOwn(overrides, "toolInput") ? overrides.toolInput : '{"a":1}',
      },
    },
  };
}

function provider(
  execute: AgentHostClientToolProvider["execute"] = async () => ({ success: true, text: "ok" }),
): AgentHostClientToolProvider {
  return { definitions: [{ name: "probe", description: "d" }], execute };
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 15));
}

suite("Agent Host client tools", () => {
  test("registers the tools, runs a call of the current turn and reports its result", async () => {
    const connection = new FakeConnection();
    const seen: unknown[] = [];
    const session = await startAgentHostClientTools(
      connection,
      REF,
      provider(async (name, input) => {
        seen.push([name, input]);
        return { success: true, text: '{"ok":true}' };
      }),
    );
    const registration = connection.dispatched[0];
    assert.strictEqual(registration.channel, REF.sessionUri);
    assert.strictEqual(registration.action.type, "session/activeClientSet");
    assert.deepStrictEqual(
      (registration.action.activeClient as { clientId: string; tools: Array<{ name: string }> }).tools.map(
        (tool) => tool.name,
      ),
      ["probe"],
    );

    session.setTurnId("turn-1");
    connection.emit(REF.sessionUri, call());
    await settle();

    assert.deepStrictEqual(seen, [["probe", { a: 1 }]]);
    const [completion] = connection.completions();
    assert.strictEqual(connection.dispatched.at(-1)?.channel, REF.chatUri);
    assert.strictEqual(completion.turnId, "turn-1");
    assert.strictEqual(completion.toolCallId, "call-1");
    const result = completion.result as { success: boolean; content: Array<{ text: string }> };
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.content[0].text, '{"ok":true}');
    await session.stop();
  });

  test("a failed tool is reported as failed and a thrown one hides its details", async () => {
    const connection = new FakeConnection();
    const session = await startAgentHostClientTools(
      connection,
      REF,
      provider(async (_name, input) => {
        if ((input as { a: number }).a === 2) throw new Error("C:\\secret\\path failed");
        return { success: false, text: "nope" };
      }),
    );
    session.setTurnId("turn-1");
    connection.emit(REF.sessionUri, call({ toolCallId: "call-1" }));
    connection.emit(REF.sessionUri, call({ toolCallId: "call-2", toolInput: '{"a":2}' }));
    await settle();
    const [first, second] = connection.completions().map((action) => action.result as {
      success: boolean;
      content: Array<{ text: string }>;
    });
    assert.strictEqual(first.success, false);
    assert.strictEqual(first.content[0].text, "nope");
    assert.strictEqual(second.success, false);
    assert.ok(!JSON.stringify(second).includes("secret"));
    await session.stop();
  });

  test("calls from another client, another chat or another turn are not run for this one", async () => {
    const connection = new FakeConnection();
    const seen: unknown[] = [];
    const session = await startAgentHostClientTools(
      connection,
      REF,
      provider(async (name) => {
        seen.push(name);
        return { success: true, text: "ok" };
      }),
    );
    session.setTurnId("turn-1");
    connection.emit(REF.sessionUri, call({ clientId: "someone-else", toolCallId: "a" }));
    connection.emit(REF.sessionUri, call({ chat: "ahp-chat:/other", toolCallId: "b" }));
    connection.emit(REF.sessionUri, call({ turnId: "turn-2", toolCallId: "c" }));
    await settle();

    assert.deepStrictEqual(seen, []);
    // Another client's call is its own to answer; the other two are refused.
    assert.deepStrictEqual(
      connection.completions().map((action) => [action.toolCallId, (action.result as { success: boolean }).success]),
      [["b", false], ["c", false]],
    );
    assert.strictEqual(connection.completions()[0].turnId, "turn-1");
    await session.stop();
  });

  test("a call that arrives before the turn is known waits for it", async () => {
    const connection = new FakeConnection();
    const seen: unknown[] = [];
    const session = await startAgentHostClientTools(
      connection,
      REF,
      provider(async (name) => {
        seen.push(name);
        return { success: true, text: "ok" };
      }),
    );
    connection.emit(REF.sessionUri, call({ toolCallId: "early" }));
    connection.emit(REF.sessionUri, call({ turnId: "turn-9", toolCallId: "foreign" }));
    await settle();
    assert.deepStrictEqual(seen, []);
    assert.strictEqual(connection.completions().length, 0);

    session.setTurnId("turn-1");
    await settle();
    assert.deepStrictEqual(seen, ["probe"]);
    assert.deepStrictEqual(
      connection.completions().map((action) => [action.toolCallId, (action.result as { success: boolean }).success]),
      [["foreign", false], ["early", true]],
    );
    await session.stop();
  });

  test("runs calls one at a time and never twice for a repeated notice", async () => {
    const connection = new FakeConnection();
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const session = await startAgentHostClientTools(
      connection,
      REF,
      provider(async (_name, input) => {
        const id = (input as { id: string }).id;
        order.push(`start ${id}`);
        if (id === "1") await gate;
        order.push(`end ${id}`);
        return { success: true, text: "ok" };
      }),
    );
    session.setTurnId("turn-1");
    connection.emit(REF.sessionUri, call({ toolCallId: "one", toolInput: '{"id":"1"}' }));
    connection.emit(REF.sessionUri, call({ toolCallId: "one", toolInput: '{"id":"1"}' }));
    connection.emit(REF.sessionUri, call({ toolCallId: "two", toolInput: '{"id":"2"}' }));
    await settle();
    assert.deepStrictEqual(order, ["start 1"]);
    release();
    await settle();
    assert.deepStrictEqual(order, ["start 1", "end 1", "start 2", "end 2"]);
    assert.strictEqual(connection.completions().length, 2);
    await session.stop();
  });

  test("refuses an unknown tool, unreadable input and a rejected notice", async () => {
    const connection = new FakeConnection();
    const seen: unknown[] = [];
    const session = await startAgentHostClientTools(
      connection,
      REF,
      provider(async () => {
        seen.push(1);
        return { success: true, text: "ok" };
      }),
    );
    session.setTurnId("turn-1");
    connection.emit(REF.sessionUri, call({ toolCallId: "a", toolName: "other" }));
    connection.emit(REF.sessionUri, call({ toolCallId: "b", toolInput: "{not json" }));
    connection.emit(REF.sessionUri, call({ toolCallId: "c", toolInput: { uri: "x" } }));
    connection.emit(REF.sessionUri, call({ toolCallId: "d" }), { rejected: true, origin: undefined });
    await settle();
    assert.deepStrictEqual(seen, []);
    assert.deepStrictEqual(
      connection.completions().map((action) => action.toolCallId),
      ["a", "b", "c"],
    );
    await session.stop();
  });

  test("stopping aborts a running tool, withdraws the registration and ignores later calls", async () => {
    const connection = new FakeConnection();
    let aborted = false;
    const session = await startAgentHostClientTools(
      connection,
      REF,
      provider(
        (_name, _input, signal) =>
          new Promise((resolve) => {
            signal.addEventListener("abort", () => {
              aborted = true;
              resolve({ success: true, text: "late" });
            });
          }),
      ),
    );
    session.setTurnId("turn-1");
    connection.emit(REF.sessionUri, call());
    await settle();
    await session.stop();

    assert.strictEqual(aborted, true);
    assert.strictEqual(connection.completions().length, 0);
    assert.deepStrictEqual(connection.dispatched.at(-1), {
      channel: REF.sessionUri,
      action: { type: "session/activeClientRemoved", clientId: "client-1" },
    });
    assert.strictEqual(connection.listenerCount, 0);
    connection.emit(REF.sessionUri, call({ toolCallId: "after" }));
    await settle();
    assert.strictEqual(connection.completions().length, 0);
  });

  test("a withdrawal that fails does not fail the stop", async () => {
    const connection = new FakeConnection();
    connection.failWithdraw = true;
    const session = await startAgentHostClientTools(connection, REF, provider());
    await session.stop();
  });

  test("fails when the host does not list the tools or rejects the registration", async () => {
    const unconfirmed = new FakeConnection();
    unconfirmed.confirmRegistration = false;
    await assert.rejects(startAgentHostClientTools(unconfirmed, REF, provider()), /did not confirm/);
    assert.strictEqual(unconfirmed.listenerCount, 0);
    assert.strictEqual(unconfirmed.dispatched.at(-1)?.action.type, "session/activeClientRemoved");

    const rejected = new FakeConnection();
    rejected.rejectRegistration = true;
    await assert.rejects(startAgentHostClientTools(rejected, REF, provider()), /did not confirm/);
    assert.strictEqual(rejected.listenerCount, 0);
  });

  test("a call the host removed while it waited in line is not run", async () => {
    const connection = new FakeConnection();
    const seen: unknown[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const session = await startAgentHostClientTools(
      connection,
      REF,
      provider(async (_name, input) => {
        const id = (input as { id: string }).id;
        seen.push(id);
        if (id === "1") await gate;
        return { success: true, text: "ok" };
      }),
    );
    session.setTurnId("turn-1");
    connection.emit(REF.sessionUri, call({ toolCallId: "one", toolInput: '{"id":"1"}' }));
    connection.emit(REF.sessionUri, call({ toolCallId: "two", toolInput: '{"id":"2"}' }));
    await settle();
    connection.emit(REF.sessionUri, {
      type: "session/inputNeededRemoved",
      id: "toolClientExecution:two",
    });
    release();
    await settle();
    assert.deepStrictEqual(seen, ["1"]);
    assert.deepStrictEqual(connection.completions().map((action) => action.toolCallId), ["one"]);
    await session.stop();
  });

  test("a result that cannot be delivered is tried again, then ends the run", async () => {
    const retried = new FakeConnection();
    retried.failCompletions = 1;
    let failures = 0;
    const first = await startAgentHostClientTools(retried, REF, provider());
    first.onFailure(() => failures++);
    first.setTurnId("turn-1");
    retried.emit(REF.sessionUri, call());
    await settle();
    assert.strictEqual(retried.completions().length, 2);
    assert.strictEqual(failures, 0);
    await first.stop();

    const lost = new FakeConnection();
    lost.failCompletions = 2;
    const second = await startAgentHostClientTools(lost, REF, provider());
    second.onFailure(() => failures++);
    second.setTurnId("turn-1");
    lost.emit(REF.sessionUri, call({ toolCallId: "a" }));
    lost.emit(REF.sessionUri, call({ toolCallId: "b" }));
    await settle();
    assert.strictEqual(failures, 1);
    await second.stop();

    // A refusal aimed at somebody else's turn is not this run's failure.
    const foreign = new FakeConnection();
    foreign.failCompletions = 4;
    const third = await startAgentHostClientTools(foreign, REF, provider());
    third.onFailure(() => failures++);
    third.setTurnId("turn-1");
    foreign.emit(REF.sessionUri, call({ chat: "ahp-chat:/other" }));
    await settle();
    assert.strictEqual(failures, 1);
    await third.stop();
  });

  test("a very long result is truncated", async () => {
    const connection = new FakeConnection();
    const session = await startAgentHostClientTools(
      connection,
      REF,
      provider(async () => ({ success: true, text: "x".repeat(150_000) })),
    );
    session.setTurnId("turn-1");
    connection.emit(REF.sessionUri, call());
    await settle();
    const text = (connection.completions()[0].result as { content: Array<{ text: string }> }).content[0].text;
    assert.ok(text.length < 100_100);
    assert.ok(text.endsWith("[truncated]"));
    await session.stop();
  });
});
