import type { SkillSnapshot } from "@engram/shared-types";

export type SkillStoreFilter = {
  tags?: string[];
  enabled?: boolean;
  workspaceId?: string;
};

export interface SkillStore {
  get(id: string): SkillSnapshot | undefined;
  list(filter?: SkillStoreFilter): readonly SkillSnapshot[];
  upsert(skill: SkillSnapshot): void;
  remove(id: string): boolean;
}

export function filterStoredSkillSnapshots(
  skills: readonly SkillSnapshot[],
  filter?: SkillStoreFilter
): SkillSnapshot[] {
  let entries = [...skills];
  if (filter?.enabled !== undefined) {
    entries = entries.filter((skill) => skill.enabled === filter.enabled);
  }
  if (filter?.workspaceId !== undefined) {
    entries = entries.filter((skill) => skill.workspaceId === filter.workspaceId);
  }
  if (filter?.tags?.length) {
    const required = new Set(filter.tags);
    entries = entries.filter((skill) => skill.tags.some((tag) => required.has(tag)));
  }
  return entries;
}

export function createSkillStore(initialSkills: readonly SkillSnapshot[] = []): SkillStore {
  const skills = new Map<string, SkillSnapshot>(
    initialSkills.map((skill) => [skill.id, skill])
  );

  return {
    get(id) {
      return skills.get(id);
    },
    list(filter) {
      return filterStoredSkillSnapshots([...skills.values()], filter);
    },
    upsert(skill) {
      skills.set(skill.id, skill);
    },
    remove(id) {
      return skills.delete(id);
    }
  };
}
