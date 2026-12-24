const base = (
  process.env.EXPO_PUBLIC_API_BASE_URL || "https://perps-api.0xlocked.in"
).replace(/\/+$/, "");

export const wsUrl = process.env.EXPO_PUBLIC_WS_BASE_URL || "wss://perps-ws.0xlocked.in/ws";

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  if (!base) throw new Error("Nova’s API endpoint is missing.");
  const response = await fetch(`${base}${path}`, init);
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.success === false) {
    throw new Error(typeof data?.error === "string" ? data.error : `Request failed (${response.status}).`);
  }
  return data as T;
}

export function mutationKey() {
  return `nova-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
