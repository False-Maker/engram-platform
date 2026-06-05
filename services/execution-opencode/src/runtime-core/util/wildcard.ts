export namespace Wildcard {
  export function match(str: string, pattern: string): boolean {
    if (str) {
      str = str.replaceAll("\\", "/");
    }

    if (pattern) {
      pattern = pattern.replaceAll("\\", "/");
    }

    let escaped = pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*")
      .replace(/\?/g, ".");

    if (escaped.endsWith(" .*")) {
      escaped = `${escaped.slice(0, -3)}( .*)?`;
    }

    const platform = (globalThis as { process?: { platform?: string } }).process?.platform;
    const flags = platform === "win32" ? "si" : "s";

    return new RegExp(`^${escaped}$`, flags).test(str);
  }

  export function all<Value>(input: string, patterns: Record<string, Value>): Value | undefined {
    let result: Value | undefined;

    for (const [pattern, value] of sortPatterns(patterns)) {
      if (match(input, pattern)) {
        result = value;
      }
    }

    return result;
  }

  export function allStructured<Value>(
    input: {
      head: string;
      tail: string[];
    },
    patterns: Record<string, Value>
  ): Value | undefined {
    let result: Value | undefined;

    for (const [pattern, value] of sortPatterns(patterns)) {
      const parts = pattern.split(/\s+/);
      const [head = "", ...tail] = parts;

      if (!match(input.head, head)) {
        continue;
      }

      if (tail.length === 0 || matchSequence(input.tail, tail)) {
        result = value;
      }
    }

    return result;
  }

  function sortPatterns<Value>(patterns: Record<string, Value>): Array<[string, Value]> {
    return Object.entries(patterns).sort(([leftKey], [rightKey]) => {
      if (leftKey.length !== rightKey.length) {
        return leftKey.length - rightKey.length;
      }

      return leftKey.localeCompare(rightKey);
    });
  }

  function matchSequence(items: string[], patterns: string[]): boolean {
    if (patterns.length === 0) {
      return true;
    }

    const [pattern, ...rest] = patterns;
    if (pattern === undefined) {
      return true;
    }

    if (pattern === "*") {
      return matchSequence(items, rest);
    }

    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (item !== undefined && match(item, pattern) && matchSequence(items.slice(index + 1), rest)) {
        return true;
      }
    }

    return false;
  }
}
