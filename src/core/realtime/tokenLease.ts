const TOKEN_WINDOW_MS = 300_000;
const RENEW_MARGIN_MS = 60_000;
const MIN_VALID_MS = 15_000;

type Result = { token: string; expiresAt: string } | { status: number };

type LeaseOptions = {
  request: (signal: AbortSignal) => Promise<Result>;
  apply: (token: string) => Promise<void>;
  drop: () => void;
  degraded: () => void;
  now?: () => number;
  jitter?: () => number;
};

/** One in-flight renewal. Expiry is independent of the retry schedule. */
export function startRealtimeTokenLease({ request, apply, drop, degraded, now = Date.now,
  jitter = () => Math.random() * 750 }: LeaseOptions) {
  let stopped = false;
  let attempt = 0;
  let expiry = 0;
  let pending: AbortController | undefined;
  let next: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;

  const expire = () => {
    expiry = 0;
    drop();
  };
  const stop = () => {
    stopped = true;
    clearTimeout(next);
    clearTimeout(watchdog);
    pending?.abort();
    expire();
  };
  const schedule = (ms: number) => { next = setTimeout(() => void renew(), ms); };
  async function renew() {
    if (stopped) return;
    if (expiry && now() >= expiry) expire();
    const started = now();
    const controller = pending = new AbortController();
    try {
      const result = await request(AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]));
      if (stopped) return;
      if ("status" in result) {
        if ([401, 403, 409].includes(result.status)) { stop(); return; }
        throw new Error("realtime token unavailable");
      }
      const deadline = Math.min(Date.parse(result.expiresAt), started + TOKEN_WINDOW_MS);
      if (!result.token || !Number.isFinite(deadline) || deadline - now() < MIN_VALID_MS) throw new Error("invalid realtime token lease");
      // Replace the deadline before applying. An expired prior transport must
      // never be resurrected by a delayed auth promise or channel callback.
      if (expiry && now() >= expiry) expire();
      const priorExpiry = expiry;
      await apply(result.token);
      if (stopped) return;
      if ((priorExpiry && (!expiry || now() >= priorExpiry)) || now() >= deadline) {
        expire();
        throw new Error("realtime token expired during apply");
      }
      clearTimeout(watchdog);
      expiry = deadline;
      watchdog = setTimeout(() => { if (expiry === deadline) expire(); }, Math.max(0, deadline - now()));
      attempt = 0;
      schedule(Math.max(1_000, deadline - now() - RENEW_MARGIN_MS));
    } catch {
      if (stopped) return;
      degraded();
      schedule(Math.min(60_000, 1_000 * 2 ** Math.min(attempt++, 6)) + jitter());
    } finally {
      if (pending === controller) pending = undefined;
    }
  }
  void renew();
  return { stop, isCurrent: () => !stopped && expiry > now() };
}
