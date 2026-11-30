// CobroFlow demo timeline. window.render(t) draws the frame at time t (seconds) and resolves once every video is seeked.
// Deterministic: the renderer screenshots each frame at 30 fps. Footage is real app recordings (px/*.mp4).
(() => {
  const $ = (id) => document.getElementById(id);
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const p = (t, a, b) => clamp((t - a) / (b - a));
  const E = {
    out: (x) => 1 - Math.pow(1 - x, 3),
    inOut: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
    back: (x) => { const c1 = 1.5, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); },
  };
  const lerp = (a, b, x) => a + (b - a) * x;
  const set = (el, st) => { if (typeof el === 'string') el = $(el); if (el) Object.assign(el.style, st); };
  const rise = (el, t, a, d = 0.7, dy = 40) => { const x = E.out(p(t, a, a + d)); set(el, { opacity: x, transform: `translateY(${(1 - x) * dy}px)` }); return x; };
  const pop = (el, t, a) => { const x = E.back(p(t, a, a + 0.6)); set(el, { opacity: p(t, a, a + 0.25), transform: `scale(${0.6 + 0.4 * x})` }); };
  const pending = [];
  const seek = (id, time) => {
    const v = $(id); if (!v) return;
    const target = Math.max(0, Math.min(time, (v.duration || 1e9) - 0.04));
    if (Math.abs(v.currentTime - target) < 0.001 && v.readyState >= 2) return;
    pending.push(new Promise((res) => { const done = () => { v.removeEventListener('seeked', done); res(); }; v.addEventListener('seeked', done); v.currentTime = target; setTimeout(res, 4000); }));
  };
  // piecewise map: [[t0, src0], [t1, src1], ...] → linear inside each segment, holds outside
  const map = (lt, pts) => {
    if (lt <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) {
      const [ta, sa] = pts[i - 1]; const [tb, sb] = pts[i];
      if (lt <= tb) return tb === ta ? sb : lerp(sa, sb, (lt - ta) / (tb - ta));
    }
    return pts[pts.length - 1][1];
  };

  // narration start times (seconds) — clip lengths are in script.json / voice/*.mp3
  const V = { v1: 0.8, v2: 14.3, v3: 26.7, v4: 41.7, v5: 52.4, v6: 68.1, v7: 92.8, v8: 106.2, v9: 121.9, v10: 140.3, v11: 162.3 };
  const S = {
    s1: [0, 14.2], s2: [13.8, 26.6], s3: [26.2, 41.6], s4: [41.2, 52.3], s5: [51.9, 68.0], s6: [67.6, 92.7],
    s7: [92.3, 106.1], s8: [105.7, 121.8], s9: [121.4, 140.2], s10: [139.8, 162.2], s11: [161.8, 180],
  };
  const FADE = 0.5;

  const scenes = {
    s1(t) {
      rise('s1k', t, 0.3); rise('s1t', t, 0.6, 0.9, 50);
      rise('s1c', t, 2.0, 0.8, 50); rise('st1', t, 6.0, 0.8, 60); rise('st2', t, 8.6, 0.8, 60);
      $('n1').textContent = Math.round(809 * E.out(p(t, 6.1, 7.6)));
      $('n2').textContent = Math.round(652 * E.out(p(t, 8.7, 10.2)));
      set('s1', { transform: `scale(${1 + 0.04 * E.inOut(p(t, 12.6, 14.2))})` });
    },
    s2(t) {
      const a = V.v2;
      ['b1', 'b2', 'b3'].forEach((id, i) => rise(id, t, a + 0.4 + i * 2.6, 0.7, 50));
      rise('b4', t, a + 8.2, 0.8, 50);
    },
    s3(t) {
      const a = S.s3[0];
      const l = E.back(p(t, a + 0.3, a + 1.0)); set('s3logo', { opacity: p(t, a + 0.3, a + 0.6), transform: `scale(${0.6 + 0.4 * l})` });
      rise('s3t', t, a + 1.0, 0.7, 24);
      const b = E.out(p(t, a + 1.4, a + 2.3)); set('s3b', { opacity: b, transform: `translateX(${(1 - b) * -120}px)` });
      const ph = E.out(p(t, a + 1.7, a + 2.6)); set('s3p', { opacity: ph, transform: `translateX(${(1 - ph) * 120}px) rotate(${(1 - ph) * 4}deg)` });
            document.querySelectorAll('#s3src .chip').forEach((c, i) => pop(c, t, a + 1.6 + i * 0.5));
      seek('v3b', map(t - a, [[0, 1], [15, 8]]));
      seek('v3p', map(t - a, [[0, 1.5], [15, 9]]));
    },
    s4(t) {
      const a = S.s4[0];
      const z = E.inOut(p(t, a, a + 1.2));
      set('s4p', { transform: `translateY(${lerp(40, 0, z)}px) scale(${lerp(0.9, 1.0, z)})` });
      seek('v4p', 1.5);
      rise('s4t', t, a + 0.4, 0.7, 30);
      document.querySelectorAll('#s4chips .chip').forEach((c, i) => pop(c, t, a + 1.0 + i * 0.5));
      rise('s4money', t, a + 5.8, 0.7, 30);
      const k = ((t - (a + 6.4)) % 1.4) / 1.4; set('r4', { opacity: t > a + 6.4 ? (1 - k) : 0, transform: `scale(${0.7 + 0.8 * k})`, width: '300px', height: '150px', margin: '-75px 0 0 -150px', borderRadius: '30px', left: '1375px', top: '300px' });
    },
    s5(t) {
      const a = S.s5[0], lt = t - a;
      const ph = E.out(p(t, a, a + 0.9)); set('s5p', { opacity: ph, transform: `translateY(${(1 - ph) * 80}px)` });
      seek('v5p', map(lt, [[0, 10], [16, 26.5]]));
      rise(document.querySelector('#s5side .h'), t, a + 0.4, 0.7, 30);
      const steps = [['p51', 2.0], ['p52', 7.6], ['p53', 10.6]];
      steps.forEach(([id, s]) => rise(id, t, a + s, 0.6, 24));
      const on = steps.reduce((acc, s, i) => (lt >= s[1] ? i : acc), 0);
      steps.forEach(([id], i) => $(id).classList.toggle('on', i === on));
    },
    s6(t) {
      const a = S.s6[0], lt = t - a;
      const ph = E.out(p(t, a, a + 0.9)); set('s6p', { opacity: ph, transform: `translateX(${(1 - ph) * -90}px)` });
      seek('v6p', map(lt, [[0, 8.5], [4, 11.5], [8, 16.5], [16, 21], [25, 29]]));
      set('v6p', { transform: `translateY(${-30 * E.inOut(p(lt, 16, 20))}px)` });
      rise(document.querySelector('#s6side .kicker'), t, a + 0.4); rise(document.querySelector('#s6side .h'), t, a + 0.6, 0.8, 30);
      rise('s6code', t, a + 8.5, 0.8, 30);
      document.querySelectorAll('#s6badges .badge').forEach((b, i) => pop(b, t, a + [7.2, 14.5, 18.0][i]));
    },
    s7(t) {
      const a = S.s7[0], lt = t - a;
      const ph = E.out(p(t, a, a + 0.9)); set('s7p', { opacity: ph, transform: `translateY(${(1 - ph) * 80}px)` });
      seek('v7p', map(lt, [[0, 1.5], [2.5, 5], [4.5, 13], [13.8, 25]]));
      rise('s7b', t, a + 0.4, 0.8, 40);
      [['p71', 5.0], ['p72', 7.0], ['p73', 11.0]].forEach(([id, s]) => rise(id, t, a + s, 0.6, 24));
    },
    s8(t) {
      const a = S.s8[0], lt = t - a;
      const ph = E.out(p(t, a, a + 0.9)); set('s8p', { opacity: ph, transform: `translateX(${(1 - ph) * -90}px)` });
      seek('v8p', map(lt, [[0, 1.5], [2.5, 4.5], [5, 9], [8, 16], [16, 23.5]]));
      rise(document.querySelector('#s8side .kicker'), t, a + 0.4); rise(document.querySelector('#s8side .h'), t, a + 0.6, 0.8, 30);
      rise('p81', t, a + 3.0, 0.6, 24); rise('p82', t, a + 5.4, 0.6, 24);
      document.querySelectorAll('#s8badges .badge').forEach((b, i) => pop(b, t, a + [8.4, 11.6][i]));
    },
    s9(t) {
      const a = S.s9[0], lt = t - a;
      const b = E.out(p(t, a, a + 0.8)); set('s9b', { opacity: b, transform: `scale(${0.96 + 0.04 * b})` });
      // dashboard → private mode → open Pedro → (Nano thinking, 4× faster) → result → Inspector
      seek('v9', map(lt, [[0, 6], [2.5, 11.5], [4.5, 15], [6, 18], [10, 34], [14.5, 40.5], [14.5, 46], [18.8, 58]]));
      const x = lt < 4 ? 0 : lt < 14.5 ? -205 * E.inOut(p(lt, 4, 4.8)) : -205 * (1 - E.inOut(p(lt, 14.5, 15.2)));
      set('v9', { width: '1505px', transform: `translateX(${x}px)` });
      set('s9speed', { opacity: Math.min(p(lt, 6, 6.3), 1 - p(lt, 9.7, 10)) });
      rise(document.querySelector('#s9side .kicker'), t, a + 0.6); rise(document.querySelector('#s9side .h'), t, a + 0.8, 0.8, 30);
      rise('p91', t, a + 2.4, 0.6, 20); rise('p92', t, a + 9.8, 0.6, 20); rise('p93', t, a + 14.6, 0.6, 20);
      pop('s9badge', t, a + 15.6);
    },
    s10(t) {
      const a = S.s10[0], lt = t - a;
      rise('s10k', t, a + 0.2); rise('s10t', t, a + 0.4, 0.8, 30);
      rise('s10code', t, a + 1.2, 0.8, 40); rise('s10kt', t, a + 4.0, 0.8, 40);
      const win = (id, s, e) => { const i = E.out(p(lt, s, s + 0.7)); const o = e ? 1 - E.inOut(p(lt, e - 0.5, e)) : 1; set(id, { opacity: Math.min(i, o), transform: `translateY(${(1 - i) * 60}px)` }); };
      win('s10b1', 1.6, 7.2); win('s10b2', 6.8, 12.2); win('s10b3', 11.8, 16.8); win('s10b4', 16.4, 0);
      seek('v10a', 11); seek('v10b', 11); seek('v10c', 11); seek('v10d', 11);
      [['bg1', 2.4], ['bg2', 7.6], ['bg3', 12.4], ['bg4', 17.0]].forEach(([id, s]) => pop(id, t, a + s));
    },
    s11(t) {
      const a = S.s11[0];
      const d = E.out(p(t, a, a + 1.0));
      seek('v11a', 4); seek('v11b', 9);
      const g = E.inOut(p(t, a + 3.4, a + 4.6));
      set('s11b', { opacity: d * (1 - g), transform: `translateX(${-(1 - d) * 80 - g * 400}px) scale(${1 - 0.15 * g})` });
      set('s11p', { opacity: d * (1 - g), transform: `translateX(${(1 - d) * 80 + g * 400}px) scale(${1 - 0.15 * g})` });
      const e = E.out(p(t, a + 4.2, a + 5.2)); set('s11end', { opacity: e, transform: `translateY(${(1 - e) * 40}px)` });
    },
  };

  // ---------------- captions (split from the narration, timed by length) ----------------
  const VO = [
    [V.v1, 13.01, 'This is Rafael. He sells building materials on credit in Santiago, in the Dominican Republic. | This morning, his customers owe him eight hundred thousand pesos, | and more than half of it is overdue.'],
    [V.v2, 11.89, 'Some promised to pay on Friday. Some stopped answering. | One sent a transfer screenshot that nobody checked. | Rafael is busy running the store, so the money just sits there.'],
    [V.v3, 14.52, 'Meet CobroFlow: an AI employee with one job, getting the business paid. | It works with the records Rafael already has, | an Excel export or a photo of his credit notebook, on his Android phone and in Chrome.'],
    [V.v4, 9.72, 'It is built for the hardware stores, distributors and workshops that sell on credit, | and the first thing it shows is not AI. It is money recovered.'],
    [V.v5, 15.23, 'Every morning, CobroFlow ranks who to contact first: | how much they owe, how late, broken promises, silence. | Disputes are cleared up, not chased, | and a customer who opted out gets a call, never a message.'],
    [V.v6, 24.19, 'Rafael opens Pedro Construcción: eighty-five thousand pesos, twenty days late. | One tap drafts a respectful WhatsApp in Spanish. | This phone has no Gemini Nano, so Gemini in the cloud writes it, | but only after names and phone numbers are replaced on the phone. | The real names come back locally, | and a final check confirms the exact amount and no threats.'],
    [V.v7, 12.93, "Pedro answers: I'm getting paid tomorrow, on Friday I'll transfer. | CobroFlow reads a promise to pay, | and the date, December fourth, is computed by rules, never guessed by the model."],
    [V.v8, 15.15, 'Then a payment screenshot arrives. | CobroFlow reads it and checks it against every invoice. | This reference was already used for another payment. Suspicious. | Money is never marked as received until Rafael sees it in his bank.'],
    [V.v9, 17.79, 'On a laptop with Gemini Nano, the same work runs in Chrome, on the device. | The reply is understood locally, | and the Hybrid Inspector proves it: Gemini Nano, zero bytes sent. | Every AI call shows where it ran, why, and exactly what left the device.'],
    [V.v10, 21.39, 'Under the hood is Firebase AI Logic. | One model definition carries both engines, | Gemini Nano on the device and Gemini in the cloud, with the same JSON schema. | App Check protects every call, | Remote Config tunes models and quiet hours live, | and Firestore keeps each business\'s data private and offline.'],
    [V.v11, 13.09, "CobroFlow. The device first, the cloud only when it helps, | and never with your customers' names. | Stop chasing payments. Start collecting money, at petiht.com/cobroflow."],
  ];
  const CUES = [];
  VO.forEach(([start, dur, text]) => {
    const parts = text.split('|').map((s) => s.trim());
    const total = parts.reduce((n, s) => n + s.length, 0);
    let at = start;
    parts.forEach((s) => { const d = (dur * s.length) / total; CUES.push([at, at + d, s]); at += d; });
  });
  window.CUES = CUES;
  window.V = V;

  const CH = [[0, 51.9], [51.9, 139.8], [139.8, 161.8], [161.8, 180]];

  window.render = async (t) => {
    pending.length = 0;
    for (const [id, [a, b]] of Object.entries(S)) {
      const el = $(id);
      const vis = t >= a && t <= b;
      if (!vis) { el.style.opacity = 0; el.style.visibility = 'hidden'; continue; }
      el.style.visibility = 'visible';
      el.style.opacity = a === 0 ? Math.min(1, 1 - p(t, b - FADE, b)) : Math.min(p(t, a, a + FADE), 1 - p(t, b - FADE, b));
      scenes[id](t);
    }
    const cue = CUES.find(([a, b]) => t >= a && t < b);
    const cap = $('cap');
    if (cue) { cap.textContent = cue[2]; cap.style.opacity = Math.min(1, p(t, cue[0], cue[0] + 0.15), 1 - p(t, cue[1] - 0.1, cue[1])); } else cap.style.opacity = 0;
    set('chapters', { opacity: clamp(p(t, 1.5, 2.3)) * (1 - p(t, 166, 166.8)) });
    document.querySelectorAll('#chapters .tr i').forEach((bar, i) => { bar.style.width = `${p(t, CH[i][0], CH[i][1]) * 100}%`; });
    set('fade', { opacity: p(t, 178.4, 180) });
    await Promise.all(pending);
    return true;
  };
  window.ready = async () => {
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('video')].map((v) => (v.readyState >= 1 ? 0 : new Promise((r) => { v.addEventListener('loadedmetadata', r, { once: true }); setTimeout(r, 8000); }))));
    return true;
  };
})();
