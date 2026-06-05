import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type CronJob = {
  id: string;
  cron: string;
  instruction: string;
  taskType?: string;
  enabled: boolean;
  lastRunAt?: string;
  nextRunAt?: string;
  createdAt: string;
};

export interface CronStore {
  list(): CronJob[];
  get(id: string): CronJob | undefined;
  create(job: Omit<CronJob, "id" | "createdAt">): CronJob;
  update(
    id: string,
    patch: Partial<Pick<CronJob, "enabled" | "cron" | "instruction" | "taskType" | "lastRunAt" | "nextRunAt">>
  ): CronJob | undefined;
  delete(id: string): boolean;
}

type StoreData = {
  jobs: CronJob[];
};

function generateId(): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  for (let i = 0; i < 12; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return id;
}

function parseStoreData(raw: string): StoreData {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed === "object" && parsed !== null && "jobs" in parsed && Array.isArray((parsed as StoreData).jobs)) {
    return parsed as StoreData;
  }
  return { jobs: [] };
}

function cloneJob(job: CronJob): CronJob {
  return {
    ...job,
    ...(job.taskType !== undefined ? { taskType: job.taskType } : {}),
    ...(job.lastRunAt !== undefined ? { lastRunAt: job.lastRunAt } : {}),
    ...(job.nextRunAt !== undefined ? { nextRunAt: job.nextRunAt } : {})
  };
}

export function createJsonCronStore(filePath: string): CronStore {
  let data: StoreData = { jobs: [] };

  try {
    data = parseStoreData(readFileSync(filePath, "utf-8"));
  } catch {
    data = { jobs: [] };
  }

  function flush(): void {
    const dir = dirname(filePath);
    mkdirSync(dir, { recursive: true });
    const tmp = `${filePath}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2));
    renameSync(tmp, filePath);
  }

  return {
    list(): CronJob[] {
      return data.jobs.map((job) => cloneJob(job));
    },

    get(id: string): CronJob | undefined {
      const job = data.jobs.find((entry) => entry.id === id);
      return job ? cloneJob(job) : undefined;
    },

    create(job: Omit<CronJob, "id" | "createdAt">): CronJob {
      const newJob: CronJob = {
        ...job,
        id: generateId(),
        createdAt: new Date().toISOString()
      };
      data.jobs.push(newJob);
      flush();
      return cloneJob(newJob);
    },

    update(
      id: string,
      patch: Partial<Pick<CronJob, "enabled" | "cron" | "instruction" | "taskType" | "lastRunAt" | "nextRunAt">>
    ): CronJob | undefined {
      const index = data.jobs.findIndex((entry) => entry.id === id);
      if (index < 0) {
        return undefined;
      }
      const existing = data.jobs[index];
      if (!existing) {
        return undefined;
      }
      const updated: CronJob = {
        ...existing,
        ...patch
      };
      data.jobs[index] = updated;
      flush();
      return cloneJob(updated);
    },

    delete(id: string): boolean {
      const before = data.jobs.length;
      data.jobs = data.jobs.filter((job) => job.id !== id);
      if (data.jobs.length === before) {
        return false;
      }
      flush();
      return true;
    }
  };
}
