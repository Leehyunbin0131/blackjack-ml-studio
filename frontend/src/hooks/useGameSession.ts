import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, errMsg } from "../api/client";
import type { GameState } from "../api/types";

const SID_KEY = "bj_session_id";
const readSid = () => { try { return localStorage.getItem(SID_KEY); } catch { return null; } };
const writeSid = (s: string) => { try { localStorage.setItem(SID_KEY, s); } catch { /* blocked */ } };

// Module-level so StrictMode's double effect run (and any concurrent caller) shares ONE POST /game/sessions.
let initPromise: Promise<GameState> | null = null;
function createOnce(): Promise<GameState> {
  initPromise ??= api.createSession()
    .then((s) => { writeSid(s.session_id); return s; })
    .finally(() => { initPromise = null; });
  return initPromise;
}

// The WHOLE initial load (stored-id GET → 404 → create) is shared too: with an expired stored id, StrictMode's two
// mounts would otherwise each see their own (staggered) 404 and each POST a session.
let bootPromise: Promise<GameState> | null = null;
function bootstrapOnce(): Promise<GameState> {
  bootPromise ??= (async () => {
    const sid = readSid();
    if (sid) {
      try { return await api.getSession(sid); }
      catch (e) { if (!(e instanceof ApiError && e.status === 404)) throw e; }
    }
    return createOnce();
  })().finally(() => { bootPromise = null; });
  return bootPromise;
}

/** Session id persisted in localStorage; 404 → create a fresh session. */
export function useGameSession() {
  const [state, setState] = useState<GameState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0); // only the latest load/create may commit its result

  const create = useCallback(async () => {
    const mine = ++seq.current;
    const s = await createOnce();
    if (mine === seq.current) setState(s);
    return s;
  }, []);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setError(null);
    try {
      const s = await bootstrapOnce();
      if (mine === seq.current) setState(s);
    } catch (e) {
      if (mine === seq.current) setError(errMsg(e));
    }
  }, []);

  /** Re-read the authoritative server state (e.g. after a 409 revision conflict). */
  const resync = useCallback(async (sid: string) => {
    const mine = ++seq.current;
    const s = await api.getSession(sid);
    if (mine === seq.current) setState(s);
    return s;
  }, []);

  useEffect(() => { void load(); }, [load]);

  return { state, setState, error, setError, reload: load, newSession: create, resync };
}
