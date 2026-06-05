import { timingSafeEqual } from "node:crypto";

import type { JsonObject, SessionContext, TaskState } from "@engram/shared-types";

import type {
  GatewayAuthMode,
  GatewayAuthPolicySummary,
  GatewayAuthSelfResponse,
  GatewayPermission,
  GatewayPrincipalSnapshot,
  GatewayRequestAuditContext,
  GatewayVisibilitySummary,
  GatewayRole
} from "./gateway-api-types.js";

export type GatewayAuthPrincipalConfig = {
  id: string;
  displayName?: string;
  apiKey: string;
  roles?: GatewayRole[];
  permissions?: GatewayPermission[];
};

export type GatewayAuthConfigInput = {
  enabled: boolean;
  headerName: string;
  apiKey?: string;
  principals?: GatewayAuthPrincipalConfig[];
};

export type GatewayResolvedAuthPrincipal = GatewayPrincipalSnapshot & {
  apiKey: string;
  keyHint: string;
};

export type GatewayResolvedAuthConfig = {
  enabled: boolean;
  headerName: string;
  principals: GatewayResolvedAuthPrincipal[];
};

export type GatewayRequestAuthContext = {
  enabled: boolean;
  headerName: string;
  mode: GatewayAuthMode;
  principal: GatewayPrincipalSnapshot;
};

const VIEWER_PERMISSIONS: GatewayPermission[] = [
  "state.read",
  "task.read",
  "task.events.read",
  "artifact.read",
  "session.read",
  "workspace.read"
];

const OPERATOR_PERMISSIONS: GatewayPermission[] = [
  ...VIEWER_PERMISSIONS,
  "task.submit",
  "task.control"
];

const ADMIN_PERMISSIONS: GatewayPermission[] = [
  ...OPERATOR_PERMISSIONS,
  "admin.read",
  "admin.write"
];

const ROLE_PERMISSION_MAP: Record<GatewayRole, GatewayPermission[]> = {
  viewer: VIEWER_PERMISSIONS,
  operator: OPERATOR_PERMISSIONS,
  admin: ADMIN_PERMISSIONS
};

const ALL_PERMISSIONS = [...new Set(ADMIN_PERMISSIONS)] as GatewayPermission[];
const ALL_ROLES: GatewayRole[] = ["viewer", "operator", "admin"];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalize(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function unique<T extends string>(values: T[]): T[] {
  return [...new Set(values)];
}

function isGatewayRole(value: unknown): value is GatewayRole {
  return value === "viewer" || value === "operator" || value === "admin";
}

function isGatewayPermission(value: unknown): value is GatewayPermission {
  return value === "state.read" ||
    value === "task.submit" ||
    value === "task.read" ||
    value === "task.control" ||
    value === "task.events.read" ||
    value === "artifact.read" ||
    value === "session.read" ||
    value === "workspace.read" ||
    value === "admin.read" ||
    value === "admin.write";
}

function normalizeRoles(value: unknown): GatewayRole[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return unique(value.filter((entry): entry is GatewayRole => isGatewayRole(entry)));
}

function normalizePermissions(value: unknown): GatewayPermission[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return unique(value.filter((entry): entry is GatewayPermission => isGatewayPermission(entry)));
}

function keyHintFromApiKey(apiKey: string): string {
  if (apiKey.length <= 4) {
    return "***";
  }

  return `***${apiKey.slice(-4)}`;
}

function hasMatchingApiKey(expected: string, received: string | undefined): boolean {
  if (typeof received !== "string") {
    return false;
  }

  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  if (expectedBytes.length !== receivedBytes.length) {
    return false;
  }

  return timingSafeEqual(expectedBytes, receivedBytes);
}

function createPrincipalSnapshot(
  input: Pick<GatewayAuthPrincipalConfig, "id" | "displayName"> & {
    roles: GatewayRole[];
    permissions: GatewayPermission[];
    authMode: GatewayAuthMode;
  }
): GatewayPrincipalSnapshot {
  return {
    id: input.id,
    ...(input.displayName ? { displayName: input.displayName } : {}),
    roles: input.roles,
    permissions: input.permissions,
    authMode: input.authMode
  };
}

function resolvePrincipalPermissions(
  roles: GatewayRole[],
  explicitPermissions: GatewayPermission[]
): GatewayPermission[] {
  const permissions = roles.flatMap((role) => ROLE_PERMISSION_MAP[role]);
  return unique([...permissions, ...explicitPermissions]);
}

function normalizePrincipalConfig(
  input: GatewayAuthPrincipalConfig,
  fallbackRoles: GatewayRole[]
): GatewayAuthPrincipalConfig {
  const id = normalize(input.id);
  const apiKey = normalize(input.apiKey);
  const displayName = normalize(input.displayName);
  if (!id) {
    throw new Error("Gateway auth principal id is required");
  }
  if (!apiKey) {
    throw new Error(`Gateway auth principal ${id} is missing apiKey`);
  }

  const roles = normalizeRoles(input.roles);
  const permissions = normalizePermissions(input.permissions);

  return {
    id,
    ...(displayName ? { displayName } : {}),
    apiKey,
    roles: roles.length > 0 ? roles : fallbackRoles,
    permissions
  };
}

function parseGatewayAuthPrincipal(entry: unknown): GatewayAuthPrincipalConfig {
  if (!isObject(entry)) {
    throw new Error("Each gateway auth principal must be a JSON object");
  }

  return {
    id: typeof entry.id === "string" ? entry.id : "",
    ...(typeof entry.displayName === "string" ? { displayName: entry.displayName } : {}),
    apiKey: typeof entry.apiKey === "string" ? entry.apiKey : "",
    ...(Array.isArray(entry.roles) ? { roles: entry.roles } : {}),
    ...(Array.isArray(entry.permissions) ? { permissions: entry.permissions } : {})
  };
}

function createDisabledPrincipal(): GatewayPrincipalSnapshot {
  return createPrincipalSnapshot({
    id: "gateway-development",
    displayName: "Gateway development principal",
    roles: ["admin"],
    permissions: ALL_PERMISSIONS,
    authMode: "disabled"
  });
}

export function parseGatewayAuthPrincipalsJson(value: string | undefined): GatewayAuthPrincipalConfig[] | undefined {
  const normalized = normalize(value);
  if (!normalized) {
    return undefined;
  }

  const parsed = JSON.parse(normalized) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error("ENGRAM_GATEWAY_AUTH_PRINCIPALS_JSON must be a JSON array");
  }

  return parsed.map((entry) => parseGatewayAuthPrincipal(entry));
}

