"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { NyCfg } from "@/lib/rules";

// Новогоднее оформление: снег, гирлянда под шапкой, золотое свечение и музыка по кнопке.
// Всё рисует браузер — сервер не нагружается. Снег и музыку каждый выключает у себя; выбор запоминается.

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* нет хранилища */ } };

export default function Holiday({ cfg }: { cfg: NyCfg }) {
  const [mounted, setMounted] = useState(false);
  const [snowOn, setSnowOn] = useState(true);
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    setMounted(true);
    setSnowOn(get("ny-snow") !== "off");
    setReduce(matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);
  const toggleSnow = () => { const v = !snowOn; setSnowOn(v); put("ny-snow", v ? "on" : "off"); };
  return <>
    {cfg.garland && <Garland />}
    {cfg.music && <Music />}
    {cfg.snow && !reduce && <button type="button" className="nybtn" aria-pressed={snowOn} onClick={toggleSnow} title={snowOn ? "Выключить снег" : "Включить снег"} aria-label="Снег">❄</button>}
    {mounted && createPortal(<>
      {cfg.glow && <div className="nyglow" aria-hidden="true" />}
      {cfg.snow && !reduce && <Snow on={snowOn} />}
    </>, document.body)}
  </>;
}

/* ---------- Снег: по времени кадра, три слоя глубины, мягкие снежинки, плавное появление ---------- */
function Snow({ on }: { on: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const target = useRef(on ? 1 : 0);
  const kick = useRef<() => void>(() => {});
  useEffect(() => { target.current = on ? 1 : 0; kick.current(); }, [on]);
  useEffect(() => {
    const cv = ref.current!, cx = cv.getContext("2d")!;
    let W = 0, H = 0, raf = 0, last = 0, alpha = 0;
    type F = { x: number; y: number; r: number; z: number; v: number; ph: number; f: number; amp: number; g: boolean };
    let flakes: F[] = [];
    const light = () => document.documentElement.dataset.theme === "light";
    const sprite = (rgb: string, a: number) => {
      const c = document.createElement("canvas"), r = 16; c.width = c.height = r * 2;
      const g = c.getContext("2d")!, gr = g.createRadialGradient(r, r, 0, r, r, r);
      gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(.35, `rgba(${rgb},${a * .55})`); gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr; g.fillRect(0, 0, r * 2, r * 2); return c;
    };
    let sp = { w: sprite("255,251,242", .95), g: sprite("247,210,124", .95) }, wasLight = false;
    const flake = (any: boolean): F => { const z = Math.random(); return { x: Math.random() * W, y: any ? Math.random() * H : -10 - Math.random() * 40, r: 1 + z * 2.6, z, v: 9 + z * 26, ph: Math.random() * 6.283, f: .25 + Math.random() * .35, amp: 6 + z * 14, g: Math.random() < .3 }; };
    const size = () => {
      const dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight;
      cv.width = W * dpr; cv.height = H * dpr; cx.setTransform(dpr, 0, 0, dpr, 0, 0);
      flakes = Array.from({ length: Math.round(Math.min(110, W * H / 12000)) }, () => flake(true));
    };
    const tick = (t: number) => {
      const dt = Math.min(.05, (t - (last || t)) / 1000); last = t;
      alpha += (target.current - alpha) * Math.min(1, dt * 2.5);
      const L = light(); if (L !== wasLight) { wasLight = L; sp = L ? { w: sprite("140,150,168", .75), g: sprite("176,124,22", .7) } : { w: sprite("255,251,242", .95), g: sprite("247,210,124", .95) }; }
      cx.clearRect(0, 0, W, H);
      for (const f of flakes) {
        f.y += f.v * dt; f.ph += f.f * dt;
        if (f.y > H + 12) Object.assign(f, flake(false));
        const d = f.r * 2.6; cx.globalAlpha = alpha * (.35 + f.z * .65);
        cx.drawImage(f.g ? sp.g : sp.w, f.x + Math.sin(f.ph) * f.amp - d / 2, f.y - d / 2, d, d);
      }
      cx.globalAlpha = 1;
      if ((target.current === 0 && alpha < .01) || document.hidden) { cx.clearRect(0, 0, W, H); raf = 0; last = 0; return; }
      raf = requestAnimationFrame(tick);
    };
    kick.current = () => { if (!raf && target.current > 0 && !document.hidden) { last = 0; raf = requestAnimationFrame(tick); } };
    const vis = () => kick.current();
    size(); kick.current();
    addEventListener("resize", size); document.addEventListener("visibilitychange", vis);
    return () => { cancelAnimationFrame(raf); removeEventListener("resize", size); document.removeEventListener("visibilitychange", vis); };
  }, []);
  return <canvas ref={ref} className="nysnow" aria-hidden="true" />;
}

/* ---------- Гирлянда под шапкой ---------- */
function Garland() {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const draw = () => {
      const W = el.clientWidth || innerWidth, H = 26, n = Math.max(10, Math.round(W / 46)), cols = ["#F7D27C", "#FFF3D6", "#E8B54A", "#C8362B"];
      let d = "M0 4", b = "";
      for (let i = 0; i < n; i++) {
        const x0 = i * W / n, x1 = (i + 1) * W / n, xm = (x0 + x1) / 2, c = cols[i % cols.length];
        d += ` Q${xm} 16 ${x1} 4`;
        b += `<g class="nybulb" style="animation-delay:${((i * .37) % 2.4).toFixed(2)}s"><rect x="${xm - 1.6}" y="8.5" width="3.2" height="2.6" rx=".6" fill="#6b5a3a"/><ellipse cx="${xm}" cy="14.7" rx="3.4" ry="4.6" fill="${c}"/><ellipse cx="${xm}" cy="14.7" rx="8" ry="8" fill="${c}" opacity=".18"/></g>`;
      }
      el.setAttribute("viewBox", `0 0 ${W} ${H}`);
      el.innerHTML = `<path d="${d}" fill="none" stroke="#5c4a2a" stroke-width="1.2"/>${b}`;
    };
    const ro = new ResizeObserver(draw); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <div className="nygarland" aria-hidden="true"><svg ref={ref} preserveAspectRatio="none" /></div>;
}

/* ---------- Музыка: «We Wish You a Merry Christmas» (общественное достояние) шкатулкой с бубенцами ---------- */
const N: Record<string, number> = { G4: 392, A4: 440, B4: 493.88, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46 };
const W1: [string, number][] = [["C5", 1], ["C5", .5], ["D5", .5], ["C5", .5], ["B4", .5], ["A4", 1], ["A4", 1], ["A4", 1], ["D5", 1], ["D5", .5], ["E5", .5], ["D5", .5], ["C5", .5], ["B4", 1], ["G4", 1], ["G4", 1],
  ["E5", 1], ["E5", .5], ["F5", .5], ["E5", .5], ["D5", .5], ["C5", 1], ["A4", 1], ["G4", .5], ["G4", .5], ["A4", 1], ["D5", 1], ["B4", 1], ["C5", 2]];
const SONG: [string | null, number][] = [["G4", 1], ...W1, ["G4", 1], ...W1, [null, 3]];
const BEAT = 60 / 150;

function Music() {
  const [playing, setPlaying] = useState(false);
  const [vol, setVol] = useState(35);
  const st = useRef<{ ac?: AudioContext; master?: GainNode; noise?: AudioBuffer; timer?: any; next: number; idx: number }>({ next: 0, idx: 0 });
  useEffect(() => { const v = Number(get("ny-vol")); if (v >= 0 && v <= 100 && get("ny-vol") !== null) setVol(v); }, []);
  const gainOf = (v: number) => (v / 100) ** 2 * .5;
  useEffect(() => {
    const vis = () => { const s = st.current; if (!s.ac || !playing) return; document.hidden ? s.ac.suspend() : s.ac.resume(); };
    document.addEventListener("visibilitychange", vis);
    return () => document.removeEventListener("visibilitychange", vis);
  }, [playing]);
  useEffect(() => () => { const s = st.current; clearInterval(s.timer); s.ac?.close().catch(() => {}); }, []);

  const note = (f: number, t: number, d: number) => {
    const { ac, master } = st.current; if (!ac || !master) return;
    const o = ac.createOscillator(), o2 = ac.createOscillator(), g = ac.createGain(), g2 = ac.createGain();
    o.frequency.value = f; o2.frequency.value = f * 2.01; g2.gain.value = .25;
    o2.connect(g2).connect(g); o.connect(g); g.connect(master);
    const end = t + Math.max(.6, d * 1.6);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.32, t + .008); g.gain.exponentialRampToValueAtTime(.0008, end);
    o.start(t); o2.start(t); o.stop(end + .1); o2.stop(end + .1);
  };
  const bell = (t: number) => {
    const s = st.current, ac = s.ac!;
    if (!s.noise) { s.noise = ac.createBuffer(1, ac.sampleRate * .25, ac.sampleRate); const d = s.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3; }
    const src = ac.createBufferSource(), hp = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = s.noise; hp.type = "highpass"; hp.frequency.value = 6500; g.gain.value = .05;
    src.connect(hp).connect(g).connect(s.master!); src.start(t);
  };
  const sched = () => {
    const s = st.current; if (!s.ac) return;
    while (s.next < s.ac.currentTime + .4) {
      const [n, b] = SONG[s.idx], d = b * BEAT;
      if (n) { note(N[n], s.next, d); if (s.idx % 2 === 0) bell(s.next); if (b >= 2) bell(s.next + d / 2); }
      s.next += d; s.idx = (s.idx + 1) % SONG.length;
    }
  };
  const toggle = () => {
    const s = st.current;
    if (!playing) {
      try { s.ac = s.ac || new (window.AudioContext || (window as any).webkitAudioContext)(); } catch { return; }
      const ac = s.ac!;
      if (!s.master) { s.master = ac.createGain(); s.master.gain.value = 0; s.master.connect(ac.destination); }
      ac.resume();
      s.master.gain.cancelScheduledValues(ac.currentTime); s.master.gain.setValueAtTime(s.master.gain.value, ac.currentTime); s.master.gain.linearRampToValueAtTime(gainOf(vol), ac.currentTime + 1.2);
      s.idx = 0; s.next = ac.currentTime + .1; sched(); clearInterval(s.timer); s.timer = setInterval(sched, 120);
      setPlaying(true);
    } else if (s.ac && s.master) {
      const ac = s.ac; s.master.gain.cancelScheduledValues(ac.currentTime); s.master.gain.setValueAtTime(s.master.gain.value, ac.currentTime); s.master.gain.linearRampToValueAtTime(0, ac.currentTime + .6);
      clearInterval(s.timer); setPlaying(false); setTimeout(() => { if (st.current.ac === ac) ac.suspend(); }, 700);
    }
  };
  const onVol = (v: number) => {
    setVol(v); put("ny-vol", String(v));
    const s = st.current; if (playing && s.ac && s.master) { s.master.gain.cancelScheduledValues(s.ac.currentTime); s.master.gain.setTargetAtTime(gainOf(v), s.ac.currentTime, .05); }
  };
  return (
    <div className="nysnd">
      <button type="button" className="nybtn" aria-pressed={playing} onClick={toggle} title={playing ? "Выключить музыку" : "Новогодняя музыка"} aria-label="Новогодняя музыка">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5 6 9H3v6h3l5 4z" />{playing ? <><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 6a8.5 8.5 0 0 1 0 12" /></> : <path d="m16 9 6 6m0-6-6 6" />}</svg>
      </button>
      <input type="range" min={0} max={100} value={vol} onChange={e => onVol(+e.target.value)} aria-label="Громкость" />
    </div>
  );
}

