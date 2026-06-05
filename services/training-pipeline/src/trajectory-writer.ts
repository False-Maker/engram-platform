import { appendFileSync } from "node:fs";
import type { TrajectoryRecord } from "@engram/shared-types";

export interface TrajectoryWriter {
  write(record: TrajectoryRecord): Promise<void>;
  flush(): Promise<void>;
}

export function createJsonlTrajectoryWriter(filePath: string): TrajectoryWriter {
  const buffer: string[] = [];

  return {
    async write(record) {
      buffer.push(JSON.stringify(record));
      if (buffer.length >= 10) {
        appendFileSync(filePath, buffer.join("\n") + "\n", "utf-8");
        buffer.length = 0;
      }
    },
    async flush() {
      if (buffer.length > 0) {
        appendFileSync(filePath, buffer.join("\n") + "\n", "utf-8");
        buffer.length = 0;
      }
    }
  };
}
