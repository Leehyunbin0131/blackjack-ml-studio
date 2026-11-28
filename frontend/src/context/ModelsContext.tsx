import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, isBundleNotReady, errMsg } from "../api/client";
import type { ModelId, ModelsInfo, PipelineReport, StrategyMap } from "../api/types";

export type TabId = "table" | "lab" | "analytics" | "arena";

interface ModelsCtx {
  models: ModelsInfo | null;
  maps: Partial<Record<ModelId, StrategyMap>>;
  report: PipelineReport | null;
  bundleReady: boolean;
  /** Bundle generation of the committed {models, maps, report} set. */
  bundleVersion: string | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  /** Call with a bundle_version seen in any response; refetches when it differs. */
  noteBundleVersion: (v: string | null | undefined) => void;
  activeTab: TabId;
  goTab: (t: TabId) => void;
}

interface Snapshot { models: ModelsInfo | null; maps: Partial<Record<ModelId, StrategyMap>>; report: PipelineReport | null; bundleReady: boolean }

const Ctx = createContext<ModelsCtx | null>(null);
const MISMATCH_RETRIES = 2;

export function ModelsProvider({ children, activeTab, goTab }: { children: ReactNode; activeTab: TabId; goTab: (t: TabId) => void }) {
  const [snap, setSnap] = useState<Snapshot>({ models: null, maps: {}, report: null, bundleReady: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const versionRef = useRef<string | null | undefined>(undefined);
  const inflight = useRef<Promise<void> | null>(null);
  const pendingRefresh = useRef(false);
  /** All bundle_versions noted while a fetch was in flight (prevents a delayed older notice from overwriting a newer one). */
  const pendingVersions = useRef<Set<string | null>>(new Set());
  const refreshRef = useRef<() => Promise<void>>(() => Promise.resolve());

  const fetchOnce = useCallback(async () => {
    for (let attempt = 0; ; attempt++) {
      const [mRes, mapsRes, repRes] = await Promise.allSettled([api.models(), api.strategyMaps(), api.report()]);
      if (mRes.status === "rejected") throw mRes.reason;
      const m = mRes.value;
      // Header first, body as fallback; maps carry no body version, so only their header counts.
      const versions = new Set<string | null>([m.version !== undefined ? m.version : m.data.bundle_version]);
      if (mapsRes.status === "fulfilled" && mapsRes.value.version !== undefined) versions.add(mapsRes.value.version);
      if (repRes.status === "fulfilled") versions.add(repRes.value.version !== undefined ? repRes.value.version : repRes.value.data.bundle_version);
      if (versions.size > 1) {
        // A new bundle was published mid-fetch: never commit a mixed generation.
        if (attempt < MISMATCH_RETRIES) continue;
        throw new Error("모델 번들이 교체되는 중입니다. 잠시 후 새로고침하세요.");
      }
      // Commit all three together. A failed maps request clears maps instead of keeping an older generation's.
      setSnap({
        models: m.data,
        maps: mapsRes.status === "fulfilled" ? mapsRes.value.data : {},
        report: repRes.status === "fulfilled" ? repRes.value.data : null,
        bundleReady: repRes.status === "fulfilled",
      });
      versionRef.current = m.data.bundle_version;
      const failure = repRes.status === "rejected" && !isBundleNotReady(repRes.reason) ? repRes.reason
        : mapsRes.status === "rejected" && !isBundleNotReady(mapsRes.reason) ? mapsRes.reason : null;
      setError(failure ? errMsg(failure) : null);
      return;
    }
  }, []);

  const refresh = useCallback((): Promise<void> => {
    // A refresh requested mid-flight may concern a newer bundle than the one being fetched: queue one follow-up.
    if (inflight.current) { pendingRefresh.current = true; return inflight.current; }
    const p = (async () => {
      setLoading(true);
      try { await fetchOnce(); }
      catch (e) { setError(errMsg(e)); }
      finally {
        setLoading(false);
        inflight.current = null;
        const pvs = Array.from(pendingVersions.current);
        pendingVersions.current.clear();
        if (pendingRefresh.current || pvs.some((pv) => pv !== versionRef.current)) { pendingRefresh.current = false; void refreshRef.current(); }
      }
    })();
    inflight.current = p;
    return p;
  }, [fetchOnce]);
  refreshRef.current = refresh;

  useEffect(() => { void refresh(); }, [refresh]);

  const noteBundleVersion = useCallback((v: string | null | undefined) => {
    if (v === undefined) return;
    // The in-flight fetch may commit an older generation than v: re-check against v once it lands.
    if (inflight.current) { pendingVersions.current.add(v); return; }
    if (v !== versionRef.current) void refresh();
  }, [refresh]);

  const bundleVersion = snap.models?.bundle_version ?? null;
  return (
    <Ctx.Provider value={{ ...snap, bundleVersion, loading, error, refresh, noteBundleVersion, activeTab, goTab }}>
      {children}
    </Ctx.Provider>
  );
}

export function useModels() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useModels outside ModelsProvider");
  return c;
}