export function resolveGatewayAuthConfig(input: GatewayAuthConfigInput): GatewayResolvedAuthConfig {
  const configuredPrincipals = input.principals && input.principals.length > 0
    ? input.principals
    : input.apiKey
      ? [{
          id: "gateway-default",
          displayName: "Gateway default principal",
          apiKey: input.apiKey,
          roles: ["admin" as const]
        }]
      : [];

  const principals = configuredPrincipals.map((principal) => {
    const normalizedPrincipal = normalizePrincipalConfig(
      principal,
      input.apiKey && principal.apiKey === input.apiKey ? ["admin"] : ["operator"]
    );
    const roles = normalizeRoles(normalizedPrincipal.roles);
    const permissions = resolvePrincipalPermissions(
      roles,
      normalizePermissions(normalizedPrincipal.permissions)
    );

    return {
      ...createPrincipalSnapshot({
        id: normalizedPrincipal.id,
        ...(normalizedPrincipal.displayName ? { displayName: normalizedPrincipal.displayName } : {}),
        roles,
        permissions,
        authMode: "api_key"
      }),
      apiKey: normalizedPrincipal.apiKey,
      keyHint: keyHintFromApiKey(normalizedPrincipal.apiKey)
    } satisfies GatewayResolvedAuthPrincipal;
  });

  const principalIds = new Set<string>();
  const principalKeys = new Set<string>();
  for (const principal of principals) {
    if (principalIds.has(principal.id)) {
      throw new Error(`Duplicate gateway auth principal id: ${principal.id}`);
    }
    if (principalKeys.has(principal.apiKey)) {
      throw new Error(`Duplicate gateway auth apiKey configured for principal ${principal.id}`);
    }
    principalIds.add(principal.id);
    principalKeys.add(principal.apiKey);
  }

  if (input.enabled && principals.length === 0) {
    throw new Error("Gateway auth is enabled but no principals are configured");
  }

  return {
    enabled: input.enabled,
    headerName: normalize(input.headerName)?.toLowerCase() ?? "x-api-key",
    principals
  };
}

export function summarizeGatewayAuthConfig(config: GatewayResolvedAuthConfig): GatewayAuthPolicySummary {
  return {
    enabled: config.enabled,
    headerName: config.headerName,
    principalCount: config.principals.length,
    roles: ALL_ROLES.map((role) => ({
      role,
      permissions: ROLE_PERMISSION_MAP[role]
    })),
    principals: config.principals.map((principal) => ({
      id: principal.id,
      ...(principal.displayName ? { displayName: principal.displayName } : {}),
      roles: principal.roles,
      permissions: principal.permissions,
      keyHint: principal.keyHint
    }))
  };
}

