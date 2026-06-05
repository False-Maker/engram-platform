import { Wildcard } from "../util/wildcard.js";

export interface PermissionRule {
  permission: string;
  pattern: string;
  action: "allow" | "deny" | "ask";
}

export type Rule = PermissionRule;

export function evaluate(permission: string, pattern: string, ...rulesets: PermissionRule[][]): PermissionRule {
  const rules = rulesets.flat();

  for (let index = rules.length - 1; index >= 0; index -= 1) {
    const rule = rules[index];
    if (rule === undefined) {
      continue;
    }

    if (Wildcard.match(permission, rule.permission) && Wildcard.match(pattern, rule.pattern)) {
      return rule;
    }
  }

  return {
    action: "ask",
    permission,
    pattern: "*"
  };
}
