/**
 * `/btw` command
 *
 * Asks an out-of-band side question against the current session's projected
 * context (reusing the prompt cache without mutating conversation history)
 * and writes the response to `scratch/btw/`.
 */

import type {
  Api,
  AssistantMessage,
  Context,
  ImageContent,
  Message,
  Model,
  SimpleStreamOptions,
  TextContent,
  UserMessage,
} from "@earendil-works/pi-ai";
import {
  BorderedLoader,
  convertToLlm,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type KeybindingsManager,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { writeFileSync } from "node:fs";
import type { Scratch } from "./scratch";

type BtwResult =
  | { status: "ok"; response: AssistantMessage }
  | { status: "aborted" }
  | { status: "error"; message: string };

type Settings = ReturnType<ExtensionAPI["getSettings"]>;

export function registerBtwCommand(
  pi: ExtensionAPI,
  getScratch: (sessionId: string) => Scratch,
): void {
  pi.registerCommand("btw", {
    description:
      "Ask a side question without polluting context and write the answer to scratch/btw/",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      const question = args.trim();
      if (!question) {
        ctx.ui.notify("Usage: /btw <prompt>", "error");
        return;
      }

      const model = ctx.model;
      if (!model) {
        ctx.ui.notify("No model selected", "error");
        return;
      }

      const result = await runBtwWithUi(pi, ctx, model, question);
      if (result.status === "aborted") {
        ctx.ui.notify("BTW cancelled", "info");
        return;
      }
      if (result.status === "error") {
        ctx.ui.notify(`BTW failed: ${result.message}`, "error");
        return;
      }

      const { response } = result;
      const answer = extractAnswerText(response);
      const markdown = `# Question\n\n${question}\n\n# Answer\n\n${answer}\n`;

      const scratch = getScratch(ctx.sessionManager.getSessionId());
      const btwPath = scratch.file("btw");
      writeFileSync(btwPath, markdown, "utf-8");
      scratch.setLastBtw(ctx, btwPath);

      pi.appendUsage({
        kind: "btw",
        provider: response.provider,
        model: response.responseModel ?? response.model,
        usage: response.usage,
      });

      const cacheRead = response.usage.cacheRead;
      ctx.ui.notify(
        formatBtwNotification(btwPath, cacheRead),
        cacheRead > 0 ? "info" : "warning",
      );
    },
  });
}

async function runBtwWithUi(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  model: Model<Api>,
  question: string,
): Promise<BtwResult> {
  if (ctx.mode !== "tui") {
    return runBtwRequest(pi, ctx, model, question, ctx.signal);
  }

  return ctx.ui.custom<BtwResult>(
    (
      tui: TUI,
      theme: Theme,
      _kb: KeybindingsManager,
      done: (result: BtwResult) => void,
    ) => {
      const loader = new BorderedLoader(tui, theme, `Asking ${model.id} (/btw)...`);
      let finished = false;
      const finish = (value: BtwResult) => {
        if (finished) return;
        finished = true;
        done(value);
      };

      loader.onAbort = () => finish({ status: "aborted" });
      void runBtwRequest(pi, ctx, model, question, loader.signal).then(finish);
      return loader;
    },
  );
}

