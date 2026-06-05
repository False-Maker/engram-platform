export type ToolsetDefinition = {
  name: string;
  description: string;
  tools: string[];
  includes?: string[];
};

export function resolveToolset(
  name: string,
  definitions: ReadonlyMap<string, ToolsetDefinition>,
  visited?: Set<string>
): string[] {
  const seen = visited ?? new Set<string>();
  if (seen.has(name)) return [];
  seen.add(name);

  const def = definitions.get(name);
  if (!def) return [];

  const result = [...def.tools];
  for (const inc of def.includes ?? []) {
    result.push(...resolveToolset(inc, definitions, seen));
  }
  return [...new Set(result)];
}
