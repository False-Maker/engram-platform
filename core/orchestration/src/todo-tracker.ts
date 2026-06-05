export type TodoStatus = "pending" | "in_progress" | "completed" | "blocked";

export type TodoItem = {
  id: string;
  content: string;
  status: TodoStatus;
};

export interface TodoTracker {
  list(): readonly TodoItem[];
  write(items: TodoItem[]): void;
  update(id: string, status: TodoStatus): boolean;
}

export function createTodoTracker(initial?: readonly TodoItem[]): TodoTracker {
  const todos = new Map<string, TodoItem>((initial ?? []).map((item) => [item.id, item]));
  return {
    list() {
      return [...todos.values()];
    },
    write(items) {
      for (const item of items) {
        todos.set(item.id, item);
      }
    },
    update(id, status) {
      const existing = todos.get(id);
      if (!existing) {
        return false;
      }
      todos.set(id, { ...existing, status });
      return true;
    }
  };
}

export function renderTodoReminder(items: readonly TodoItem[]): string {
  if (items.length === 0) {
    return "";
  }
  return items.map((item) => `- [${item.status}] ${item.content}`).join("\n");
}
