import { isIP } from "node:net";

const WINDOW_MS = 15 * 60 * 1000;
const FAILURE_LIMIT = 8;

export function loginClientKey(request, exclusiveProxy = process.env.DASHBOARD_EXCLUSIVE_PROXY_IP) {
  const peer = request.socket?.remoteAddress;
  // Opt in only when this peer is exclusive to the proxy, even for local callers.
  // It must overwrite X-Real-IP and append its observed peer to X-Forwarded-For.
  if (!peer || peer !== exclusiveProxy || !isIP(peer)) return peer || "unknown";
  const headers = request.headers;
  const ip = headers?.["x-real-ip"];
  const forwarded = headers?.["x-forwarded-for"];
  if (headers?.["x-forwarded-proto"] !== "https" || typeof ip !== "string" || ip.includes("%") || !isIP(ip)) return peer;
  if (typeof forwarded !== "string" || forwarded.slice(forwarded.lastIndexOf(",") + 1).trim() !== ip) return peer;
  return ip;
}

export function createLoginLimiter({ limit = FAILURE_LIMIT, windowMs = WINDOW_MS, now = () => Date.now() } = {}) {
  const failures = new Map();
  function entry(key) {
    const current = failures.get(key) || { times: [] };
    const at = now();
    current.times = current.times.filter((time) => at - time < windowMs);
    if (current.times.length) failures.set(key, current);
    else failures.delete(key);
    return current;
  }
  return {
    blocked(key) { return entry(key).times.length >= limit; },
    recordFailure(key) {
      const current = entry(key);
      current.times.push(now());
      failures.set(key, current);
      return current.times.length >= limit;
    },
    recordSuccess(key) { failures.delete(key); }
  };
}
