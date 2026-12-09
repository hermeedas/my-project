import { useEffect, useState, useRef } from "react";

interface ChatPresence { sharing: boolean; online: boolean; typing: boolean; lastSeenAt: string | null }
const empty: ChatPresence = { sharing: false, online: false, typing: false, lastSeenAt: null };

export function useChatPresence(conversationId: string | null, userId: string, enabled: boolean, revision: number) {
  const [snapshot, setSnapshot] = useState<{ id: string; info: ChatPresence }>();
  const lastInput = useRef(0);
  const ping = useRef<() => void>(() => {});
  useEffect(() => {
    if (!enabled || !conversationId) return;
    const id = conversationId;
    let stopped = false;
    let lastRequest = 0;
    let flight: AbortController | null = null;
    lastInput.current = 0;
    const tick = async () => {
      if (stopped || document.visibilityState !== "visible" || flight || Date.now() - lastRequest < 3_000) return;
      const controller = new AbortController();
      flight = controller;
      lastRequest = Date.now();
      try {
        const res = await fetch(`/api/chat/conversations/${encodeURIComponent(id)}/presence`, {
          method: "POST", signal: controller.signal,
          headers: { "Content-Type": "application/json", "X-Karixo-Expected-User": userId },
          body: JSON.stringify({ visible: true, typing: document.hasFocus() && Date.now() - lastInput.current < 4_000 }),
        });
        const data = res.ok ? (await res.json()).data as ChatPresence : empty;
        if (!stopped) setSnapshot({ id, info: data });
      } catch { if (!stopped) setSnapshot({ id, info: empty }); }
      finally { flight = null; }
    };
    ping.current = () => void tick();
    const timer = setInterval(ping.current, 5_000);
    const offline = () => setSnapshot({ id, info: empty });
    const refresh = ping.current;
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", offline);
    refresh();
    return () => {
      stopped = true;
      flight?.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", offline);
      ping.current = () => {};
    };
  }, [conversationId, enabled, userId, revision]);
  return {
    info: enabled && snapshot && snapshot.id === conversationId ? snapshot.info : empty,
    noteInput: (typing: boolean) => { lastInput.current = typing ? Date.now() : 0; ping.current(); },
  };
}
