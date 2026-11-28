import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import Cone from './Cone.jsx';
import Drip from './Drip.jsx';
import { FLAVORS, STOPS } from '../flavors.js';
import { scrollToTarget, setStage } from '../lenis.js';
import { inkNav } from '../nav.js';

const stageScene = import('../three/stageScene.js'); // start the download before React does anything
stageScene.catch(() => {});

const LAST = STOPS.length - 1;
const HEAT = ['Add chilli', 'More chilli', 'Even more', 'You were warned'];

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (t) => t * t * (3 - 2 * t);
const isTall = () => window.innerWidth / window.innerHeight < 0.9 || (window.innerWidth <= 820 && window.innerHeight > 520);

export default function Stage({ reduced }) {
  const stage = useRef(null);
  const canvas = useRef(null);
  const layers = useRef([]);
  const words = useRef([]);
  const copies = useRef([]);
  const picker = useRef(null);
  const ctl = useRef(null);
  const api = useRef(null);
  const [current, setCurrent] = useState(0);
  const [thumbs, setThumbs] = useState([]);
  const [no3d, setNo3d] = useState(false);
  const [heat, setHeat] = useState(0);
  const [tall, setTall] = useState(isTall);

  useEffect(() => {
    let alive = true;
    let w = 1;
    let h = 1;
    let fit = [];
    let t = 0; // where the carousel is, in stops; fractions are mid-swipe
    let v = 0;
    let target = 0;
    let jump = null; // { a, b, f }: straight from one stop to a far one, skipping those between
    let held = null; // { t0, x0 }: a finger or mouse is dragging the carousel
    let speed = 0;
    let shown = -1;
    let ink = '';
    let last = '';

    const measure = () => {
      w = stage.current.clientWidth;
      h = stage.current.clientHeight;
      const tops = copies.current.map((el) => el.parentElement.offsetTop + el.offsetTop - 12);
      const pen = document.createElement('canvas').getContext('2d');
      pen.font = '100px Shrikhand';
      const font = pen.measureText('x');
      const under = 0.43 - (font.fontBoundingBoxAscent - font.fontBoundingBoxDescent) / 200; // line bottom to baseline, in em
      let roof = h;
      words.current.forEach((el, i) => {
        const lines = el.childElementCount * 0.86;
        el.style.fontSize = '100px';
        let size = Math.min(((w * (tall ? 0.9 : 0.93)) / el.offsetWidth) * 100, (h * (tall ? 0.36 : h < 520 ? 0.5 : 0.6)) / (el.childElementCount * 0.86));
        // beside the copy, the word's baseline has to stay above it
        if (!tall) size = Math.min(size, (tops[i] - 64) / (lines - under));
        layers.current[i].style.paddingBottom = tall || h <= 520 ? '' : `${Math.max(h * 0.1, h + lines * size - 2 * (tops[i] + under * size))}px`;
        el.style.fontSize = `${size}px`;
        roof = Math.min(roof, 92 + el.offsetHeight * 0.5);
      });
      fit = [w, h, tall, tops, roof];
      api.current?.resize(...fit);
      last = '';
    };

    // Stop a sliding out and stop b sliding in from side dir (1: from the right); f is how far along.
    const draw = (a, b, f, dir) => {
      const key = `${a}|${b}|${f.toFixed(4)}|${speed.toFixed(2)}`;
      if (key === last) return;
      last = key;
      const smear = clamp(Math.abs(speed) / 4, 0, 1);
      STOPS.forEach((_, i) => {
        const layer = layers.current[i];
        const x = i === a ? -dir * f : i === b ? dir * (1 - f) : 2;
        const vis = Math.abs(x) < 1;
        layer.style.visibility = vis ? 'visible' : 'hidden';
        if (vis) {
          layer.style.transform = `translate3d(${x * 100}%,0,0)`;
          // the word travels further than its colour and stretches with speed: the whip
          words.current[i].style.transform = `translate3d(${x * 45}vw,0,0) skewX(${-Math.sign(speed) * smear * 12}deg) scaleX(${1 + smear * 0.25})`;
        }
        const near = i === a ? clamp(1 - f * 3) : i === b ? clamp(1 - (1 - f) * 3) : 0;
        const c = copies.current[i];
        c.style.opacity = near;
        c.style.transform = `translate3d(${x * 120}px,0,0)`;
        c.style.visibility = near > 0.02 ? 'visible' : 'hidden';
      });
      const n = f < 0.5 ? a : b;
      if (n !== shown) {
        shown = n;
        setCurrent(n);
        if (n !== LAST) setHeat(0);
      }
      if (ink !== STOPS[n].ink) {
        ink = STOPS[n].ink;
        inkNav(ink);
        picker.current.style.setProperty('--ink', ink);
      }
    };
    const state = () => {
      if (jump) return [jump.a, jump.b, smooth(jump.f), jump.b > jump.a ? 1 : -1];
      const a = Math.min(LAST - 1, Math.floor(t));
      return [a, a + 1, t - a, 1];
    };

    const go = (i) => {
      i = clamp(Math.round(i), 0, LAST);
      if (reduced) {
        t = target = i;
        jump = null;
        return;
      }
      const from = jump ? jump.b : Math.round(t);
      // next door: just slide; further: go straight there
      if (Math.abs(i - t) <= 1 && !jump) target = i;
      else if (i !== from) {
        jump = { a: from, b: i, f: 0 };
        t = target = i;
        v = 0;
      }
    };

    const tick = (time, ms) => {
      if (stage.current.getBoundingClientRect().bottom < 1) {
        // out of sight: skip the animation and be ready on the way back
        jump = null;
        t = target;
        v = 0;
        return;
      }
      const dt = Math.min(0.05, ms / 1000);
      const before = jump ? jump.a + (jump.b - jump.a) * smooth(jump.f) : t;
      if (jump) {
        jump.f += dt / 0.95;
        if (jump.f >= 1) jump = null;
      } else if (!held) {
        // a critically damped spring: quick off the mark, settles without a wobble
        v += ((target - t) * 70 - v * 16.7) * dt;
        t += v * dt;
        if (Math.abs(target - t) < 0.0005 && Math.abs(v) < 0.01) {
          t = target;
          v = 0;
        }
      }
      const now = jump ? jump.a + (jump.b - jump.a) * smooth(jump.f) : t;
      speed += ((now - before) / Math.max(dt, 0.001) - speed) * Math.min(1, dt * 14);
      const [a, b, f, dir] = state();
      draw(a, b, f, dir);
      api.current?.frame(a, b, f, dir, dt);
    };
    gsap.ticker.add(tick);
    measure();
    draw(0, 1, 0, 1);

    stageScene
      .then(({ createStage }) => alive && createStage(canvas.current, { small: window.innerWidth <= 820, reduced }))
      .then((made) => {
        if (!alive) return made && made.dispose();
        api.current = made;
        api.current.resize(...fit);
        setThumbs(made.thumbs(FLAVORS.map((_, i) => i + 1)));
      })
      .catch(() => alive && setNo3d(true));

    // Drag or swipe the carousel along; let go and it springs to the nearest flavour, or the next one if flicked.
    const grab = (x) => {
      if (jump) {
        t = target = jump.b;
        jump = null;
      }
      held = { t0: t, x0: x, x, at: performance.now(), vx: 0 };
    };
    const drag = (x) => {
      if (!held) return false;
      const now = performance.now();
      held.vx = (x - held.x) / Math.max(1, now - held.at);
      held.x = x;
      held.at = now;
      const raw = held.t0 - (x - held.x0) / (w * 0.75);
      t = raw < 0 ? raw * 0.3 : raw > LAST ? LAST + (raw - LAST) * 0.3 : raw; // rubber band past the ends
      return Math.abs(x - held.x0) > 6;
    };
    const drop = () => {
      if (!held) return false;
      const fling = -held.vx * 1.6; // px per ms, as stops
      const moved = Math.abs(held.x - held.x0) > 6;
      target = clamp(Math.round(clamp(t + fling * 0.5, held.t0 - 1, held.t0 + 1)), 0, LAST);
      v = fling * 3;
      held = null;
      return moved;
    };

    setStage({ go });
    ctl.current = { go, grab, drag, drop, at: () => (jump ? jump.b : target) };

    // Trackpads: a sideways two-finger swipe turns the carousel.
    let wheelLock = 0;
    const wheel = (e) => {
      if (Math.abs(e.deltaX) < Math.abs(e.deltaY) * 1.5 || Math.abs(e.deltaX) < 12) return;
      e.preventDefault();
      if (performance.now() < wheelLock) return;
      wheelLock = performance.now() + 520;
      go(ctl.current.at() + Math.sign(e.deltaX));
    };
    const keys = (e) => {
      if (!/^Arrow(Left|Right)$/.test(e.key) || e.target.closest('input,textarea')) return;
      const r = stage.current.getBoundingClientRect();
      if (r.bottom < window.innerHeight * 0.5) return;
      go(ctl.current.at() + (e.key === 'ArrowRight' ? 1 : -1));
    };
    stage.current.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('keydown', keys);

    const ro = new ResizeObserver(() => {
      setTall(isTall());
      measure();
    });
    ro.observe(stage.current);
    document.fonts?.ready.then(() => alive && measure());

    const move = (e) => api.current?.pointer((e.clientX / window.innerWidth) * 2 - 1, 1 - (e.clientY / window.innerHeight) * 2);
    window.addEventListener('pointermove', move, { passive: true });
    const el = stage.current;
    return () => {
      alive = false;
      ro.disconnect();
      gsap.ticker.remove(tick);
      el.removeEventListener('wheel', wheel);
      window.removeEventListener('keydown', keys);
      window.removeEventListener('pointermove', move);
      api.current?.dispose();
      api.current = null;
    };
  }, [reduced, tall]);

  // Tap the cone to squish it; drag anywhere to swipe.
  const press = useRef(null);
  const down = (e) => {
    if (e.target.closest('a,button') || e.button > 0) return;
    press.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    ctl.current.grab(e.clientX);
  };
  const move = (e) => {
    if (!press.current) return;
    if (ctl.current.drag(e.clientX) && e.pointerType === 'mouse' && !stage.current.hasPointerCapture(e.pointerId)) stage.current.setPointerCapture(e.pointerId);
  };
  const up = (e) => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    const moved = ctl.current.drop();
    if (!moved && Math.abs(e.clientY - p.y) < 6) api.current?.poke();
  };
  const cancel = () => {
    press.current = null;
    ctl.current.drop();
  };

  return (
    <section id="top" className="hero" aria-label="Jolly Ice creams and its five flavours">
      <div
        ref={stage}
        className="stage"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        aria-roledescription="carousel"
      >
        {STOPS.map((s, i) => {
          const Tag = i === 0 ? 'h1' : 'h2';
          const lines = tall && s.id === 'strawberry' ? ['Straw', 'berry'] : s.lines;
          return (
            <div key={s.id} ref={(el) => (layers.current[i] = el)} className="flood" style={{ background: s.bg, color: s.word }} aria-hidden={current !== i}>
              <Tag ref={(el) => (words.current[i] = el)} className={`word${i ? ' word--tone' : ''}`} aria-label={i === 0 ? 'Jolly Ice creams' : FLAVORS[i - 1].name}>
                {lines.map((line) => (
                  <span key={line} aria-hidden="true">
                    {line}
                  </span>
                ))}
              </Tag>
            </div>
          );
        })}

        <canvas ref={canvas} className="stage-canvas" aria-hidden="true" />
        {no3d && <Cone flavor={FLAVORS[STOPS[current].flavor]} className="stage-flat" />}

        <div className="stage-copy" aria-live="polite">
          {STOPS.map((s, i) => {
            const f = FLAVORS[i - 1];
            return (
              <div key={s.id} ref={(el) => (copies.current[i] = el)} className="copy" style={{ color: s.ink }} aria-hidden={current !== i}>
                <p className="copy-tag">{f ? f.tagline : 'Ice creams for Bangalore and Salem'}</p>
                <p className="copy-body">{f ? f.body : 'Five flavours, from the vanilla you grew up with to a guava scoop with a kick of chilli.'}</p>
                {f && <p className="copy-pair">Best with {f.pairs}.</p>}
                {f?.id === 'guava' && (
                  <button
                    type="button"
                    className="btn btn--chilli"
                    tabIndex={current === i ? 0 : -1}
                    onClick={() => {
                      api.current?.chilli();
                      setHeat((n) => n + 1);
                    }}
                  >
                    {HEAT[Math.min(heat, HEAT.length - 1)]}
                  </button>
                )}
                {!f && (
                  <div className="copy-cta">
                    <button type="button" className="btn btn--ink" tabIndex={current === i ? 0 : -1} onClick={() => ctl.current.go(1)}>
                      Meet the flavours
                    </button>
                    <button type="button" className="btn btn--text" tabIndex={current === i ? 0 : -1} onClick={() => scrollToTarget('#build')}>
                      Build a cone
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <nav ref={picker} className="picker" aria-label="Flavours">
          <p className="picker-now" aria-hidden="true">
            {current ? `${current} of 5: ${FLAVORS[current - 1].name}` : 'Swipe or tap a flavour'}
          </p>
          <div className="picker-row">
            {FLAVORS.map((f, i) => (
              <button
                key={f.id}
                type="button"
                className="picker-item"
                style={{ '--c': STOPS[i + 1].bg }}
                aria-label={f.name}
                aria-current={current === i + 1 ? 'true' : undefined}
                onClick={() => ctl.current.go(i + 1)}
              >
                {thumbs[i] ? <img src={thumbs[i]} alt="" /> : <span className="picker-dot" style={{ background: f.col }} />}
              </button>
            ))}
          </div>
        </nav>
      </div>
      <Drip color={STOPS[current].bg} seed={2} />
    </section>
  );
}
