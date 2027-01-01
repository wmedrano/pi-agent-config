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

import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

// Store the scratch directory per session
const scratchDirs = new Map<string, string>();

interface ScratchMetadata {
	scratchDir: string;
	sessionId: string;
	createdAt: string;
}

/**
 * Restore scratch directory from session metadata if it exists.
 * Returns the scratch directory or undefined if not found.
 */
function restoreFromSession(ctx: any): string | undefined {
	const sessionId = ctx.sessionManager.getSessionId();
	if (!sessionId) return undefined;

	// Check if we already have it in memory
	const cached = scratchDirs.get(sessionId);
	if (cached) return cached;

	// Look through session entries for our metadata
	const branch = ctx.sessionManager.getBranch();
	for (const entry of branch) {
		if (entry.type === "custom" && entry.customType === "wmedrano-scratch") {
			const data = entry.data as ScratchMetadata;
			if (data?.scratchDir) {
				scratchDirs.set(sessionId, data.scratchDir);
				return data.scratchDir;
			}
		}
	}

	return undefined;
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", async (event, ctx) => {
		const sessionId = ctx.sessionManager.getSessionId() ?? randomUUID();

		// Try to restore from session metadata first
		let scratchDir = restoreFromSession(ctx);

		if (!scratchDir) {
			// Generate a new scratch directory
			scratchDir = join("/tmp/pi/scratch", randomUUID());
			scratchDirs.set(sessionId, scratchDir);

			// Ensure the directory exists
			if (!existsSync(scratchDir)) {
				mkdirSync(scratchDir, { recursive: true });
			}

			// Store metadata in session (does NOT participate in LLM context)
			pi.appendEntry("wmedrano-scratch", {
				scratchDir,
				sessionId,
				createdAt: new Date().toISOString(),
			} satisfies ScratchMetadata);

			ctx.ui.notify(`Created scratch directory: ${scratchDir}`, "info");
		} else {
			// Ensure restored directory still exists
			if (!existsSync(scratchDir)) {
				mkdirSync(scratchDir, { recursive: true });
			}
			ctx.ui.notify(`Restored scratch directory: ${scratchDir}`, "info");
		}
	});

	pi.on("before_agent_start", async (event, ctx) => {
		const sessionId = ctx.sessionManager.getSessionId();
		let scratchDir = sessionId ? scratchDirs.get(sessionId) : undefined;

		// If not in memory, try to restore from session
		if (!scratchDir && sessionId) {
			scratchDir = restoreFromSession(ctx);
		}

		if (!scratchDir) return;

		// Add scratch directory to system prompt
		const scratchSection = `
<scratch>
- Use ${scratchDir} for writing temporary files such as plans and one-off scripts.
</scratch>`;

		return {
			systemPrompt: event.systemPrompt + scratchSection,
		};
	});

	pi.on("session_shutdown", async (event, ctx) => {
		const sessionId = ctx.sessionManager.getSessionId();
		if (sessionId) {
			// Keep the scratch dir in memory for potential resume within same process
			// Only clean up if we want to force regeneration
		}
	});
}
