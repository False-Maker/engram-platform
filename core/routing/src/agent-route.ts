export type RoutePeerKind = "direct" | "channel" | "thread";

export type RoutePeer = {
  kind: RoutePeerKind;
  id: string;
};

export type ResolveAgentRouteInput = {
  channel: string;
  accountId?: string;
  peer?: RoutePeer;
  agentId?: string;
};

export type ResolvedAgentRoute = {
  agentId: string;
  channel: string;
  accountId: string;
  sessionKey: string;
  mainSessionKey: string;
  lastRoutePolicy: "main" | "session";
  matchedBy: "peer" | "channel" | "default";
};

export const DEFAULT_ACCOUNT_ID = "default";
export const DEFAULT_AGENT_ID = "main";
export const DEFAULT_MAIN_KEY = "main";

function normalizeToken(value: string | undefined | null): string {
  return (value ?? "").trim().toLowerCase();
}

export function normalizeAccountId(value: string | undefined | null): string {
  return normalizeToken(value) || DEFAULT_ACCOUNT_ID;
}

export function normalizeAgentId(value: string | undefined | null): string {
  return normalizeToken(value) || DEFAULT_AGENT_ID;
}

export function buildAgentMainSessionKey(agentId: string): string {
  return `agent:${normalizeAgentId(agentId)}:${DEFAULT_MAIN_KEY}`;
}

export function buildAgentSessionKey(input: ResolveAgentRouteInput): string {
  const agentId = normalizeAgentId(input.agentId);
  const channel = normalizeToken(input.channel) || "unknown";
  if (!input.peer) {
    return buildAgentMainSessionKey(agentId);
  }
  const peerKind = normalizeToken(input.peer.kind) || "direct";
  const peerId = normalizeToken(input.peer.id) || "unknown";
  return `agent:${agentId}:${channel}:${peerKind}:${peerId}`;
}

export function resolveAgentRoute(input: ResolveAgentRouteInput): ResolvedAgentRoute {
  const agentId = normalizeAgentId(input.agentId);
  const sessionKey = buildAgentSessionKey(input);
  const mainSessionKey = buildAgentMainSessionKey(agentId);
  return {
    agentId,
    channel: normalizeToken(input.channel) || "unknown",
    accountId: normalizeAccountId(input.accountId),
    sessionKey,
    mainSessionKey,
    lastRoutePolicy: sessionKey === mainSessionKey ? "main" : "session",
    matchedBy: input.peer ? "peer" : input.channel ? "channel" : "default"
  };
}
