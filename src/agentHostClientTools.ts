/**
 * Offers tools that live in the extension to an Agent Host session. A client
 * registers them with `session/activeClientSet`; the host then lists every call
 * it wants this client to run as a `toolClientExecution` entry in the session's
 * `inputNeeded`, and the client answers with `chat/toolCallComplete`.
 */

export interface AgentHostClientToolDefinition {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: {
    type: "object";
    properties?: Record<string, object>;
    required?: string[];
  };
}

export interface AgentHostClientToolResult {
  success: boolean;
  text: string;
}

export interface AgentHostClientToolProvider {
  readonly definitions: readonly AgentHostClientToolDefinition[];
  execute(
    name: string,
    input: unknown,
    signal: AbortSignal,
  ): Promise<AgentHostClientToolResult>;
}

export interface AgentHostClientToolSession {
  /** Tells the session which turn belongs to this run; calls from any other turn are refused. */
  setTurnId(turnId: string): void;
  /**
   * Called once when the result of a call of this run could not be delivered. The
   * host then waits for it forever, so the run has to end.
   */
  onFailure(listener: () => void): void;
  /** Stops running tools, withdraws the registration and stops listening. */
  stop(): Promise<void>;
}

interface ToolAction {
  type: string;
  [key: string]: unknown;
}

/** The part of the Agent Host connection these tools need. */
export interface AgentHostClientToolConnection {
  readonly clientId: string;
  request<T>(
    method: string,
    params: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<T>;
  dispatch(channel: string, action: ToolAction, timeoutMs?: number): Promise<unknown>;
  dispatchWithOrigin(
    channel: string,
    action: ToolAction,
    timeoutMs?: number,
  ): {
    origin: { clientId: string; clientSeq: number };
    response: Promise<unknown>;
  };
  onAction(
    listener: (
      channel: string,
      action: ToolAction,
      envelope: { rejected: boolean; origin: unknown },
    ) => void,
  ): () => void;
}

export class AgentHostClientToolRegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentHostClientToolRegistrationError";
  }
}

const COMPLETE_TIMEOUT_MS = 10_000;
const WITHDRAW_TIMEOUT_MS = 3_000;
/** A held call whose turn never becomes known is refused after this long. */
const UNKNOWN_TURN_WAIT_MS = 30_000;
const MAX_RESULT_CHARS = 100_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function sessionState(result: unknown): Record<string, unknown> {
  if (!isRecord(result)) return {};
  const snapshot = result.snapshot;
  if (isRecord(snapshot) && isRecord(snapshot.state)) return snapshot.state;
  return isRecord(result.state) ? result.state : result;
}

interface ExecutionRequest {
  /** Id of the host's input request, which the host removes when the call is gone. */
  inputId: string;
  chat: string;
  turnId: string;
  toolCallId: string;
  toolName: string;
  toolInput: unknown;
}

function readExecutionRequest(
  value: unknown,
  clientId: string,
): ExecutionRequest | undefined {
  if (
    !isRecord(value) ||
    value.kind !== "toolClientExecution" ||
    value.clientId !== clientId ||
    typeof value.id !== "string" ||
    typeof value.chat !== "string" ||
    typeof value.turnId !== "string" ||
    !isRecord(value.toolCall) ||
    typeof value.toolCall.toolCallId !== "string" ||
    typeof value.toolCall.toolName !== "string"
  ) {
    return undefined;
  }
  return {
    inputId: value.id,
    chat: value.chat,
    turnId: value.turnId,
    toolCallId: value.toolCall.toolCallId,
    toolName: value.toolCall.toolName,
    toolInput: value.toolCall.toolInput,
  };
}

/**
 * Registers the provider's tools for one session and serves the calls the
 * session makes during one turn. Throws when the host does not confirm the
 * registration, so no message has been sent yet.
 */
