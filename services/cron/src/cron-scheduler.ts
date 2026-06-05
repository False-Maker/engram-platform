import type { CronJob, CronStore } from "./cron-store.js";

export type CronSchedulerConfig = {
  store: CronStore;
  onFire: (job: CronJob) => Promise<void>;
  intervalMs?: number;
};

const FIELD_RANGES = [
  { min: 0, max: 59 },
  { min: 0, max: 23 },
  { min: 1, max: 31 },
  { min: 1, max: 12 },
  { min: 0, max: 6 }
] as const;

function normalizeDayOfWeek(value: number): number {
  return value === 7 ? 0 : value;
}

function parseField(field: string, min: number, max: number, normalize?: (value: number) => number): Set<number> | null {
  if (field === "*") {
    return null;
  }

  const values = new Set<number>();
  for (const part of field.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }

    const stepMatch = trimmed.match(/^(\*|(\d+)(?:-(\d+))?)\/(\d+)$/);
    if (stepMatch) {
      const startRaw = stepMatch[1] === "*" ? min : Number(stepMatch[2]);
      const endRaw = stepMatch[3] ? Number(stepMatch[3]) : max;
      const step = Number(stepMatch[4]);
      if (!Number.isFinite(step) || step <= 0) {
        return new Set<number>();
      }
      for (let value = startRaw; value <= endRaw; value += step) {
        const normalized = normalize ? normalize(value) : value;
        if (normalized >= min && normalized <= max) {
          values.add(normalized);
        }
      }
      continue;
    }

    const rangeMatch = trimmed.match(/^(\d+)-(\d+)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      for (let value = start; value <= end; value++) {
        const normalized = normalize ? normalize(value) : value;
        if (normalized >= min && normalized <= max) {
          values.add(normalized);
        }
      }
      continue;
    }

    const exact = Number(trimmed);
    if (!Number.isNaN(exact)) {
      const normalized = normalize ? normalize(exact) : exact;
      if (normalized >= min && normalized <= max) {
        values.add(normalized);
      }
    }
  }

  return values;
}

function readDateParts(now: Date): [number, number, number, number, number] {
  return [
    now.getMinutes(),
    now.getHours(),
    now.getDate(),
    now.getMonth() + 1,
    now.getDay()
  ];
}

export function cronMatchesNow(expression: string, now: Date): boolean {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) {
    return false;
  }

  return parts.every((field, index) => {
    const range = FIELD_RANGES[index];
    if (!range) {
      return false;
    }
    const matcher = parseField(
      field,
      range.min,
      range.max,
      index == 4 ? normalizeDayOfWeek : undefined
    );
    if (matcher === null) {
      return true;
    }
    return matcher.has(readDateParts(now)[index]!);
  });
}

export function computeNextRunAt(expression: string, after: Date): string | undefined {
  const cursor = new Date(after.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);

  for (let steps = 0; steps < 366 * 24 * 60; steps++) {
    if (cronMatchesNow(expression, cursor)) {
      return cursor.toISOString();
    }
    cursor.setMinutes(cursor.getMinutes() + 1);
  }

  return undefined;
}

export function createCronScheduler(config: CronSchedulerConfig): {
  start(): void;
  stop(): void;
  checkNow(): Promise<number>;
} {
  const { store, onFire, intervalMs = 60_000 } = config;
  let timer: ReturnType<typeof setInterval> | undefined;

  async function checkNow(): Promise<number> {
    const jobs = store.list();
    const now = new Date();
    let fired = 0;

    for (const job of jobs) {
      if (!job.enabled) {
        continue;
      }
      if (!cronMatchesNow(job.cron, now)) {
        continue;
      }

      if (job.lastRunAt) {
        const last = new Date(job.lastRunAt);
        if (
          last.getFullYear() === now.getFullYear() &&
          last.getMonth() === now.getMonth() &&
          last.getDate() === now.getDate() &&
          last.getHours() === now.getHours() &&
          last.getMinutes() === now.getMinutes()
        ) {
          continue;
        }
      }

      try {
        await onFire(job);
        const nextRunAt = computeNextRunAt(job.cron, now);
        store.update(job.id, {
          lastRunAt: now.toISOString(),
          ...(nextRunAt ? { nextRunAt } : {})
        });
        fired++;
      } catch {
        const nextRunAt = computeNextRunAt(job.cron, now);
        store.update(job.id, {
          lastRunAt: now.toISOString(),
          ...(nextRunAt ? { nextRunAt } : {})
        });
      }
    }

    return fired;
  }

  return {
    start(): void {
      if (timer !== undefined) {
        return;
      }
      timer = setInterval(() => {
        void checkNow();
      }, intervalMs);
    },

    stop(): void {
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    },

    checkNow
  };
}
