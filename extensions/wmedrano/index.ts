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
import { mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

export default function(pi: ExtensionAPI) {
  pi.on("session_start", async (event: SessionStartEvent, ctx: ExtensionContext) => {
    const sessionId = ctx.sessionManager.getSessionId();
    const scratchDir = join("/tmp/pi/scratch", sessionId);
    if (!existsSync(scratchDir)) {
      mkdirSync(scratchDir, { recursive: true });
    }

    ctx.ui.notify(`Created scratch directory: ${scratchDir}`, "info");
  });

  pi.on("before_agent_start", async (event: BeforeAgentStartEvent, ctx: ExtensionContext) => {
    const sessionId = ctx.sessionManager.getSessionId();
    const scratchDir = join("/tmp/pi/scratch", sessionId);

    // Add scratch directory to system prompt
    const scratchSection = `
    <scratch>
    - Use ${scratchDir} for writing temporary files such as plans and one-off scripts.
    </scratch>`;

    return {
      systemPrompt: event.systemPrompt + scratchSection,
    };
  });
}
