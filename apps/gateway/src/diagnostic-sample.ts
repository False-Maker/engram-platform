import type { GatewayEnvironment } from "./main.js";
import {
  buildGatewayAnalysisTaskRequest,
  buildGatewayCodingTaskRequest,
  buildGatewayHybridTaskRequest,
  runGatewayTask
} from "./main.js";

export type GatewayDiagnosticSampleResult = {
  workspaceId: string;
  codingTaskId: string;
  analysisTaskId: string;
  analysisSessionId: string;
  analysisChildTaskId: string;
  hybridTaskId: string;
  hybridSessionId: string;
};

export async function populateGatewayDiagnosticSample(
  env: GatewayEnvironment
): Promise<GatewayDiagnosticSampleResult> {
  const codingRequest = buildGatewayCodingTaskRequest(env, {
    sessionId: "session_gateway_inspect",
    threadId: "thread_gateway_inspect",
    suffix: "inspect-coding",
    title: "Gateway inspection coding task"
  });
  const analysisRequest = buildGatewayAnalysisTaskRequest(env, {
    sessionId: "session_gateway_inspect_analysis",
    threadId: "thread_gateway_inspect_analysis",
    title: "Gateway inspection analysis task"
  });
  const hybridRequest = buildGatewayHybridTaskRequest(env, {
    sessionId: "session_gateway_inspect_hybrid",
    threadId: "thread_gateway_inspect_hybrid",
    suffix: "inspect-hybrid",
    title: "Gateway inspection hybrid task"
  });

  await runGatewayTask(env, codingRequest);
  await runGatewayTask(env, analysisRequest);

  const childAnalysisRequest = buildGatewayAnalysisTaskRequest(env, {
    sessionId: analysisRequest.sessionId,
    threadId: "thread_gateway_inspect_analysis_child",
    parentTaskId: analysisRequest.id,
    title: "Gateway inspection child analysis task",
    instruction: "Summarize the parent inspection analysis task in one shorter follow-up plan.",
    objective: "Expose a nested task tree for diagnostic snapshots."
  });
  await runGatewayTask(env, childAnalysisRequest);

  await runGatewayTask(env, hybridRequest);

  return {
    workspaceId: "workspace_main",
    codingTaskId: codingRequest.id,
    analysisTaskId: analysisRequest.id,
    analysisSessionId: analysisRequest.sessionId,
    analysisChildTaskId: childAnalysisRequest.id,
    hybridTaskId: hybridRequest.id,
    hybridSessionId: hybridRequest.sessionId
  };
}
