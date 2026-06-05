import Anthropic from "@anthropic-ai/sdk";
import {
  buildPlannerPrompt,
  type PlannerPromptOutput,
  type TaskPlanningInput,
  type TaskPlanningModelAdapter,
  type TaskPlanningModelResponse
} from "@engram/core-orchestration";
import { compressContext, shouldCompress } from "@engram/core-sessions";

export type AnthropicPlannerAdapterConfig = {
  apiKey?: string;     // defaults to process.env.ANTHROPIC_API_KEY
  model?: string;      // defaults to "claude-sonnet-4-6"
  maxTokens?: number;  // defaults to 4096
  resolveModel?: (text: string) => string | undefined;
};

const MAX_RETRIES = 2;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export class AnthropicTaskPlanningModelAdapter implements TaskPlanningModelAdapter {
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly maxTokens: number;
  private readonly resolveModel: ((text: string) => string | undefined) | undefined;

  constructor(config: AnthropicPlannerAdapterConfig = {}) {
    this.client = new Anthropic({ apiKey: config.apiKey });
    this.model = config.model ?? "claude-sonnet-4-6";
    this.maxTokens = config.maxTokens ?? 4096;
    this.resolveModel = config.resolveModel;
  }

  async plan(
    input: TaskPlanningInput,
    prompt?: PlannerPromptOutput
  ): Promise<TaskPlanningModelResponse | undefined> {
    if (!prompt) return undefined;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        const result = await this.tryPlan(input, prompt);
        if (result) {
          return result;
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (attempt < MAX_RETRIES) {
          console.warn(
            `[planner:anthropic] attempt ${attempt + 1} failed, retrying: ${msg}`
          );
        } else {
          console.error(
            `[planner:anthropic] all ${MAX_RETRIES + 1} attempts failed: ${msg}`
          );
          return undefined;
        }
      }

      if (attempt < MAX_RETRIES) {
        await sleep(1000);
      }
    }

    return undefined;
  }

  private async tryPlan(
    input: TaskPlanningInput,
    prompt: PlannerPromptOutput
  ): Promise<TaskPlanningModelResponse | undefined> {
    let effectivePrompt = prompt;
    if (input.conversationHistory && shouldCompress(input.conversationHistory)) {
      const compressed = compressContext(input.conversationHistory, "");
      const promptInput: Parameters<typeof buildPlannerPrompt>[0] = {
        task: input.task,
        conversationHistory: compressed.messages,
        availableTargets: input.availableExecutionTargets
      };

      if (input.memoryBundle) {
        promptInput.memoryBundle = input.memoryBundle;
      }
      if (input.availableSkills) {
        promptInput.availableSkills = input.availableSkills;
      }
      if (input.availableTools) {
        promptInput.availableTools = input.availableTools;
      }

      effectivePrompt = buildPlannerPrompt(promptInput);
    }

    const message = await this.client.messages.create({
      model: this.resolveModel?.(
        input.task.request.objective ?? input.task.request.instruction
      ) ?? this.model,
      max_tokens: this.maxTokens,
      system: effectivePrompt.systemPrompt,
      messages: [{ role: "user", content: effectivePrompt.userPrompt }],
    });

    const textBlock = message.content.find((block) => block.type === "text");
    if (!textBlock || textBlock.type !== "text") {
      throw new Error("Anthropic planner response missing text block");
    }

    const raw = textBlock.text.trim();
    const json = raw.startsWith("```")
      ? raw.replace(/^```[a-z]*\n?/, "").replace(/\n?```$/, "")
      : raw;

    const parsed = JSON.parse(json) as TaskPlanningModelResponse;
    if (!parsed.summary || !Array.isArray(parsed.steps)) {
      throw new Error("Anthropic planner response missing summary or steps");
    }

    return parsed;
  }
}
