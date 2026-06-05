import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { SkillSnapshot } from "@engram/shared-types";
import { describe, expect, it } from "vitest";

import { createLocalPlatformStateBackend } from "../store.js";

function createSkill(overrides: Partial<SkillSnapshot> = {}): SkillSnapshot {
  return {
    id: "skill.local.persisted",
    name: "Persisted Local Skill",
    description: "Verifies local platform state persists published skills.",
    format: "markdown",
    tags: ["learning", "persisted"],
    enabled: true,
    loadedAt: "2026-05-10T00:00:00.000Z",
    updatedAt: "2026-05-10T00:00:00.000Z",
    ...overrides
  };
}

describe("LocalPlatformSkillStore", () => {
  it("persists skills across backend recreation", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "engram-local-skill-"));
    const filePath = path.join(tempDir, "state.json");

    try {
      const first = await createLocalPlatformStateBackend({
        filePath,
        resetOnBoot: false
      });
      first.skillStore.upsert(createSkill());

      const second = await createLocalPlatformStateBackend({
        filePath,
        resetOnBoot: false
      });

      expect(second.skillStore.get("skill.local.persisted")?.enabled).toBe(true);
      expect(second.skillStore.list({ tags: ["learning"], enabled: true })).toHaveLength(1);

      expect(second.skillStore.remove("skill.local.persisted")).toBe(true);
      const third = await createLocalPlatformStateBackend({
        filePath,
        resetOnBoot: false
      });
      expect(third.skillStore.get("skill.local.persisted")).toBeUndefined();
    } finally {
      await rm(tempDir, {
        recursive: true,
        force: true
      });
    }
  });
});
