import type { SkillSnapshot } from "@engram/shared-types";
import { readFileSync } from "node:fs";

export type SkillFrontmatter = {
  name?: string;
  description?: string;
  version?: string;
  tags?: string[];
  platform?: string;
  author?: string;
  enabled?: boolean;
};

export type ParsedSkill = {
  frontmatter: SkillFrontmatter;
  body: string;
  rawContent: string;
};

export function parseFrontmatter(content: string): ParsedSkill {
  if (!content.startsWith("---")) {
    return { frontmatter: {}, body: content, rawContent: content };
  }

  const endIndex = content.indexOf("\n---", 3);
  if (endIndex === -1) {
    return { frontmatter: {}, body: content, rawContent: content };
  }

  const yamlBlock = content.slice(3, endIndex).trim();
  const body = content.slice(endIndex + 4).trim();

  const frontmatter: SkillFrontmatter = {};
  for (const line of yamlBlock.split("\n")) {
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    const value = line.slice(colonIdx + 1).trim();
    if (key === "name") frontmatter.name = value;
    else if (key === "description") frontmatter.description = value;
    else if (key === "version") frontmatter.version = value;
    else if (key === "platform") frontmatter.platform = value;
    else if (key === "author") frontmatter.author = value;
    else if (key === "enabled") frontmatter.enabled = value !== "false";
    else if (key === "tags") {
      frontmatter.tags = value.split(",").map(t => t.trim()).filter(Boolean);
    }
  }

  return { frontmatter, body, rawContent: content };
}

export function toSkillSnapshot(
  id: string,
  parsed: ParsedSkill,
  overrides?: Partial<SkillSnapshot>
): SkillSnapshot {
  const now = new Date().toISOString();
  const snapshot: SkillSnapshot = {
    id,
    name: parsed.frontmatter.name ?? id,
    description: parsed.frontmatter.description ?? "",
    format: "markdown",
    tags: parsed.frontmatter.tags ?? [],
    enabled: parsed.frontmatter.enabled ?? true,
    loadedAt: now
  };
  if (parsed.frontmatter.version) {
    snapshot.version = parsed.frontmatter.version;
  }
  if (parsed.frontmatter.platform) {
    snapshot.platform = normalizePlatform(parsed.frontmatter.platform);
  }
  if (parsed.frontmatter.author) {
    snapshot.author = parsed.frontmatter.author;
  }
  return {
    ...snapshot,
    ...overrides
  };
}

function normalizePlatform(value: string | undefined): "macos" | "linux" | "windows" | "any" {
  if (value === "macos" || value === "linux" || value === "windows" || value === "any") {
    return value;
  }
  return "any";
}

export function loadSkillSnapshotFromContent(
  id: string,
  content: string,
  overrides?: Partial<SkillSnapshot>
): SkillSnapshot {
  return toSkillSnapshot(id, parseFrontmatter(content), overrides);
}

export function loadSkillSnapshotFromFile(
  id: string,
  filePath: string,
  overrides?: Partial<SkillSnapshot>
): SkillSnapshot {
  const content = readFileSync(filePath, "utf-8");
  return loadSkillSnapshotFromContent(id, content, overrides);
}

export function isSkillPlatformCompatible(
  platform: SkillSnapshot["platform"] | undefined,
  currentPlatform: string
): boolean {
  const required = normalizePlatform(platform);
  if (required === "any") {
    return true;
  }
  const normalizedCurrent =
    currentPlatform === "darwin"
      ? "macos"
      : currentPlatform === "win32"
        ? "windows"
        : currentPlatform;
  return required === normalizedCurrent;
}

export function filterSkillSnapshots(
  skills: readonly SkillSnapshot[],
  options?: {
    enabledOnly?: boolean;
    currentPlatform?: string;
    tags?: string[];
  }
): SkillSnapshot[] {
  let result = [...skills];
  if (options?.enabledOnly) {
    result = result.filter((skill) => skill.enabled);
  }
  if (options?.currentPlatform) {
    const currentPlatform = options.currentPlatform;
    result = result.filter((skill) =>
      isSkillPlatformCompatible(skill.platform, currentPlatform)
    );
  }
  if (options?.tags?.length) {
    const required = new Set(options.tags);
    result = result.filter((skill) => skill.tags.some((tag) => required.has(tag)));
  }
  return result;
}