async function runBtwRequest(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  model: Model<Api>,
  question: string,
  signal?: AbortSignal,
): Promise<BtwResult> {
  const settings = pi.getSettings();
  const context = buildBtwContext(ctx, question, settings);
  const options = buildBtwStreamOptions(pi, ctx, settings, signal);

  try {
    const response = await ctx.modelRegistry.streamSimple(model, context, options).result();
    if (response.stopReason === "aborted") {
      return { status: "aborted" };
    }
    if (response.stopReason === "error") {
      return { status: "error", message: response.errorMessage ?? "BTW request failed" };
    }
    return { status: "ok", response };
  } catch (error) {
    if (signal?.aborted) {
      return { status: "aborted" };
    }
    return {
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

function buildBtwContext(
  ctx: ExtensionCommandContext,
  question: string,
  settings: Settings,
): Context {
  const projection = ctx.sessionManager.buildSessionProjection();
  let history = convertToLlm(projection.messages);
  if (settings.images?.blockImages) {
    history = applyBlockImages(history);
  }
  const hasSystemMessage = history.some((m) => m.role === "system");

  const instructions = [
    "This is an out-of-band `/btw` side question. It will NOT be added to the conversation history.",
    "Answer directly in Markdown using the existing conversation context. Do not call any tools or continue the main task.",
  ].join("\n");
  const userMessage: UserMessage = {
    role: "user",
    content: [{ type: "text", text: `${instructions}\n\n${question}` }],
    timestamp: Date.now(),
  };

  // When the projected transcript already includes a system message (the normal
  // case after at least one turn), omit `systemPrompt` and `tools` so
  // `normalizeContext()` preserves the exact leading system message, prompt
  // sections, and tool declarations from the main session for a cache hit.
  const context: Context = {
    messages: [...history, userMessage],
  };
  if (!hasSystemMessage) {
    context.systemPrompt = ctx.getSystemPrompt();
  }
  return context;
}

function buildBtwStreamOptions(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  settings: Settings,
  signal?: AbortSignal,
): SimpleStreamOptions {
  const thinkingLevel = ctx.thinkingLevel ?? pi.getThinkingLevel();
  const providerRetry = settings.retry?.provider;

  // Match the main session's reasoning, budgets, and sessionId so providers
  // hit the existing prompt cache prefix. Leave `cacheRetention` and
  // `maxTokens` unset so provider defaults match the main session.
  const options: SimpleStreamOptions = {
    reasoning: thinkingLevel === "off" ? undefined : thinkingLevel,
    thinkingBudgets: settings.thinkingBudgets,
    sessionId: ctx.sessionManager.getSessionId(),
    // Never overwrite server-side continuation / WebSocket thread state.
    disableContinuation: true,
    transport: "sse",
  };

  if (providerRetry?.timeoutMs !== undefined) options.timeoutMs = providerRetry.timeoutMs;
  if (providerRetry?.maxRetries !== undefined) options.maxRetries = providerRetry.maxRetries;
  if (providerRetry?.maxRetryDelayMs !== undefined) {
    options.maxRetryDelayMs = providerRetry.maxRetryDelayMs;
  }
  if (signal) options.signal = signal;

  return options;
}

/**
 * Mirrors pi's `images.blockImages` transform for the out-of-band `/btw`
 * request: replaces image blocks in user and tool-result messages with a text
 * placeholder and collapses adjacent placeholders so the message history
 * matches the main session's prompt cache prefix.
 */
function applyBlockImages(messages: Message[]): Message[] {
  type MediaContentBlock = TextContent | ImageContent;
  const placeholder = "Image reading is disabled.";

  function isBlockedImagePlaceholder(block: MediaContentBlock | undefined): boolean {
    return block?.type === "text" && block.text === placeholder;
  }

  function replaceBlockedImages(content: MediaContentBlock[]): MediaContentBlock[] {
    const result: MediaContentBlock[] = [];
    for (const block of content) {
      const next: MediaContentBlock =
        block.type === "image" ? { type: "text", text: placeholder } : block;
      if (isBlockedImagePlaceholder(next) && isBlockedImagePlaceholder(result.at(-1))) {
        continue;
      }
      result.push(next);
    }
    return result;
  }

  return messages.map((msg) => {
    if (msg.role !== "user" && msg.role !== "toolResult") return msg;
    if (!Array.isArray(msg.content) || !msg.content.some((c) => c.type === "image")) return msg;
    return { ...msg, content: replaceBlockedImages(msg.content) };
  });
}

function extractAnswerText(response: AssistantMessage): string {
  const text = response.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n")
    .trim();

  if (text) return text;

  const toolCalls = response.content.filter((block) => block.type === "toolCall");
  if (toolCalls.length > 0) {
    const names = toolCalls.map((tc) => tc.name).join(", ");
    return `_Model attempted to call tools (${names}) without producing a text answer._`;
  }

  return "_No text response returned._";
}

function formatBtwNotification(btwPath: string, cacheRead: number): string {
  function formatTokenCount(count: number): string {
    if (count < 1000) return String(count);
    if (count < 10_000) return `${(count / 1000).toFixed(1)}k`;
    return `${Math.round(count / 1000)}k`;
  }

  const cacheStatus =
    cacheRead > 0
      ? `cache hit: ${formatTokenCount(cacheRead)} tokens`
      : "no cache hit";
  return `BTW • ${btwPath} • ${cacheStatus}`;
}
