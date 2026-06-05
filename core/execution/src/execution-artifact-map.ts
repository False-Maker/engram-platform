import type {
  Artifact,
  ExecutionRun,
  Timestamp
} from "@engram/shared-types";

export type ExecutionArtifactMapInput<TRawResult> = {
  run: ExecutionRun;
  rawResult: TRawResult;
  createdAt?: Timestamp;
};

export interface ExecutionArtifactMapper<TRawResult> {
  toArtifacts(input: ExecutionArtifactMapInput<TRawResult>): Artifact[];
}
