import type { MemoryRecord } from "@engram/shared-types";
import { describe, expect, it } from "vitest";
import { buildMemoryBundle } from "../memory-bundle.js";

const NOW = "2026-04-16T00:00:00.000Z";

function createRecord(
  overrides: Partial<MemoryRecord> & Pick<MemoryRecord, "id" | "type" | "content">
): MemoryRecord {
  const { id, type, content, ...rest } = overrides;

  return {
    id,
    scope: "workspace",
    scopeId: "workspace_main",
    type,
    content,
    tags: [],
    visibility: "model",
    owner: "platform",
    confidence: 0.9,
    freshness: 0.9,
    pinned: false,
    sourceRef: {
      sourceType: "manual",
      sourceId: `source:${id}`
    },
    createdAt: NOW,
    updatedAt: NOW,
    ...rest
  };
}

describe("buildMemoryBundle", () => {
  it("returns an empty bundle structure when no records are provided", () => {
    expect(buildMemoryBundle([], NOW)).toEqual({
      pinnedFacts: [],
      relevantDecisions: [],
      workspaceFacts: [],
      userPreferences: [],
      openQuestions: [],
      sourceRefs: [],
      generatedAt: NOW
    });
  });

  it("maps workspace fact records to workspaceFacts", () => {
    const bundle = buildMemoryBundle([
      createRecord({
        id: "fact_1",
        type: "fact",
        content: "Workspace fact"
      })
    ], NOW);

    expect(bundle.workspaceFacts).toEqual(["Workspace fact"]);
  });

  it("maps decision records to relevantDecisions", () => {
    const bundle = buildMemoryBundle([
      createRecord({
        id: "decision_1",
        type: "decision",
        content: "Decision content"
      })
    ], NOW);

    expect(bundle.relevantDecisions).toEqual(["Decision content"]);
  });

  it("maps preference records to userPreferences", () => {
    const bundle = buildMemoryBundle([
      createRecord({
        id: "preference_1",
        type: "preference",
        content: "Preference content"
      })
    ], NOW);

    expect(bundle.userPreferences).toEqual(["Preference content"]);
  });

  it("maps pinned records to pinnedFacts", () => {
    const bundle = buildMemoryBundle([
      createRecord({
        id: "pinned_1",
        type: "fact",
        content: "Pinned fact",
        pinned: true
      })
    ], NOW);

    expect(bundle.pinnedFacts).toEqual(["Pinned fact"]);
  });
});
