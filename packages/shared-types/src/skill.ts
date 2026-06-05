import type { JsonObject, Timestamp } from "./common.js";

export type SkillFormat = "markdown" | "yaml" | "json";

export type SkillPlatformConstraint = "macos" | "linux" | "windows" | "any";

export type SkillSnapshot = {
  id: string;
  name: string;
  description: string;
  format: SkillFormat;
  version?: string;
  tags: string[];
  platform?: SkillPlatformConstraint;
  author?: string;
  sourceUri?: string;
  contentHash?: string;
  enabled: boolean;
  workspaceId?: string;
  metadata?: JsonObject;
  loadedAt: Timestamp;
  updatedAt?: Timestamp;
};