export async function startAgentHostClientTools(
  connection: AgentHostClientToolConnection,
  ref: { sessionUri: string; chatUri: string },
  provider: AgentHostClientToolProvider,
): Promise<AgentHostClientToolSession> {
  const abort = new AbortController();
  const handled = new Set<string>();
  const removed = new Set<string>();
  const failureListeners: Array<() => void> = [];
  const held: Array<{ request: ExecutionRequest; timer: NodeJS.Timeout }> = [];
  let currentTurnId: string | undefined;
  let stopped = false;
  let failed = false;
  let chain: Promise<void> = Promise.resolve();
  let registrationOrigin: { clientId: string; clientSeq: number } | undefined;
  let registrationRejected = false;

  const reportFailure = () => {
    if (failed || stopped) return;
    failed = true;
    for (const listener of failureListeners) listener();
  };

  const complete = async (
    request: ExecutionRequest,
    result: AgentHostClientToolResult,
    ownRun: boolean,
  ): Promise<void> => {
    const action = {
      type: "chat/toolCallComplete",
      turnId: request.turnId,
      toolCallId: request.toolCallId,
      result: {
        success: result.success,
        pastTenseMessage: request.toolName,
        content: [
          {
            type: "text",
            text:
              result.text.length > MAX_RESULT_CHARS
                ? `${result.text.slice(0, MAX_RESULT_CHARS)}\n[truncated]`
                : result.text,
          },
        ],
        ...(result.success
          ? {}
          : { error: { message: result.text.slice(0, 500) } }),
      },
    };
    // The host waits for this result, so a lost one is tried once more before the run is given up.
    for (let attempt = 0; attempt < 2; attempt++) {
      if (stopped) return;
      try {
        await connection.dispatch(request.chat, action, COMPLETE_TIMEOUT_MS);
        return;
      } catch {
        // retry below
      }
    }
    if (ownRun) reportFailure();
  };

  const refuse = (request: ExecutionRequest, reason: string, ownRun = false) =>
    complete(request, { success: false, text: reason }, ownRun);

  const run = async (request: ExecutionRequest): Promise<void> => {
    if (stopped || removed.has(request.inputId)) return;
    if (!provider.definitions.some((tool) => tool.name === request.toolName)) {
      await refuse(request, "This tool is not offered by this client.", true);
      return;
    }
    let input: unknown;
    if (typeof request.toolInput === "string") {
      try {
        input = request.toolInput.trim() ? JSON.parse(request.toolInput) : {};
      } catch {
        await refuse(request, "The tool input is not valid JSON.", true);
        return;
      }
    } else {
      await refuse(request, "The tool input could not be read.", true);
      return;
    }
    let result: AgentHostClientToolResult;
    try {
      result = await provider.execute(request.toolName, input, abort.signal);
    } catch {
      result = { success: false, text: "The tool failed unexpectedly." };
    }
    if (!stopped) await complete(request, result, true);
  };

  const accept = (request: ExecutionRequest) => {
    chain = chain.then(() => run(request));
  };

  const route = (request: ExecutionRequest) => {
    if (request.chat !== ref.chatUri) {
      void refuse(request, "These tools are only available to the scheduled run.");
    } else if (currentTurnId === undefined) {
      // The turn echo can arrive after the first call, so hold it for a moment.
      const entry = {
        request,
        timer: setTimeout(() => {
          const index = held.indexOf(entry);
          if (index >= 0) held.splice(index, 1);
          void refuse(request, "The turn of this call is unknown.");
        }, UNKNOWN_TURN_WAIT_MS),
      };
      held.push(entry);
    } else if (request.turnId !== currentTurnId) {
      void refuse(request, "These tools are only available to the scheduled run.");
    } else {
      accept(request);
    }
  };

  const stopListening = connection.onAction((channel, action, envelope) => {
    if (channel !== ref.sessionUri) return;
    if (
      envelope.rejected &&
      action.type === "session/activeClientSet" &&
      isRecord(envelope.origin) &&
      registrationOrigin &&
      envelope.origin.clientId === registrationOrigin.clientId &&
      envelope.origin.clientSeq === registrationOrigin.clientSeq
    ) {
      registrationRejected = true;
      return;
    }
    if (envelope.rejected || stopped) return;
    if (action.type === "session/inputNeededRemoved" && typeof action.id === "string") {
      // A call the host dropped while it waited in line must not run any more.
      removed.add(action.id);
      return;
    }
    if (action.type !== "session/inputNeededSet") return;
    const request = readExecutionRequest(action.request, connection.clientId);
    if (!request) return;
    const key = `${request.chat}\0${request.turnId}\0${request.toolCallId}`;
    if (handled.has(key)) return;
    handled.add(key);
    route(request);
  });

  const withdraw = async () => {
    stopped = true;
    abort.abort();
    stopListening();
    for (const entry of held.splice(0)) clearTimeout(entry.timer);
    await connection
      .dispatch(
        ref.sessionUri,
        { type: "session/activeClientRemoved", clientId: connection.clientId },
        WITHDRAW_TIMEOUT_MS,
      )
      .catch(() => undefined);
  };

  try {
    const dispatched = connection.dispatchWithOrigin(ref.sessionUri, {
      type: "session/activeClientSet",
      activeClient: {
        clientId: connection.clientId,
        displayName: "Copilot Scheduler",
        tools: provider.definitions.map((tool) => ({ ...tool })),
      },
    });
    registrationOrigin = dispatched.origin;
    await dispatched.response;
    const state = sessionState(
      await connection.request("subscribe", { channel: ref.sessionUri }),
    );
    const clients = Array.isArray(state.activeClients) ? state.activeClients : [];
    const mine = clients.find(
      (client) => isRecord(client) && client.clientId === connection.clientId,
    );
    const offered = isRecord(mine) && Array.isArray(mine.tools)
      ? new Set(
          mine.tools.flatMap((tool) =>
            isRecord(tool) && typeof tool.name === "string" ? [tool.name] : [],
          ),
        )
      : new Set<string>();
    if (
      registrationRejected ||
      !provider.definitions.every((tool) => offered.has(tool.name))
    ) {
      throw new AgentHostClientToolRegistrationError(
        "The Agent Host did not confirm the client tools.",
      );
    }
  } catch (error) {
    await withdraw();
    throw error instanceof AgentHostClientToolRegistrationError
      ? error
      : new AgentHostClientToolRegistrationError(
          "The Agent Host did not accept the client tools.",
        );
  }

  return {
    setTurnId(turnId) {
      currentTurnId = turnId;
      for (const entry of held.splice(0)) {
        clearTimeout(entry.timer);
        if (stopped) continue;
        if (entry.request.turnId === turnId) accept(entry.request);
        else void refuse(entry.request, "These tools are only available to the scheduled run.");
      }
    },
    onFailure(listener) {
      failureListeners.push(listener);
    },
    stop: withdraw,
  };
}
