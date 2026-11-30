// Demo autopilot for recording the CobroFlow video (local only, never deployed). It drives the real app
// with a visible cursor, one scene per ?scene=... URL. Every AI answer is real; nothing is mocked.
(() => {
  const scene = new URLSearchParams(location.search).get('scene') || '';
  if (!scene) return;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s) => document.querySelector(s);
  const byText = (sel, text) => [...document.querySelectorAll(sel)].find((e) => e.textContent.trim().includes(text));
  async function waitFor(fn, timeout = 240000) {
    const end = performance.now() + timeout;
    while (performance.now() < end) { const v = fn(); if (v) return v; await sleep(200); }
    throw new Error('timeout');
  }
  const set = (el, st) => Object.assign(el.style, st);
  const cur = document.createElement('div');
  cur.innerHTML = '<svg viewBox="0 0 24 24" width="30" height="30"><path d="M4 2l16 9-7 1.6L9.6 20z" fill="#fff" stroke="#0b1b33" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  set(cur, { position: 'fixed', left: '0', top: '0', zIndex: '99999', pointerEvents: 'none', transition: 'transform .7s cubic-bezier(.3,.8,.3,1)', filter: 'drop-shadow(0 3px 6px rgba(0,0,0,.45))' });
  let cx = innerWidth * 0.62, cy = innerHeight * 0.7;
  const place = () => { cur.style.transform = `translate(${cx}px,${cy}px)`; };
  async function moveTo(el) {
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    await sleep(700);
    const r = el.getBoundingClientRect();
    cx = r.left + Math.min(r.width * 0.5, 90); cy = r.top + r.height * 0.55; place();
    await sleep(800);
  }
  async function click(el, pause = 600) {
    await moveTo(el);
    const rp = document.createElement('div');
    set(rp, { position: 'fixed', left: `${cx - 4}px`, top: `${cy - 4}px`, width: '16px', height: '16px', borderRadius: '50%', border: '3px solid #CE1126', zIndex: '99998', pointerEvents: 'none' });
    document.body.append(rp);
    rp.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(4)', opacity: 0 }], { duration: 600 }).onfinish = () => rp.remove();
    el.click();
    await sleep(pause);
  }
  const inSheet = (sel) => $('#sheet').querySelector(sel);
  async function sheetScroll(el, wait = 1400) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); await sleep(wait); }

  const scenes = {
    // Gemini Nano on this laptop: understand a customer reply entirely on the device, then the Inspector proves it.
    async nano() {
      await waitFor(() => $('#seed') || $('.money-card'), 60000);
      await sleep(1200);
      const seed = $('#seed');
      if (seed) { await click(seed, 500); }
      await waitFor(() => $('.money-card'));
      await sleep(2500);
      await click($('#mode-seg [data-mode=private]'), 1500);
      await click($('.nav [data-view=today]'), 1500);
      await click(await waitFor(() => byText('.acct', 'Pedro')), 1500);
      await click(inSheet('#reply-example'), 900);
      await click(inSheet('#reply-go'), 300);
      await waitFor(() => inSheet('#apply-reply') || inSheet('#reply-out .note'), 300000);
      await sleep(400);
      await sheetScroll(inSheet('#reply-out'), 6500);
      $('#sheet').close();
      await sleep(800);
      await click($('.nav [data-view=inspector]'), 1500);
      await sleep(2500);
      const log = $('.log-item');
      if (log) { log.scrollIntoView({ block: 'center', behavior: 'smooth' }); await sleep(5000); }
      document.title = 'CobroFlow demo done';
    },
  };

  window.addEventListener('load', async () => {
    document.body.append(cur); place();
    const fn = scenes[scene];
    if (fn) { try { await fn(); } catch (e) { document.title = `demo error: ${e.message}`; } }
  });
})();
