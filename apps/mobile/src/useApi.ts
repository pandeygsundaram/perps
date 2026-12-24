import { useEffect, useState } from "react";
import { request } from "./api";

export function useApi<T>(path: string, token?: string, revision = 0): { data?: T; error?: string } {
  const [result, setResult] = useState<{ path: string; token?: string; data?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    request<T>(path, {
      signal: controller.signal,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    }).then((data) => {
      if (!controller.signal.aborted) setResult({ path, token, data });
    }).catch((cause: Error) => {
      if (!controller.signal.aborted) setResult({ path, token, error: cause.message });
    });
    return () => controller.abort();
  }, [path, token, revision]);
  return result?.path === path && result.token === token ? result : {};
}
