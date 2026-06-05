export type BuiltinSubagentProfile = {
  name: string;
  description: string;
  systemPrompt: string;
  tools: string[];
  disallowedTools: string[];
  maxTurns: number;
};

export const BASH_AGENT_PROFILE: BuiltinSubagentProfile = {
  name: "bash",
  description: "Command execution specialist for grouped terminal tasks.",
  systemPrompt:
    "Execute the requested shell commands carefully, summarize results, and surface failures clearly.",
  tools: ["bash", "ls", "read_file", "write_file", "str_replace"],
  disallowedTools: ["task", "ask_clarification", "present_files"],
  maxTurns: 30
};
