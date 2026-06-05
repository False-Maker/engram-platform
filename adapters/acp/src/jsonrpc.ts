import type { JsonObject, JsonValue } from "@engram/shared-types";

export type JsonRpcId = string | number;

export type JsonRpcRequest = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  method: string;
  params?: JsonObject;
};

export type JsonRpcSuccess = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result: JsonValue;
};

export type JsonRpcError = {
  code: number;
  message: string;
  data?: JsonValue;
};

export type JsonRpcFailure = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  error: JsonRpcError;
};

export type JsonRpcNotification = {
  jsonrpc: "2.0";
  method: string;
  params?: JsonObject;
};

export type JsonRpcMessage = JsonRpcRequest | JsonRpcSuccess | JsonRpcFailure | JsonRpcNotification;

export function createJsonRpcRequest(
  id: JsonRpcId,
  method: string,
  params?: JsonObject
): JsonRpcRequest {
  const request: JsonRpcRequest = {
    jsonrpc: "2.0",
    id,
    method
  };
  if (params) {
    request.params = params;
  }
  return request;
}
