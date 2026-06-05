import type { SkillSnapshot } from "@engram/shared-types";

export function renderSkillInjection(skills: readonly SkillSnapshot[]): string {
  if (skills.length === 0) {
    return "";
  }

  const lines = ["Available skills:"];
  for (const skill of skills) {
    lines.push(`- ${skill.name}: ${skill.description}`);
  }
  return lines.join("\n");
}

export function injectSkillPrompt(basePrompt: string, skills: readonly SkillSnapshot[]): string {
  const injection = renderSkillInjection(skills);
  if (!injection) {
    return basePrompt;
  }
  return `${basePrompt}\n\n${injection}`;
}
