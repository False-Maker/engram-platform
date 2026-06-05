import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { SkillSnapshot } from "@engram/shared-types";
import { describe, expect, it } from "vitest";

import { createSqlitePlatformStateBackend } from "../store.js";

function createSkill(overrides: Partial<SkillSnapshot> = {}): SkillSnapshot {
  return {
    id: "skill.sqlite.persisted",
    name: "Persisted SQLite Skill",
    description: "Verifies sqlite platform state persists published skills.",
    format: "markdown",
    tags: ["learning", "persisted"],
    enabled: true,
    loadedAt: "2026-05-10T00:00:00.000Z",
    updatedAt: "2026-05-10T00:00:00.000Z",
    ...overrides
  };
}

describe("SqlitePlatformSkillStore", () => {
  it("persists skills across backend recreation", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "engram-sqlite-skill-"));
    const filePath = path.join(tempDir, "state.sqlite");

    try {
      const first = await createSqlitePlatformStateBackend({
        filePath,
        resetOnBoot: false,
        busyTimeoutMs: 5000,
        journalMode: "WAL"
      });
      first.skillStore.upsert(createSkill());

      const second = await createSqlitePlatformStateBackend({
        filePath,
        resetOnBoot: false,
        busyTimeoutMs: 5000,
        journalMode: "WAL"
      });

      expect(second.skillStore.get("skill.sqlite.persisted")?.enabled).toBe(true);
      expect(second.skillStore.list({ tags: ["persisted"], enabled: true })).toHaveLength(1);

      expect(second.skillStore.remove("skill.sqlite.persisted")).toBe(true);
      const third = await createSqlitePlatformStateBackend({
        filePath,
        resetOnBoot: false,
        busyTimeoutMs: 5000,
        journalMode: "WAL"
      });
      expect(third.skillStore.get("skill.sqlite.persisted")).toBeUndefined();
    } finally {
      await rm(tempDir, {
        recursive: true,
        force: true
      });
    }
  });
});
