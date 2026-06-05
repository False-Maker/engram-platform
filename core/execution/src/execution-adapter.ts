import type {
  ExecutionEvent,
  ExecutionResult,
  ExecutionRun,
  ExecutionTargetKind,
  JsonObject,
  MemoryBundle,
  TaskState
} from "@engram/shared-types";

export type ExecutionDispatchHooks = {
  onExecutionEvent?(
    event: ExecutionEvent,
    context: {
      task: TaskState;
      run: ExecutionRun;
    }
  ): Promise<void> | void;
};

export type ExecutionDispatchInput = {
  task: TaskState;
  run: ExecutionRun;
  memoryBundle?: MemoryBundle;
  metadata?: JsonObject;
  hooks?: ExecutionDispatchHooks;
};

export interface ExecutionAdapter {
  readonly targetKind: ExecutionTargetKind;
  execute(input: ExecutionDispatchInput): Promise<ExecutionResult>;
  cancel?(run: ExecutionRun): Promise<void>;
  resume?(input: ExecutionDispatchInput): Promise<ExecutionResult>;
}
