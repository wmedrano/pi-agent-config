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
  type BeforeAgentStartEvent,
  type ExtensionAPI,
  type ExtensionContext,
  type SessionStartEvent,
} from "@earendil-works/pi-coding-agent";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export class Scratch {
  readonly root: string;

  constructor(sessionId: string) {
    this.root = join("/tmp/pi/scratch", sessionId);
  }

  ensureDirectory(): void {
    mkdirSync(this.root, { recursive: true });
  }

  file(subdirectory: string, extension = "md"): string {
    const directory = join(this.root, subdirectory);
    mkdirSync(directory, { recursive: true });
    const timestamp = new Date().toISOString().slice(0, 19).replace(/\D/g, "");
    return join(directory, `${timestamp}.${extension}`);
  }
}

export default function(pi: ExtensionAPI) {
  pi.registerCommand("plan", {
    description: "Ask the agent to create a plan",
    handler: async (args, ctx) => {
      const scratch = new Scratch(ctx.sessionManager.getSessionId());
      const planPath = scratch.file("plan");
      const task = args.trim()
        ? `for: ${args.trim()}`
        : "based on the current conversation";
      const prompt = `Make a plan ${task}.\n\n- Write the plan to ${planPath}.\n- Do not implement until the user has approved.`;

      if (ctx.isIdle()) {
        pi.sendUserMessage(prompt);
      } else {
        pi.sendUserMessage(prompt, { deliverAs: "followUp" });
      }
    },
  });

  pi.on("session_start", async (event: SessionStartEvent, ctx: ExtensionContext) => {
    const sessionId = ctx.sessionManager.getSessionId();
    const scratch = new Scratch(sessionId);
    scratch.ensureDirectory();

    ctx.ui.notify(`Using scratch directory: ${scratch.root}`, "info");
  });

  pi.on("before_agent_start", (event: BeforeAgentStartEvent, ctx: ExtensionContext) => {
    const sessionId = ctx.sessionManager.getSessionId();
    const scratch = new Scratch(sessionId);

    // Add scratch directory as a structured prompt section
    event.systemPromptOptions.sections.scratch = `
    - Use ${scratch.root} for writing temporary files such as plans and one-off scripts.
    `;
  });
}
