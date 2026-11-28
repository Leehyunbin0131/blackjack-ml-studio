import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export interface Scatter3DPoints {
  kind: "points";
  points: { x: number; y: number; z: number; color: string; tip: string }[];
  axes: [string, string, string];
}
export interface Scatter3DSurface {
  kind: "surface";
  cols: number[]; // x axis (dealer upcard)
  rows: number[]; // z axis (player total)
  height: number[][]; // [row][col]
  colors: string[][]; // [row][col]
  tips: string[][];
  axes: [string, string, string]; // x, y(height), z
  yRange?: [number, number];
}
export type Scatter3DData = Scatter3DPoints | Scatter3DSurface;

function label(text: string, color = "#F5DE8A", scale = 0.32) {
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d")!;
  const font = "700 44px 'Noto Sans KR', 'Playfair Display', sans-serif";
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 24;
  c.width = w; c.height = 64;
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0,0,0,.8)"; ctx.shadowBlur = 6;
  ctx.fillText(text, 12, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const s = new THREE.Sprite(mat);
  s.scale.set((w / 64) * scale, scale, 1);
  return s;
}

function dotTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.55, "rgba(255,255,255,0.95)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(32, 32, 30, 0, Math.PI * 2); ctx.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const norm = (v: number, lo: number, hi: number) => (hi - lo < 1e-9 ? 0 : ((v - lo) / (hi - lo)) * 2 - 1);

/**
 * Builds the scene into `el`. Every resource registers its own cleanup as soon as it exists, so a throw
 * halfway through (e.g. WebGL context creation failing) still releases everything created so far.
 */
