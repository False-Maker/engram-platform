import type { RegisteredTool, ToolExecutionResult } from "../tool-registry.js";

export function createWebSearchTool(): RegisteredTool {
  return {
    name: "web_search",
    toolset: "default",
    description: "Fetch a URL and extract text content.",
    schema: {
      name: "web_search",
      description: "Fetch a URL and extract its content as text. Use for web research and documentation lookup.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "URL to fetch" },
          extract: { type: "string", description: "What to extract from the page (prompt for content extraction)" }
        },
        required: ["url"]
      },
      required: ["url"]
    },
    capabilities: ["readonly", "network"],
    requiresApproval: false,
    async handler(args): Promise<ToolExecutionResult> {
      const url = String(args.url ?? "");
      if (!url) {
        return { output: "Error: url is required", exitCode: 1 };
      }

      try {
        const res = await fetch(url, {
          signal: AbortSignal.timeout(30000),
          headers: { "User-Agent": "Engram-Agent/1.0" }
        });

        if (!res.ok) {
          return { output: `HTTP ${res.status}: ${res.statusText}`, exitCode: 1 };
        }

        const contentType = res.headers.get("content-type") ?? "";
        let text: string;

        if (contentType.includes("json")) {
          const json = await res.json();
          text = JSON.stringify(json, null, 2);
        } else {
          text = await res.text();
          // Strip HTML tags for basic content extraction
          if (contentType.includes("html")) {
            text = text
              .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
              .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
              .replace(/<[^>]+>/g, " ")
              .replace(/\s+/g, " ")
              .trim();
          }
        }

        const truncated = text.length > 50000;
        return {
          output: truncated ? text.slice(0, 50000) + "\n...(truncated)" : text,
          exitCode: 0,
          truncated
        };
      } catch (err: unknown) {
        return { output: `Error fetching ${url}: ${err instanceof Error ? err.message : String(err)}`, exitCode: 1 };
      }
    }
  };
}
