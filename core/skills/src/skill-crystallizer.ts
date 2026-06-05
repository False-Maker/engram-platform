import type { JsonObject, TaskState } from "@engram/shared-types";
import type { SkillSnapshot } from "@engram/shared-types";
import type { SkillStore } from "./skill-store.js";

export type CrystallizationInput = {
  task: TaskState;
  turns: number;
  toolCallCount: number;
  finalResponse: string;
  timelineEvents?: Array<{ eventType: string; message: string; metadata?: JsonObject }>;
};

export type CrystallizationResult = {
  crystallized: boolean;
  skillId?: string;
  reason: string;
  proposedSkill?: SkillSnapshot;
  proposedContent?: string;
};

export type SkillCrystallizerConfig = {
  minTurns?: number;
  minToolCalls?: number;
  publish?: boolean;
  generateContent?: (input: CrystallizationInput) => Promise<string | undefined>;
};

const DEFAULT_MIN_TURNS = 5;
const DEFAULT_MIN_TOOL_CALLS = 3;

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function buildDefaultSkillContent(input: CrystallizationInput): string {
  const task = input.task;
  const events = input.timelineEvents ?? [];
  const toolEvents = events
    .filter((e) => e.metadata && typeof e.metadata.toolCallCount === "number")
    .map((e) => e.message);

  return [
    "---",
    `name: "${task.title.replace(/"/g, '\\"')}"`,
    `description: "Auto-crystallized from task ${task.id}"`,
    "version: 1.0.0",
    "enabled: true",
    `tags: [auto-crystallized, ${task.taskType}]`,
    "---",
    "",
    `# ${task.title}`,
    "",
    "## Context",
    "",
    `- Task type: ${task.taskType}`,
    `- Turns: ${input.turns}`,
    `- Tool calls: ${input.toolCallCount}`,
    "",
    "## Instruction",
    "",
    task.request.instruction,
    "",
    "## Execution Summary",
    "",
    input.finalResponse || task.result?.summary || "(no summary)",
    "",
    ...(toolEvents.length > 0
      ? ["## Key Steps", "", ...toolEvents.map((e) => `- ${e}`), ""]
      : []),
    "## Notes",
    "",
    "This skill was auto-crystallized from a successful task execution.",
    `Original task ID: ${task.id}`,
    ""
  ].join("\n");
}

export function createSkillCrystallizer(
  store: SkillStore,
  config?: SkillCrystallizerConfig
) {
  const minTurns = config?.minTurns ?? DEFAULT_MIN_TURNS;
  const minToolCalls = config?.minToolCalls ?? DEFAULT_MIN_TOOL_CALLS;
  const publish = config?.publish ?? true;

  return {
    async crystallize(input: CrystallizationInput): Promise<CrystallizationResult> {
      // Gate: task must be completed successfully
      if (input.task.status !== "completed") {
        return { crystallized: false, reason: "task not completed" };
      }

      if (input.task.result?.status !== "success") {
        return { crystallized: false, reason: "task result not success" };
      }

      // Gate: minimum complexity
      if (input.turns < minTurns) {
        return { crystallized: false, reason: `turns (${input.turns}) below threshold (${minTurns})` };
      }

      if (input.toolCallCount < minToolCalls) {
        return { crystallized: false, reason: `tool calls (${input.toolCallCount}) below threshold (${minToolCalls})` };
      }

      // Gate: check for duplicate skills
      const existing = store.list({ enabled: true });
      const titleLower = input.task.title.toLowerCase();
      const duplicate = existing.find((s) =>
        s.name.toLowerCase() === titleLower ||
        s.description.toLowerCase().includes(titleLower)
      );
      if (duplicate) {
        return { crystallized: false, reason: `similar skill exists: ${duplicate.id}` };
      }

      // Generate skill content
      let content: string | undefined;
      if (config?.generateContent) {
        content = await config.generateContent(input);
      }
      if (!content) {
        content = buildDefaultSkillContent(input);
      }

      const slug = slugify(input.task.title) || `task-${input.task.id}`;
      const skillId = `auto/${input.task.taskType}/${slug}`;

      const skill: SkillSnapshot = {
        id: skillId,
        name: input.task.title,
        description: `Auto-crystallized: ${input.task.result?.summary ?? input.task.title}`,
        format: "markdown",
        version: "1.0.0",
        enabled: true,
        tags: ["auto-crystallized", input.task.taskType],
        loadedAt: new Date().toISOString()
      };

      if (publish) {
        store.upsert(skill);
      }

      return publish
        ? {
            crystallized: true,
            skillId,
            reason: `Crystallized from ${input.turns} turns, ${input.toolCallCount} tool calls`,
            proposedSkill: skill,
            proposedContent: content
          }
        : {
            crystallized: false,
            skillId,
            reason: `Skill candidate proposed from ${input.turns} turns, ${input.toolCallCount} tool calls`,
            proposedSkill: {
              ...skill,
              enabled: false,
              metadata: {
                ...(skill.metadata ?? {}),
                candidate: true
              }
            },
            proposedContent: content
          };
    }
  };
}
