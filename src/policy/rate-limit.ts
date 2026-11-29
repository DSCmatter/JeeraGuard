export type RateKind = "reads" | "writes";
export const RATE_LIMIT_REASON = "rate_limit";

export type RateWindow = { count: number; endsAt: number; seconds: number };

export function consumeWindow(
  previous: RateWindow | null,
  limit: number,
  seconds: number,
  now: number,
): { next: RateWindow; retrySeconds: number } {
  if (!Number.isSafeInteger(limit) || limit < 0 || !Number.isSafeInteger(seconds) || seconds < 1) {
    throw new Error("Invalid rate limit");
  }
  const window = previous && previous.endsAt > now && previous.seconds === seconds
    ? previous
    : { count: 0, endsAt: now + seconds * 1000, seconds };
  if (window.count >= limit) {
    return { next: window, retrySeconds: Math.ceil((window.endsAt - now) / 1000) };
  }
  return { next: { ...window, count: window.count + 1 }, retrySeconds: 0 };
}

export function rateLimitMessage(kind: RateKind, limit: number, seconds: number, retry: number): string {
  const window = seconds === 3600 ? "hour" : seconds === 60 ? "minute" : `${seconds} seconds`;
  const minutes = Math.ceil(retry / 60);
  const wait = retry < 60 ? `${retry} second${retry === 1 ? "" : "s"}` : `${minutes} minute${minutes === 1 ? "" : "s"}`;
  return `Rate limit reached (${limit} ${kind}/${window}). Retry after ${wait}.`;
}
