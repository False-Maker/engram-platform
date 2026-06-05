import Anthropic from "@anthropic-ai/sdk";
import type { AgentLoopLLMClient, AgentLoopMessage, AgentToolCall } from "@engram/core-platform";
import type { ToolSchema } from "@engram/core-tools";

export type AnthropicAgentLoopClientConfig = {
  apiKey?: string;
  model?: string;
  maxTokens?: number;
  resolveModel?: (text: string) => string | undefined;
};

export class AnthropicAgentLoopClient implements AgentLoopLLMClient {
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly maxTokens: number;
  private readonly resolveModel: ((text: string) => string | undefined) | undefined;

  constructor(config: AnthropicAgentLoopClientConfig = {}) {
    this.client = new Anthropic({ apiKey: config.apiKey });
    this.model = config.model ?? "claude-sonnet-4-6";
    this.maxTokens = config.maxTokens ?? 8192;
    this.resolveModel = config.resolveModel;
  }

  async chat(input: {
    system: string;
    messages: AgentLoopMessage[];
    tools: ToolSchema[];
  }): Promise<{ content: string; toolCalls: AgentToolCall[] }> {
    // Convert AgentLoopMessage[] to Anthropic format
    const anthropicMessages: Anthropic.MessageParam[] = [];

    for (const msg of input.messages) {
      if (msg.role === "user") {
        anthropicMessages.push({ role: "user", content: msg.content });
      } else if (msg.role === "assistant") {
        if (msg.toolCalls && msg.toolCalls.length > 0) {
          const contentBlocks: Anthropic.ContentBlock[] = [];
          if (msg.content) {
          contentBlocks.push({ type: "text", text: msg.content } as Anthropic.TextBlock);
          }
          for (const tc of msg.toolCalls) {
            contentBlocks.push({
              type: "tool_use",
              id: tc.id,
              name: tc.name,
              input: tc.args
            });
          }
          anthropicMessages.push({ role: "assistant", content: contentBlocks });
        } else {
          anthropicMessages.push({ role: "assistant", content: msg.content });
        }
      } else if (msg.role === "tool") {
        // Tool results go as user messages
        anthropicMessages.push({
          role: "user",
          content: [{
            type: "tool_result",
            tool_use_id: msg.toolCallId,
            content: msg.content
          }]
        });
      }
    }

    // Convert ToolSchema[] to Anthropic tool format
    const anthropicTools: Anthropic.Tool[] = input.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters as Anthropic.Tool["input_schema"]
    }));

    const routeText = [...input.messages]
      .reverse()
      .find((message) => message.role === "user")?.content ?? input.system;

    const response = await this.client.messages.create({
      model: this.resolveModel?.(routeText) ?? this.model,
      max_tokens: this.maxTokens,
      system: input.system,
      messages: anthropicMessages,
      ...(anthropicTools.length > 0 ? { tools: anthropicTools } : {})
    });

    // Extract text content and tool calls from response
    let textContent = "";
    const toolCalls: AgentToolCall[] = [];

    for (const block of response.content) {
      if (block.type === "text") {
        textContent += block.text;
      } else if (block.type === "tool_use") {
        toolCalls.push({
          id: block.id,
          name: block.name,
          args: block.input as Record<string, import("@engram/shared-types").JsonValue>
        });
      }
    }

    return { content: textContent, toolCalls };
  }
}