/** «С наступающим!» с отсчётом до полуночи 1 января по Киеву; после праздника — поздравление без отсчёта. */
export function NyBanner() {
  const [left, setLeft] = useState<string | null>(null);
  const [after, setAfter] = useState(false);
  useEffect(() => {
    const ny = Date.UTC(2026, 11, 31, 22, 0, 0); // 00:00 1 января 2027 по Киеву
    const p = (n: number) => String(n).padStart(2, "0");
    const tick = () => {
      let s = Math.floor((ny - Date.now()) / 1000);
      if (s <= 0) { setAfter(true); setLeft(null); return; }
      const d = Math.floor(s / 86400); s %= 86400;
      setLeft(`${d > 0 ? `${d} дн ` : ""}${p(Math.floor(s / 3600))}:${p(Math.floor(s % 3600 / 60))}:${p(s % 60)}`);
    };
    tick(); const t = setInterval(tick, 1000); return () => clearInterval(t);
  }, []);
  return (
    <section className="nybanner">
      <div><b>{after ? "С Новым 2027 годом!" : "С наступающим 2027!"}</b><span>Пусть каждая сделка будет по ТС, а стоп — на месте.</span></div>
      {left && <div className="nycnt" title="До Нового года по Киеву">{left}</div>}
    </section>
  );
}
