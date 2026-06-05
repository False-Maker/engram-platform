export type PlatformStateSqliteEnvSource = Record<string, string | undefined>;

export type PlatformStateSqliteJournalMode = "WAL" | "DELETE" | "TRUNCATE" | "MEMORY";

export type PlatformStateSqliteConfig = {
  filePath: string;
  resetOnBoot: boolean;
  busyTimeoutMs: number;
  journalMode: PlatformStateSqliteJournalMode;
};