export function authenticateGatewayRequest(
  config: GatewayResolvedAuthConfig,
  apiKey: string | undefined
): GatewayRequestAuthContext | undefined {
  if (!config.enabled) {
    return {
      enabled: false,
      headerName: config.headerName,
      mode: "disabled",
      principal: createDisabledPrincipal()
    };
  }

  const principal = config.principals.find((entry) => hasMatchingApiKey(entry.apiKey, apiKey));
  if (!principal) {
    return undefined;
  }

  return {
    enabled: true,
    headerName: config.headerName,
    mode: "api_key",
    principal: createPrincipalSnapshot({
      id: principal.id,
      ...(principal.displayName ? { displayName: principal.displayName } : {}),
      roles: principal.roles,
      permissions: principal.permissions,
      authMode: principal.authMode
    })
  };
}

export function hasGatewayPermission(
  context: GatewayRequestAuthContext,
  permission: GatewayPermission
): boolean {
  return context.principal.permissions.includes(permission);
}

export function isGatewayAdmin(context: GatewayRequestAuthContext | GatewayRequestAuditContext): boolean {
  return context.principal.roles.includes("admin") || context.principal.permissions.includes("admin.read");
}

export function createGatewayVisibilitySummary(
  context: GatewayRequestAuthContext
): GatewayVisibilitySummary {
  return {
    scope: isGatewayAdmin(context) ? "all" : "owned",
    admin: isGatewayAdmin(context),
    ...(!isGatewayAdmin(context) ? { principalId: context.principal.id } : {})
  };
}

export function buildGatewayRequestAuditContext(
  context: GatewayRequestAuthContext,
  input: {
    requestId: string;
    receivedAt: string;
    remoteAddress?: string;
    userAgent?: string;
  }
): GatewayRequestAuditContext {
  return {
    requestId: input.requestId,
    receivedAt: input.receivedAt,
    principal: context.principal,
    ...(input.remoteAddress ? { remoteAddress: input.remoteAddress } : {}),
    ...(input.userAgent ? { userAgent: input.userAgent } : {})
  };
}

export function applyGatewayRequestAuditMetadata(
  metadata: JsonObject | undefined,
  audit: GatewayRequestAuditContext | undefined
): JsonObject | undefined {
  if (!audit) {
    return metadata;
  }

  return {
    ...(metadata ?? {}),
    gatewayRequest: {
      requestId: audit.requestId,
      receivedAt: audit.receivedAt,
      principal: {
        id: audit.principal.id,
        ...(audit.principal.displayName ? { displayName: audit.principal.displayName } : {}),
        roles: [...audit.principal.roles],
        permissions: [...audit.principal.permissions],
        authMode: audit.principal.authMode
      },
      ...(audit.remoteAddress ? { remoteAddress: audit.remoteAddress } : {}),
      ...(audit.userAgent ? { userAgent: audit.userAgent } : {})
    }
  };
}

export function createGatewaySessionAuditMetadata(
  metadata: JsonObject | undefined,
  audit: GatewayRequestAuditContext
): JsonObject {
  const existingGatewayAuth = isObject(metadata?.gatewayAuth) ? metadata.gatewayAuth : undefined;
  const existingRequestCount = typeof existingGatewayAuth?.requestCount === "number" &&
    Number.isFinite(existingGatewayAuth.requestCount)
    ? existingGatewayAuth.requestCount
    : 0;
  const existingPrincipalIds = Array.isArray(existingGatewayAuth?.principalIds)
    ? existingGatewayAuth.principalIds.filter((value): value is string => typeof value === "string")
    : [];
  const existingPrincipalRequestCounts = isObject(existingGatewayAuth?.principalRequestCounts)
    ? existingGatewayAuth.principalRequestCounts
    : undefined;
  const principalRequestCounts: Record<string, number> = {};
  if (existingPrincipalRequestCounts) {
    for (const [principalId, value] of Object.entries(existingPrincipalRequestCounts)) {
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        principalRequestCounts[principalId] = Math.trunc(value);
      }
    }
  }
  principalRequestCounts[audit.principal.id] = (principalRequestCounts[audit.principal.id] ?? 0) + 1;
  const principalIds = unique([...existingPrincipalIds, audit.principal.id]);
  const principalSnapshot = {
    id: audit.principal.id,
    ...(audit.principal.displayName ? { displayName: audit.principal.displayName } : {}),
    roles: [...audit.principal.roles],
    permissions: [...audit.principal.permissions],
    authMode: audit.principal.authMode
  };

  return {
    ...(metadata ?? {}),
    gatewayAuth: {
      requestCount: existingRequestCount + 1,
      principalIds,
      principalRequestCounts,
      lastRequestId: audit.requestId,
      lastReceivedAt: audit.receivedAt,
      principal: principalSnapshot,
      lastPrincipal: principalSnapshot,
      ...(audit.remoteAddress ? { lastRemoteAddress: audit.remoteAddress } : {}),
      ...(audit.userAgent ? { lastUserAgent: audit.userAgent } : {})
    }
  };
}

