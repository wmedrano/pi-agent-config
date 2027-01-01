import {
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { getCapabilities, hyperlink } from "@earendil-works/pi-tui";
import { mkdirSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";

export class Scratch {
  readonly root: string;
  lastEditedPlan: string = "";

  constructor(sessionId: string) {
    this.root = join("/tmp/pi/scratch", sessionId);
  }

  ensureDirectory(): void {
    mkdirSync(this.root, { recursive: true });
  }

  updateScratchStatus(ctx: ExtensionContext): void {
    const hyperlinks = getCapabilities().hyperlinks;
    const scratchStatus = hyperlinks
      ? hyperlink("📁 scratch/", pathToFileURL(this.root).href)
      : this.root;
    let status = scratchStatus;

    if (this.lastEditedPlan) {
      const planStatus = hyperlinks
        ? hyperlink("📄 plan", pathToFileURL(this.lastEditedPlan).href)
        : this.lastEditedPlan;
      status += ` • ${planStatus}`;
    }

    ctx.ui.setStatus("wmedrano-scratch", ctx.ui.theme.fg("dim", status));
  }

  notifyEdited(ctx: ExtensionContext, filePath: string): void {
    const relativePath = relative(this.root, filePath);
    const isWithinScratch =
      relativePath !== "" &&
      relativePath !== ".." &&
      !relativePath.startsWith(`..${sep}`) &&
      !isAbsolute(relativePath);

    if (!isWithinScratch) return;

    const planPrefix = `plan${sep}`;
    const isPlan = relativePath.startsWith(planPrefix) &&
      relativePath.endsWith(".md") &&
      !relativePath.slice(planPrefix.length).includes(sep);
    if (isPlan) {
      this.lastEditedPlan = filePath;
      this.updateScratchStatus(ctx);
    }

    ctx.ui.notify(`File edited: ${filePath}`, "info");
  }

  file(subdirectory: string, extension = "md"): string {
    const directory = join(this.root, subdirectory);
    mkdirSync(directory, { recursive: true });
    const timestamp = new Date().toISOString().slice(0, 19).replace(/\D/g, "");
    return join(directory, `${timestamp}.${extension}`);
  }
}