function buildScene(el: HTMLDivElement, data: Scatter3DData, height: number, activeRef: { current: boolean },
  startRef: { current: () => void }, setTip: (t: { x: number; y: number; text: string } | null) => void): () => void {
  const cleanups: (() => void)[] = [];
  const onCleanup = (f: () => void) => { cleanups.push(f); };
  const track = <T extends { dispose: () => void }>(o: T) => { onCleanup(() => o.dispose()); return o; };
  const runCleanups = () => { while (cleanups.length) { try { cleanups.pop()!(); } catch { /* keep releasing */ } } };
  try {

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); // throws when WebGL is unavailable
    onCleanup(() => { renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth || 600, height);
    el.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x050c09, 6, 12);
    const camera = new THREE.PerspectiveCamera(42, (el.clientWidth || 600) / height, 0.1, 100);
    camera.position.set(2.9, 2.1, 3.1);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.7;
    controls.minDistance = 1.6;
    controls.maxDistance = 9;
    controls.addEventListener("start", () => { controls.autoRotate = false; });
    onCleanup(() => controls.dispose());

    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const dir = new THREE.DirectionalLight(0xfff4d6, 1.1);
    dir.position.set(3, 5, 2);
    scene.add(dir);

    // Bounding cube + floor grid
    const box = new THREE.LineSegments(track(new THREE.EdgesGeometry(track(new THREE.BoxGeometry(2, 2, 2)))),
      track(new THREE.LineBasicMaterial({ color: 0xd4af37, transparent: true, opacity: 0.22 })));
    scene.add(box);
    const grid = new THREE.GridHelper(2, 10, 0xd4af37, 0x2b3a33);
    grid.position.y = -1;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.35;
    track(grid.geometry); track(grid.material as THREE.Material);
    scene.add(grid);

    // Axes
    const axisGeo = track(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1.15, -1, -1),
      new THREE.Vector3(-1, -1, -1), new THREE.Vector3(-1, 1.15, -1),
      new THREE.Vector3(-1, -1, -1), new THREE.Vector3(-1, -1, 1.15),
    ]));
    scene.add(new THREE.LineSegments(axisGeo, track(new THREE.LineBasicMaterial({ color: 0xf5de8a }))));
    const addSprite = (s: THREE.Sprite, x: number, y: number, z: number) => {
      s.position.set(x, y, z);
      track(s.material.map!); track(s.material);
      scene.add(s);
    };
    addSprite(label(data.axes[0]), 1.35, -1.05, -1);
    addSprite(label(data.axes[1]), -1, 1.32, -1);
    addSprite(label(data.axes[2]), -1, -1.05, 1.4);

    const dot = track(dotTexture());
    let pickable: THREE.Points;
    let tips: string[] = [];

    if (data.kind === "points") {
      const pts = data.points;
      const ext = (k: "x" | "y" | "z") => { let lo = Infinity, hi = -Infinity; for (const p of pts) { lo = Math.min(lo, p[k]); hi = Math.max(hi, p[k]); } return [lo, hi] as const; };
      const [xl, xh] = ext("x"), [yl, yh] = ext("y"), [zl, zh] = ext("z");
      const pos = new Float32Array(pts.length * 3);
      const col = new Float32Array(pts.length * 3);
      const c = new THREE.Color();
      pts.forEach((p, i) => {
        pos.set([norm(p.x, xl, xh), norm(p.y, yl, yh), norm(p.z, zl, zh)], i * 3);
        c.set(p.color); col.set([c.r, c.g, c.b], i * 3);
      });
      const g = track(new THREE.BufferGeometry());
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      pickable = new THREE.Points(g, track(new THREE.PointsMaterial({ size: 0.06, vertexColors: true, map: dot, transparent: true, alphaTest: 0.2, depthWrite: false })));
      scene.add(pickable);
      tips = pts.map((p) => p.tip);
    } else {
      const { cols, rows, height: H, colors } = data;
      const flat = H.flat();
      const [lo, hi] = data.yRange ?? [Math.min(...flat), Math.max(...flat)];
      const geo = track(new THREE.PlaneGeometry(2, 2, cols.length - 1, rows.length - 1));
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const col = new Float32Array(pos.count * 3);
      const c = new THREE.Color();
      const dotPos = new Float32Array(pos.count * 3);
      for (let r = 0; r < rows.length; r++) {
        for (let k = 0; k < cols.length; k++) {
          const i = r * cols.length + k;
          const x = (k / (cols.length - 1)) * 2 - 1;
          const z = (r / (rows.length - 1)) * 2 - 1;
          const y = norm(H[r][k], lo, hi);
          pos.setXYZ(i, x, y, z);
          dotPos.set([x, y, z], i * 3);
          c.set(colors[r][k]);
          const shade = 0.55 + 0.45 * ((y + 1) / 2);
          col.set([c.r * shade, c.g * shade, c.b * shade], i * 3);
          tips.push(data.tips[r][k]);
        }
      }
      pos.needsUpdate = true;
      geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, track(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.1, transparent: true, opacity: 0.92 })));
      scene.add(mesh);
      const wire = new THREE.LineSegments(track(new THREE.WireframeGeometry(geo)), track(new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 })));
      scene.add(wire);
      const dg = track(new THREE.BufferGeometry());
      dg.setAttribute("position", new THREE.BufferAttribute(dotPos, 3));
      pickable = new THREE.Points(dg, track(new THREE.PointsMaterial({ size: 0.045, color: 0xfbf8f0, map: dot, transparent: true, alphaTest: 0.2, opacity: 0.85, depthWrite: false })));
      scene.add(pickable);
      // tick labels
      cols.forEach((v, k) => { if (k % 1 === 0) addSprite(label(v === 11 ? "A" : String(v), "#a8a29e", 0.16), (k / (cols.length - 1)) * 2 - 1, -1.12, -1.12); });
      rows.forEach((v, r) => { if (r % 2 === 0) addSprite(label(String(v), "#a8a29e", 0.16), -1.15, -1.1, (r / (rows.length - 1)) * 2 - 1); });
      addSprite(label(hi.toFixed(2), "#a8a29e", 0.16), -1.15, 1, -1.05);
      addSprite(label(lo.toFixed(2), "#a8a29e", 0.16), -1.15, -1, -1.05);
    }

    // Hover raycasting
    const ray = new THREE.Raycaster();
    ray.params.Points = { threshold: 0.05 };
    const mouse = new THREE.Vector2();
    const onMove = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(mouse, camera);
      const hit = ray.intersectObject(pickable)[0];
      setTip(hit?.index != null ? { x: e.clientX - r.left, y: e.clientY - r.top, text: tips[hit.index] } : null);
    };
    const onLeave = () => setTip(null);
    renderer.domElement.addEventListener("pointermove", onMove);
    renderer.domElement.addEventListener("pointerleave", onLeave);
    onCleanup(() => {
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerleave", onLeave);
    });

    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (!w) return;
      renderer.setSize(w, height);
      camera.aspect = w / height;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    });
    ro.observe(el);
    onCleanup(() => ro.disconnect());

    let raf = 0;
    const loop = () => {
      if (!activeRef.current || document.hidden) { raf = 0; return; }
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    const start = () => { if (!raf) raf = requestAnimationFrame(loop); };
    startRef.current = start;
    const onVis = () => { if (!document.hidden && activeRef.current) start(); };
    document.addEventListener("visibilitychange", onVis);
    onCleanup(() => { cancelAnimationFrame(raf); raf = 0; startRef.current = () => {}; document.removeEventListener("visibilitychange", onVis); });
    renderer.render(scene, camera);
    start();

  } catch (e) {
    runCleanups();
    throw e;
  }
  return runCleanups;
}