function parseStoredPrincipal(value: unknown): GatewayPrincipalSnapshot | undefined {
  if (!isObject(value) || typeof value.id !== "string") {
    return undefined;
  }

  const roles = normalizeRoles(value.roles);
  const explicitPermissions = normalizePermissions(value.permissions);
  const authMode: GatewayAuthMode = value.authMode === "api_key" ? "api_key" : "disabled";

  return createPrincipalSnapshot({
    id: value.id,
    ...(typeof value.displayName === "string" ? { displayName: value.displayName } : {}),
    roles,
    permissions: resolvePrincipalPermissions(roles, explicitPermissions),
    authMode
  });
}

export function readGatewayRequestAuditContext(metadata: unknown): GatewayRequestAuditContext | undefined {
  const raw = isObject(metadata) ? metadata.gatewayRequest : undefined;
  if (!isObject(raw) || typeof raw.requestId !== "string" || typeof raw.receivedAt !== "string") {
    return undefined;
  }

  const principal = parseStoredPrincipal(raw.principal);
  if (!principal) {
    return undefined;
  }

  return {
    requestId: raw.requestId,
    receivedAt: raw.receivedAt,
    principal,
    ...(typeof raw.remoteAddress === "string" ? { remoteAddress: raw.remoteAddress } : {}),
    ...(typeof raw.userAgent === "string" ? { userAgent: raw.userAgent } : {})
  };
}

export function readGatewayTaskRequestAuditContext(
  task: Pick<TaskState, "request">
): GatewayRequestAuditContext | undefined {
  return readGatewayRequestAuditContext(task.request.metadata);
}

export function readGatewayTaskPrincipalId(
  task: Pick<TaskState, "request">
): string | undefined {
  return readGatewayTaskRequestAuditContext(task)?.principal.id;
}

export function readGatewaySessionPrincipalIds(
  session: Pick<SessionContext, "metadata">
): string[] {
  const raw = isObject(session.metadata) ? session.metadata.gatewayAuth : undefined;
  if (!isObject(raw)) {
    return [];
  }

  const principalIds = Array.isArray(raw.principalIds)
    ? raw.principalIds.filter((value): value is string => typeof value === "string")
    : [];
  if (principalIds.length > 0) {
    return unique(principalIds);
  }

  const principal = parseStoredPrincipal(raw.lastPrincipal) ?? parseStoredPrincipal(raw.principal);
  return principal ? [principal.id] : [];
}

export function canAccessGatewayPrincipal(
  context: GatewayRequestAuthContext,
  principalId: string | undefined
): boolean {
  if (!principalId) {
    return isGatewayAdmin(context);
  }

  return isGatewayAdmin(context) || context.principal.id === principalId;
}

export function canAccessGatewayTask(
  context: GatewayRequestAuthContext,
  task: Pick<TaskState, "request">
): boolean {
  const principalId = readGatewayTaskPrincipalId(task);
  return canAccessGatewayPrincipal(context, principalId);
}

export function canAccessGatewaySession(
  context: GatewayRequestAuthContext,
  session: Pick<SessionContext, "metadata">
): boolean {
  if (isGatewayAdmin(context)) {
    return true;
  }

  const principalIds = readGatewaySessionPrincipalIds(session);
  return principalIds.includes(context.principal.id);
}

export function createGatewayAuthSelfResponse(
  requestId: string,
  config: GatewayResolvedAuthConfig,
  context: GatewayRequestAuthContext
): GatewayAuthSelfResponse {
  return {
    requestId,
    auth: {
      enabled: config.enabled,
      headerName: config.headerName,
      mode: context.mode
    },
    principal: context.principal
  };
}
