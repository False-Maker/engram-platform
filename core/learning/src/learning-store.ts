import type {
  LearningRecord,
  LearningRecordQuery,
  LearningWorkflowEvent,
  LearningWorkflowEventQuery
} from "./learning-types.js";

export interface LearningStore {
  get(id: string): Promise<LearningRecord | undefined>;
  upsert(record: LearningRecord): Promise<LearningRecord>;
  list(query?: LearningRecordQuery): Promise<LearningRecord[]>;
  appendEvent(event: LearningWorkflowEvent): Promise<void>;
  listEvents(query?: LearningWorkflowEventQuery): Promise<LearningWorkflowEvent[]>;
}
