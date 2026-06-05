import type { JsonObject } from "@engram/shared-types";
import type { ToolRegistry, ToolSchema, ToolExecutionResult } from "@engram/core-tools";

// Abstract LLM client interface — adapters implement this
export type AgentLoopMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: AgentToolCall[] }
  | { role: "tool"; toolCallId: string; content: string };

export type AgentToolCall = {
  id: string;
  name: string;
  args: JsonObject;
};

export type AgentLoopLLMClient = {
  chat(input: {
    system: string;
    messages: AgentLoopMessage[];
    tools: ToolSchema[];
  }): Promise<{
    content: string;
    toolCalls: AgentToolCall[];
  }>;
};

export type AgentLoopInput = {
  llmClient: AgentLoopLLMClient;
  toolRegistry: ToolRegistry;
  systemPrompt: string;
  instruction: string;
  toolset?: string;
  maxTurns?: number;
  timeoutMs?: number;
};

export type AgentLoopStatus =
  | "completed"
  | "max_turns_reached"
  | "timeout"
  | "waiting_user"
  | "error";

export type AgentLoopResult = {
  status: AgentLoopStatus;
  finalResponse: string;
  turns: number;
  toolCallCount: number;
  question?: string;
  error?: string;
};

export async function runAgentLoop(input: AgentLoopInput): Promise<AgentLoopResult> {
  const {
    llmClient,
    toolRegistry,
    systemPrompt,
    instruction,
    maxTurns = 40,
    timeoutMs = 300_000
  } = input;

  const tools = toolRegistry.getSchemas(
    input.toolset ? { toolset: input.toolset } : undefined
  );

  if (tools.length === 0) {
    // No tools available — single-shot LLM call
    const response = await llmClient.chat({
      system: systemPrompt,
      messages: [{ role: "user", content: instruction }],
      tools: []
    });
    return {
      status: "completed",
      finalResponse: response.content,
      turns: 1,
      toolCallCount: 0
    };
  }

  const messages: AgentLoopMessage[] = [{ role: "user", content: instruction }];
  let totalToolCalls = 0;
  let checkpoint = "";

  const deadline = Date.now() + timeoutMs;

  for (let turn = 0; turn < maxTurns; turn++) {
    if (Date.now() > deadline) {
      return {
        status: "timeout",
        finalResponse: `Agent timed out after ${turn} turns`,
        turns: turn,
        toolCallCount: totalToolCalls
      };
    }

    const effectiveSystem = checkpoint
      ? `${systemPrompt}\n\n<working_checkpoint>\n${checkpoint}\n</working_checkpoint>`
      : systemPrompt;

    let response: { content: string; toolCalls: AgentToolCall[] };
    try {
      response = await llmClient.chat({
        system: effectiveSystem,
        messages,
        tools
      });
    } catch (err: unknown) {
      return {
        status: "error",
        finalResponse: "",
        turns: turn,
        toolCallCount: totalToolCalls,
        error: err instanceof Error ? err.message : String(err)
      };
    }

    // No tool calls — agent is done
    if (response.toolCalls.length === 0) {
      return {
        status: "completed",
        finalResponse: response.content,
        turns: turn + 1,
        toolCallCount: totalToolCalls
      };
    }

    // Add assistant message with tool calls
    messages.push({
      role: "assistant",
      content: response.content,
      toolCalls: response.toolCalls
    });

    // Execute each tool call
    for (const call of response.toolCalls) {
      totalToolCalls++;
      const tool = toolRegistry.get(call.name);

      let result: ToolExecutionResult;
      if (!tool) {
        result = { output: `Unknown tool: ${call.name}`, exitCode: 1 };
      } else {
        try {
          result = await tool.handler(call.args);
        } catch (err: unknown) {
          result = {
            output: `Tool error: ${err instanceof Error ? err.message : String(err)}`,
            exitCode: 1
          };
        }
      }

      messages.push({
        role: "tool",
        toolCallId: call.id,
        content: result.output
      });

      // Handle special tools
      if (call.name === "ask_user") {
        return {
          status: "waiting_user",
          finalResponse: response.content,
          turns: turn + 1,
          toolCallCount: totalToolCalls,
          question: result.output
        };
      }

      // Update working checkpoint
      if (call.name === "memory_write" && call.args.scope === "turn_local") {
        checkpoint = String(call.args.content ?? "");
      }
    }
  }

  return {
    status: "max_turns_reached",
    finalResponse: `Agent reached ${maxTurns} turn limit`,
    turns: maxTurns,
    toolCallCount: totalToolCalls
  };
}
