import type { JsonObject } from "@engram/shared-types";
import { createJsonRpcRequest } from "./jsonrpc.js";
import type { AcpProcessHandle } from "./process.js";

export type AcpAdapter = {
  request(method: string, params?: JsonObject): Promise<void>;
  close(): Promise<void>;
};

export function createAcpAdapter(processHandle: AcpProcessHandle): AcpAdapter {
  let nextId = 0;
  return {
    async request(method, params) {
      nextId += 1;
      const request = createJsonRpcRequest(nextId, method, params);
      await processHandle.send(JSON.stringify(request));
    },
    async close() {
      await processHandle.dispose();
    }
  };
}
