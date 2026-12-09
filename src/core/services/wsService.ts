// ─── KARIXO WEBSOCKET/REALTIME SERVICE (P1) ────────────────────────────────
// Real Supabase Realtime client behind the same public API the app already
// used (connect / on(type, handler) / off / onError / send / close), so
// components subscribe exactly as they did to the mock.
//
// Transport: Supabase Realtime Postgres Changes on `messages` and
// `notifications`. The server (migration 0029 RLS) only delivers rows the
// caller may see — a non-participant receives nothing. REST + DB remain the
// system of record; realtime never mutates state and nothing privileged
// depends on it.
//
// Fallback (fail-open to REST):
//   * REALTIME_ENABLED !== "true" → connect() is a no-op; components keep
//     their existing REST fetches (15 s foreground chat polling and focus/reconnect catch-up). on() returns a no-op unsubscribe.
//   * Token mint fails (503) or the socket errors → an error is emitted via
//     onError; REST polling continues.
//   * The 5-minute JWT is re-minted and re-applied before expiry.

import { getRealtimeEndpoint } from "@/core/realtime/endpoint";
import { startRealtimeTokenLease } from "@/core/realtime/tokenLease";
import { RealtimeClient } from "@supabase/supabase-js";
import {
  REALTIME_CHANNELS,
  mapPostgresChange,
  type RealtimeEventType,
} from "@/core/realtime/channelTypes";

type MessageHandler = (data: unknown) => void;
type ErrorHandler = (error: Error) => void;

const REALTIME_ENABLED = process.env.NEXT_PUBLIC_REALTIME_ENABLED === "true";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

class RealtimeWs {
  private client: RealtimeClient | null = null;
  private userId = "";
  private listeners = new Map<string, Set<{ handler: MessageHandler; userId?: string }>>();
  private errorListeners = new Set<ErrorHandler>();
  private lease: ReturnType<typeof startRealtimeTokenLease> | null = null;
  private consumers = 0;
  private generation = 0;

  /** Share a connection only among consumers of the same browser identity. */
  connect(userId: string): () => void {
    if (!userId || typeof window === "undefined") return () => {};
    if (this.userId !== userId) {
      this.disconnect();
      this.userId = userId;
      this.init(userId, this.generation);
    }
    this.consumers++;
    const generation = this.generation;
    let released = false;
    return () => {
      if (released || generation !== this.generation) return;
      released = true;
      if (--this.consumers === 0) this.disconnect();
    };
  }

  private init(userId: string, generation: number) {
    const realtime = REALTIME_ENABLED ? getRealtimeEndpoint(SUPABASE_URL) : null;
    if (!realtime || !SUPABASE_ANON_KEY) return;
    const current = () => generation === this.generation;
    this.lease = startRealtimeTokenLease({
      request: async (signal) => {
        const res = await fetch("/api/realtime/token", { method: "POST", redirect: "error",
          headers: { "X-Karixo-Expected-User": userId }, cache: "no-store", signal });
        if (!res.ok) return { status: res.status };
        const body = await res.json() as { data?: { token?: string; expiresAt?: string } };
        return { token: body.data?.token ?? "", expiresAt: body.data?.expiresAt ?? "" };
      },
      apply: async (token) => {
        if (!current()) return;
        if (this.client) {
          const activeClient = this.client;
          try { await activeClient.setAuth(token); }
          catch (error) { if (this.client === activeClient) this.dropClient(); throw error; }
          return;
        }
        // A full SupabaseClient refreshes Realtime from its own auth session
        // (or falls back to the anon key). Keep the Karixo JWT as the sole
        // authenticated identity across heartbeat and reconnect.
        const client = this.client = new RealtimeClient(realtime.endpoint, {
          params: { apikey: SUPABASE_ANON_KEY, eventsPerSecond: 5 },
        });
        try {
          await client.setAuth(token);
          if (!current() || this.client !== client) return;
          const usable = () => current() && this.client === client && this.lease?.isCurrent() === true;
          const signalChange = (payload: Parameters<typeof mapPostgresChange>[0]) => {
            if (!usable()) return;
            const evt = mapPostgresChange(payload);
            if (evt) this.emit(evt.type, { ...evt, payload: {} });
          };
          const statusChanged = (status: string) => {
            if (!usable()) return;
            if (status === "SUBSCRIBED") this.emit("transport:subscribed", undefined);
            if (status === "TIMED_OUT" || status === "CHANNEL_ERROR") {
              // Supabase owns channel rejoin. Polling continues and successful
              // rejoin invalidates REST queries to recover missed events.
              this.emitError(new Error("realtime channel unavailable — REST fallback"));
            }
          };
          client.channel(REALTIME_CHANNELS.messages)
            .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, signalChange)
            .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages" }, signalChange)
            .subscribe(statusChanged);
          client.channel(REALTIME_CHANNELS.notifications)
            .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications" }, signalChange)
            .subscribe(statusChanged);
        } catch (error) {
          if (this.client === client) this.dropClient();
          throw error;
        }
      },
      drop: () => { if (current()) this.dropClient(); },
      degraded: () => this.emitError(new Error("realtime token unavailable — REST fallback")),
    });
  }

  on(type: string, handler: MessageHandler, userId?: string): () => void {
    const group = this.listeners.get(type) ?? new Set();
    this.listeners.set(type, group);
    const entry = { handler, userId };
    group.add(entry);
    return () => {
      group.delete(entry);
      if (!group.size && this.listeners.get(type) === group) this.listeners.delete(type);
    };
  }

  off(type: string, handler: MessageHandler) {
    const group = this.listeners.get(type);
    for (const entry of group ?? []) if (entry.handler === handler) group?.delete(entry);
  }

  onError(handler: ErrorHandler): () => void {
    this.errorListeners.add(handler);
    return () => this.errorListeners.delete(handler);
  }

  /**
   * Receive-only transport (Postgres Changes). Kept for API compatibility
   * with the mock; sending over realtime is intentionally unsupported.
   */
  send(_type: string, _data: unknown) {
    /* no-op */
  }

  private disconnect() {
    this.generation++;
    this.consumers = 0;
    this.userId = "";
    this.lease?.stop();
    this.lease = null;
    this.dropClient();
  }

  private dropClient() {
    const client = this.client;
    this.client = null;
    if (client) {
      for (const channel of client.getChannels()) channel.teardown();
      void client.disconnect().catch(() => {});
    }
  }

  close() {
    this.disconnect();
    this.listeners.clear();
    this.errorListeners.clear();
  }

  private emit(type: RealtimeEventType | "transport:subscribed", data: unknown) {
    this.listeners.get(type)?.forEach(({ handler, userId }) => {
      if (userId === undefined || userId === this.userId) handler(data);
    });
  }

  private emitError(error: Error) {
    this.errorListeners.forEach((h) => h(error));
  }
}

export const wsService = new RealtimeWs();
