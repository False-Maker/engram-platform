import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { SkillSnapshot } from "@engram/shared-types";
import { loadSkillSnapshotFromContent } from "./skill-loader.js";

const SKILL_FILENAME = "SKILL.md";

/**
 * Candidate subdirectory names to scan inside a base directory.
 * Mirrors DeerFlow's skills/public/ + skills/custom/ convention.
 */
const SKILL_SUBDIRS = ["public", "custom"];

export type SkillDiscoveryOptions = {
  /**
   * When true, also scans the base directory directly for SKILL.md files
   * in addition to the standard subdirectories.
   */
  includeRoot?: boolean;
  /** Only include skills with enabled: true (default: true) */
  enabledOnly?: boolean;
};

/**
 * Discovers SkillSnapshot objects by scanning a workspace skills directory.
 *
 * Scan order:
 * 1. `${baseDir}/public/`  — shared built-in skills
 * 2. `${baseDir}/custom/`  — workspace-specific overrides
 * 3. `${baseDir}/` directly — when includeRoot is true
 *
 * Within each directory, walks recursively and collects every SKILL.md file.
 * The skill id is derived from the relative path to the SKILL.md file.
 */
export async function discoverSkillsFromDirectory(
  baseDir: string,
  options?: SkillDiscoveryOptions
): Promise<SkillSnapshot[]> {
  const enabledOnly = options?.enabledOnly ?? true;
  const results: SkillSnapshot[] = [];
  const seen = new Set<string>();

  const scanDir = async (dir: string, idPrefix: string): Promise<void> => {
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      return; // Directory doesn't exist — skip silently
    }

    const sorted = [...entries].sort();

    for (const entry of sorted) {
      const fullPath = join(dir, entry);
      let info;
      try {
        info = await stat(fullPath);
      } catch {
        continue;
      }

      if (info.isDirectory()) {
        await scanDir(fullPath, `${idPrefix}/${entry}`);
      } else if (entry === SKILL_FILENAME) {
        const id = idPrefix.replace(/^\//, "");
        if (seen.has(id)) continue;
        seen.add(id);

        let content: string;
        try {
          content = await readFile(fullPath, "utf-8");
        } catch {
          continue;
        }

        const snapshot = loadSkillSnapshotFromContent(id, content);
        if (enabledOnly && !snapshot.enabled) continue;
        results.push(snapshot);
      }
    }
  };

  for (const subdir of SKILL_SUBDIRS) {
    await scanDir(join(baseDir, subdir), subdir);
  }

  if (options?.includeRoot) {
    await scanDir(baseDir, "");
  }

  return results;
}
