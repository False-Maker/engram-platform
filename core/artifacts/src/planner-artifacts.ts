import type { TaskPlanningResult } from "@engram/core-orchestration";
import type {
  Artifact,
  TaskState,
  Timestamp
} from "@engram/shared-types";

export type PlannerArtifactInput = {
  task: TaskState;
  plannerResult: TaskPlanningResult;
  createdAt: Timestamp;
};

function withTaskContext(artifact: Artifact, task: TaskState): Artifact {
  artifact.sessionId = task.sessionId;

  if (task.threadId) {
    artifact.threadId = task.threadId;
  }

  if (task.workspaceId) {
    artifact.workspaceId = task.workspaceId;
  }

  return artifact;
}

function renderPlanMarkdown(input: PlannerArtifactInput): string {
  const lines = [
    `# ${input.task.title}`,
    "",
    `- Task Type: ${input.task.taskType}`,
    `- Plan Mode: ${input.plannerResult.plan.mode}`,
    `- Plan Status: ${input.plannerResult.plan.status}`,
    `- Step Count: ${input.plannerResult.plan.steps.length}`,
    "",
    "## Summary",
    "",
    input.plannerResult.summary,
    "",
    "## Steps",
    ""
  ];

  for (const [index, step] of input.plannerResult.plan.steps.entries()) {
    lines.push(`${index + 1}. [${step.status}] ${step.title}`);
    if (step.summary) {
      lines.push(`   ${step.summary}`);
    }
    if (step.executionTarget) {
      lines.push(`   executionTarget=${step.executionTarget}`);
    }
  }

  if (input.plannerResult.finalResponse) {
    lines.push("", "## Final Response", "", input.plannerResult.finalResponse);
  }

  return lines.join("\n");
}

export function createPlannerArtifacts(input: PlannerArtifactInput): Artifact[] {
  const artifacts: Artifact[] = [];
  const { task, plannerResult, createdAt } = input;

  artifacts.push(
    withTaskContext(
      {
        id: `${task.id}:planner-report`,
        kind: "report",
        scope: "task",
        label: "planner report",
        taskId: task.id,
        mimeType: "text/markdown",
        content: renderPlanMarkdown(input),
        metadata: {
          planId: plannerResult.plan.id,
          planMode: plannerResult.plan.mode,
          planStatus: plannerResult.plan.status,
          stepCount: plannerResult.plan.steps.length
        },
        createdAt
      },
      task
    )
  );

  artifacts.push(
    withTaskContext(
      {
        id: `${task.id}:task-plan`,
        kind: "structured_output",
        scope: "task",
        label: "task plan",
        taskId: task.id,
        mimeType: "application/json",
        content: JSON.stringify(plannerResult.plan, null, 2),
        metadata: {
          format: "task_plan",
          planId: plannerResult.plan.id,
          planMode: plannerResult.plan.mode,
          planStatus: plannerResult.plan.status,
          stepCount: plannerResult.plan.steps.length
        },
        createdAt
      },
      task
    )
  );

  const summaryContent = plannerResult.finalResponse ?? plannerResult.summary;
  if (summaryContent.trim().length > 0) {
    artifacts.push(
      withTaskContext(
        {
          id: `${task.id}:planner-summary`,
          kind: "summary",
          scope: "task",
          label: "planner summary",
          taskId: task.id,
          content: summaryContent,
          metadata: {
            planId: plannerResult.plan.id,
            planMode: plannerResult.plan.mode
          },
          createdAt
        },
        task
      )
    );
  }

  return artifacts;
}
