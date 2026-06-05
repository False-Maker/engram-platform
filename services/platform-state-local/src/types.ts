import type { Artifact, SessionContext, SkillSnapshot, TaskState } from "@engram/shared-types";
import type { LearningRecord, LearningWorkflowEvent } from "@engram/core-learning";
import type {
  SessionTaskBinding,
  TaskTimelineEvent
} from "@engram/core-sessions";

export type PlatformStateLocalEnvSource = Record<string, string | undefined>;

export type PlatformStateLocalConfig = {
  filePath: string;
  resetOnBoot: boolean;
};

export type PlatformStateSnapshot = {
  version: 1;
  sessions: SessionContext[];
  tasks: TaskState[];
  bindings: SessionTaskBinding[];
  timeline: TaskTimelineEvent[];
  artifacts: Artifact[];
  skills: SkillSnapshot[];
  learningRecords: LearningRecord[];
  learningWorkflowEvents: LearningWorkflowEvent[];
};
