type GatewayLogger = {
  child(bindings: Record<string, unknown>): GatewayLogger;
  info(obj: Record<string, unknown>, msg?: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
};

type PinoFactory = (options?: unknown) => GatewayLogger;

const importRuntimeModule = Function("specifier", "return import(specifier)") as (
  specifier: string
) => Promise<{ default: PinoFactory }>;

const { default: pino } = await importRuntimeModule("pino");

export const logger = pino({
  level: (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.["LOG_LEVEL"] ?? "info",
  formatters: { level: (label: string) => ({ level: label }) }
});

export function createRequestLogger(requestId: string) {
  return logger.child({ requestId });
}