/**
 * Imperative three.js scene: OrbitControls drag/zoom, raycaster hover tooltip, ResizeObserver sizing,
 * render loop paused while `active` is false, and full disposal on unmount (StrictMode-safe).
 * WebGL is only initialised once the panel is first visible, and a failed context creation renders a
 * Korean fallback instead of throwing, so a hidden tab can never take the app down.
 */
export function Scatter3D({ data, active, height = 460 }: { data: Scatter3DData; active: boolean; height?: number }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(active);
  const startRef = useRef<() => void>(() => {});
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [glError, setGlError] = useState<string | null>(null);
  // Latches true on the first visible render; the WebGL context is never created before that.
  const [seen, setSeen] = useState(active);
  if (active && !seen) setSeen(true);
  // The scene only picks up new data while visible: a refresh behind a hidden tab never rebuilds WebGL, and the latest data lands on the next visit.
  const [shown, setShown] = useState(data);
  if (active && shown !== data) setShown(data);

  useEffect(() => {
    activeRef.current = active;
    if (active) startRef.current();
  }, [active]);

  useEffect(() => {
    const el = mountRef.current;
    if (!el || !seen) return;
    let dispose: () => void;
    try {
      dispose = buildScene(el, shown, height, activeRef, startRef, setTip);
    } catch (e) {
      console.warn("WebGL 초기화 실패 — 3D 시각화를 비활성화합니다.", e);
      setGlError(e instanceof Error ? e.message : String(e));
      return;
    }
    setGlError(null);
    return () => { dispose(); setTip(null); };
  }, [shown, height, seen]);

  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-gold-500/15 bg-[radial-gradient(ellipse_at_50%_40%,#0b2a1d,#050c09_75%)]" style={{ height }}>
      <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
      {glError && (
        <div role="status" className="absolute inset-0 grid place-items-center px-6 text-center">
          <div>
            <p className="font-bold text-amber-200">이 브라우저에서 WebGL을 사용할 수 없어 3D 시각화를 표시할 수 없습니다.</p>
            <p className="mt-1.5 text-xs text-stone-400">하드웨어 가속을 켜거나 다른 브라우저를 사용해 보세요. 2D 차트와 다른 분석 지표는 계속 이용할 수 있습니다.</p>
          </div>
        </div>
      )}
      {tip && (
        <div className="pointer-events-none absolute z-10 whitespace-pre rounded-lg border border-gold-500/40 bg-black/90 px-2.5 py-1.5 text-[11px] leading-snug text-ivory shadow-xl"
          style={{ left: Math.min(tip.x + 14, (mountRef.current?.clientWidth ?? 600) - 200), top: Math.max(4, tip.y - 10) }}>
          {tip.text}
        </div>
      )}
      {!glError && <div className="pointer-events-none absolute bottom-2 right-3 text-[10px] text-stone-500">드래그: 회전 · 휠: 확대/축소 · 마우스 오버: 상세</div>}
    </div>
  );
}
