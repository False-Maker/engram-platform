import type { ExecutionTarget, MemoryBundle, SkillSnapshot, TaskState } from "@engram/shared-types";

import type {
  PlannerAvailableTool,
  PlannerConversationMessage,
  TaskPlanningInput
} from "./task-planner.js";

type PlannerPromptTaskInput = Pick<TaskPlanningInput, "task" | "memoryBundle" | "conversationHistory">;

export type PlannerPromptInput = PlannerPromptTaskInput & {
  availableTargets: ExecutionTarget[];
  availableSkills?: readonly SkillSnapshot[];
  availableTools?: readonly PlannerAvailableTool[];
};

export type PlannerPromptOutput = {
  systemPrompt: string;
  userPrompt: string;
};

function wrapSection(name: string, content: string): string {
  return `<${name}>\n${content}\n</${name}>`;
}

function renderList(items: string[]): string {
  if (items.length === 0) {
    return "- None";
  }

  return items.map((item) => `- ${item}`).join("\n");
}

function renderMemory(bundle?: MemoryBundle): string {
  if (!bundle) {
    return "<memory>\nNo memory context available.\n</memory>";
  }

  const sections = [
    wrapSection("objective_summary", bundle.objectiveSummary ?? "None"),
    wrapSection("pinned_facts", renderList(bundle.pinnedFacts)),
    wrapSection("workspace_facts", renderList(bundle.workspaceFacts)),
    wrapSection("relevant_decisions", renderList(bundle.relevantDecisions)),
    wrapSection("user_preferences", renderList(bundle.userPreferences)),
    wrapSection("open_questions", renderList(bundle.openQuestions))
  ];

  if (bundle.learningHighlights) {
    sections.push(wrapSection("learning_highlights", renderList(bundle.learningHighlights)));
  }
  if (bundle.learningWarnings) {
    sections.push(wrapSection("learning_warnings", renderList(bundle.learningWarnings)));
  }
  if (bundle.recalledSkills) {
    sections.push(wrapSection("recalled_skills", renderList(bundle.recalledSkills)));
  }

  return wrapSection(
    "memory",
    sections.join("\n")
  );
}

function renderTask(task: TaskState): string {
  return wrapSection(
    "task",
    [`Title: ${task.title}`, `Description: ${task.request.instruction}`].join("\n")
  );
}

function renderAvailableSkills(skills: readonly SkillSnapshot[] | undefined): string | undefined {
  if (!skills || skills.length === 0) return undefined;
  const lines = skills.map((s) => `- ${s.name}: ${s.description}`);
  return wrapSection("available_skills", lines.join("\n"));
}

function renderAvailableTools(tools: readonly PlannerAvailableTool[] | undefined): string | undefined {
  if (!tools || tools.length === 0) return undefined;
  const lines = tools.map((t) => `- ${t.name}: ${t.description}`);
  return wrapSection("available_tools", lines.join("\n"));
}

function renderAvailableTargets(availableTargets: ExecutionTarget[]): string {
  return wrapSection(
    "available_targets",
    availableTargets.length === 0
      ? "No execution targets available."
      : availableTargets.map((target) => `- ${target.kind}: ${target.displayName}`).join("\n")
  );
}

function renderConversationHistory(
  conversationHistory: PlannerConversationMessage[] | undefined
): string | undefined {
  if (!conversationHistory || conversationHistory.length === 0) {
    return undefined;
  }

  const compacted = conversationHistory.some((message) => message.content.includes("[CONTEXT COMPACTION]"));
  const lines = conversationHistory.map((message) => `- ${message.role}: ${message.content}`);

  if (compacted) {
    lines.unshift("[CONTEXT COMPACTED]");
  }

  return wrapSection("conversation_history", lines.join("\n"));
}

function renderRouting(task: TaskState): string {
  return wrapSection(
    "routing",
    [
      `taskType: ${task.routing.taskType}`,
      `orchestrationMode: ${task.routing.orchestrationMode ?? "none"}`,
      `executionTarget: ${task.routing.executionTarget ?? "none"}`,
      `requiresPlanner: ${task.routing.requiresPlanner}`,
      `requiresMemoryRead: ${task.routing.requiresMemoryRead}`,
      `requiresMemoryWrite: ${task.routing.requiresMemoryWrite}`
    ].join("\n")
  );
}

export function buildPlannerPrompt(input: PlannerPromptInput): PlannerPromptOutput {
  const systemPrompt = [
    wrapSection("role", "You are the Engram Platform task planner."),
    wrapSection(
      "output_format",
      [
        "Return JSON only.",
        "Include `summary` and `steps`.",
        "Each step must include `title` and `kind`.",
        "You may also include optional `finalResponse` and `taskResultStatus`."
      ].join("\n")
    ),
    wrapSection(
      "task_types",
      [
        "analysis: plan only, do not execute.",
        "hybrid: analyze first, then execute.",
        "coding: execute directly.",
        "conversation: respond directly."
      ].join("\n")
    ),
    wrapSection(
      "step_kinds",
      [
        "analysis: inspect the request and shape the approach.",
        "memory: incorporate retrieved memory context.",
        "execution: perform workspace or tool actions.",
        "review: validate output and prepare the final response."
      ].join("\n")
    ),
    wrapSection(
      "constraints",
      [
        "Use at most 5 steps.",
        "Every execution step must specify `executionTarget`.",
        "Mark analysis and memory steps as completed."
      ].join("\n")
    )
  ].join("\n\n");

  const userPromptSections: string[] = [
    renderTask(input.task),
    renderMemory(input.memoryBundle),
    renderAvailableTargets(input.availableTargets),
    renderRouting(input.task)
  ];

  const skillsSection = renderAvailableSkills(input.availableSkills);
  if (skillsSection) userPromptSections.push(skillsSection);

  const toolsSection = renderAvailableTools(input.availableTools);
  if (toolsSection) userPromptSections.push(toolsSection);

  const conversationSection = renderConversationHistory(input.conversationHistory);
  if (conversationSection) userPromptSections.push(conversationSection);

  const userPrompt = userPromptSections.join("\n\n");

  return {
    systemPrompt,
    userPrompt
  };
}
