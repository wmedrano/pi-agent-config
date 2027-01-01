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
import { getCapabilities, hyperlink } from "@earendil-works/pi-tui";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export class Scratch {
  readonly root: string;

  constructor(sessionId: string) {
    this.root = join("/tmp/pi/scratch", sessionId);
  }

  ensureDirectory(): void {
    mkdirSync(this.root, { recursive: true });
  }

  updateScratchStatus(ctx: ExtensionContext): void {
    const label = "📁 scratch/";
    const status = getCapabilities().hyperlinks
      ? hyperlink(label, pathToFileURL(this.root).href)
      : this.root;
    ctx.ui.setStatus("wmedrano-scratch", status);
  }

  file(subdirectory: string, extension = "md"): string {
    const directory = join(this.root, subdirectory);
    mkdirSync(directory, { recursive: true });
    const timestamp = new Date().toISOString().slice(0, 19).replace(/\D/g, "");
    return join(directory, `${timestamp}.${extension}`);
  }
}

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
  pi.registerCommand("plan", {
    description: "Ask the agent to create a plan",
    handler: async (args, ctx) => {
      const scratch = getScratch(ctx.sessionManager.getSessionId());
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
    const scratch = getScratch(ctx.sessionManager.getSessionId());
    scratch.ensureDirectory();
    scratch.updateScratchStatus(ctx);

    ctx.ui.notify(`Using scratch directory: ${scratch.root}`, "info");
  });

  pi.on("before_agent_start", (event: BeforeAgentStartEvent, ctx: ExtensionContext) => {
    const scratch = getScratch(ctx.sessionManager.getSessionId());

    // Add scratch directory as a structured prompt section
    event.systemPromptOptions.sections.scratch = `
    - Use ${scratch.root} for writing temporary files such as plans and one-off scripts.
    `;
  });
}
