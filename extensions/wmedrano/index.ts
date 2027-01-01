/**
 * wmedrano Extension
 *
 * Provides per-session scratch directories for temporary files.
 * Each session gets a unique directory under /tmp/pi/scratch/<uuid>/
 * and the path is added to the system prompt.
 *
 * The scratch directory is persisted in the session metadata and
 * restored when the session is resumed.
 */

import {
  isEditToolResult,
  isWriteToolResult,
  type BeforeAgentStartEvent,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type ExtensionContext,
  type SessionStartEvent,
  type ToolResultEvent,
} from "@earendil-works/pi-coding-agent";
import { registerBtwCommand } from "./btw";
import { Scratch } from "./scratch";

export { Scratch };

const scratchCache = new Map<string, Scratch>();

function getScratch(sessionId: string): Scratch {
  let scratch = scratchCache.get(sessionId);
  if (!scratch) {
    scratch = new Scratch(sessionId);
    scratchCache.set(sessionId, scratch);
  }
  return scratch;
}

export default function(pi: ExtensionAPI) {
  registerBtwCommand(pi, getScratch);

  pi.registerCommand("plan", {
    description: "Ask the agent to create a plan",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      const scratch = getScratch(ctx.sessionManager.getSessionId());
      const planPath = scratch.file("plan");
      const rawTask = args.trim();
      const task = rawTask
        ? rawTask
        : "Infer the task from the current conversation.";
      const prompt = `# Plan Guidelines\n\n- Write the plan to ${planPath}.\n- Do not implement until the user has approved.\n\n# Task\n\n${task}`;

      if (ctx.isIdle()) {
        pi.sendUserMessage(prompt);
      } else {
        pi.sendUserMessage(prompt, { deliverAs: "followUp" });
      }
    },
  });

  pi.on("session_start", async (event: SessionStartEvent, ctx: ExtensionContext) => {
    const scratch = getScratch(ctx.sessionManager.getSessionId());
    scratch.ensureDirectory();
    scratch.updateScratchStatus(ctx);

    ctx.ui.notify(`Using scratch directory: ${scratch.root}`, "info");
  });

  pi.on("tool_result", (event: ToolResultEvent, ctx: ExtensionContext) => {
    if (!event.isError && (isEditToolResult(event) || isWriteToolResult(event))) {
      const filePath = event.input.path;
      if (typeof filePath === "string") {
        const scratch = getScratch(ctx.sessionManager.getSessionId());
        scratch.notifyEdited(ctx, filePath);
      }
    }
  });

  pi.on("before_agent_start", (event: BeforeAgentStartEvent, ctx: ExtensionContext) => {
    const scratch = getScratch(ctx.sessionManager.getSessionId());

    // Add scratch directory as a structured prompt section
    event.systemPromptOptions.sections.scratch = `
    - Use ${scratch.root} for writing temporary files such as plans and one-off scripts.
    `;
  });
}
