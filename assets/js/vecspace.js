// About-section background: graph-based ANN search.
// Points live on a proximity graph that covers the whole section. A beam search
// starts at a fixed entry point and greedily expands toward the query vector.
(() => {
  const stage = document.querySelector('.hero');
  const canvas = document.getElementById('vecspace');
  if (!stage || !canvas || !canvas.getContext) return;

  const ctx = canvas.getContext('2d');
  const column = stage.querySelector('.container');
  const heroTop = stage.querySelector('.hero-stage');
  const ui = stage.querySelector('.vec-ui');
  const readout = document.getElementById('vec-readout');
  const buttons = [...stage.querySelectorAll('.vec-filter')];
  const steppers = [...stage.querySelectorAll('.vec-step')];
  const outL = document.getElementById('vec-L');
  const outK = document.getElementById('vec-K');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const darkScheme = matchMedia('(prefers-color-scheme: dark)');

  let K = 5;              // results returned (user adjustable, K <= L)
  let L = 10;             // beam width (user adjustable)
  const L_MAX = 32, K_MAX = 16;
  const M = 4;            // nearest-neighbor links per node
  const HOLD_MS = 2200;   // pause on the finished result
  const SIDE_MIN = 220;   // a side margin narrower than this is not used for auto queries
  const NAMES = ['text', 'image', 'audio'];

  let W = 0, H = 0, P = [], adj = [], edges = [], entry = 0, filter = -1, colors = {};
  let colL = 0, colR = 0; // text column, in canvas px
  let topH = 0;           // height of the headline area, in canvas px
  const q = { x: 0.8, y: 0.3 };
  const target = { x: 0.8, y: 0.3 };

  let trace = null, shown = 0, stepMs = 80;
  let mode = 'auto', phase = 'move';
  let lastStep = 0, holdUntil = 0, lockUntil = 0, lastPointer = -1e9;
  let raf = 0, visible = true, lastT = 0, built = false;

  ui.hidden = false;

  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const gauss = () => {
    let u = 0, v = 0;
    while (!u) u = rnd();
    while (!v) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const narrow = () => W < 700;

  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    colors = { cat: [v('--c0'), v('--c1'), v('--c2')], accent: v('--accent'), muted: v('--text-muted'), bg: v('--bg'), text: v('--text') };
  }

  // Dim the canvas behind the text column and fade it out at the bottom.
  function updateMask() {
    const r = stage.getBoundingClientRect();
    const c = column.getBoundingClientRect();
    colL = c.left - r.left + 24;
    colR = c.right - r.left - 24;
    topH = heroTop.offsetHeight;
    const dim = narrow() ? 'rgba(0,0,0,.38)' : 'rgba(0,0,0,.3)';
    const h = `linear-gradient(90deg, #000 0px, #000 ${colL - 90}px, ${dim} ${colL}px, ${dim} ${colR}px, #000 ${colR + 90}px, #000 100%)`;
    const v = 'linear-gradient(180deg, #000 0%, #000 72%, transparent 100%)';
    canvas.style.webkitMaskImage = canvas.style.maskImage = `${h}, ${v}`;
    canvas.style.webkitMaskComposite = 'source-in';
    canvas.style.maskComposite = 'intersect';
  }

  // ---------- data + index ----------
  function build() {
    seed = 11;
    const area = W * H;
    const n = Math.round(narrow() ? clamp(area / 4200, 90, 220) : clamp(area / 3200, 260, 900));
    const clusters = Array.from({ length: Math.max(6, Math.round(n / 32)) }, (_, i) => ({
      x: 0.03 + rnd() * 0.94, y: 0.04 + rnd() * 0.88, s: 26 + rnd() * 46, c: i % 3,
    }));
    P = [];
    for (let i = 0; i < n; i++) {
      let x, y, c;
      if (rnd() < 0.28) {
        x = rnd(); y = rnd(); c = Math.floor(rnd() * 3);
      } else {
        const cl = clusters[Math.floor(rnd() * clusters.length)];
        x = cl.x + (gauss() * cl.s) / W;
        y = cl.y + (gauss() * cl.s * 1.2) / H;
        c = rnd() < 0.75 ? cl.c : Math.floor(rnd() * 3);
      }
      const bx = clamp(x, 0.005, 0.995) * W, by = clamp(y, 0.01, 0.99) * H;
      P.push({ bx, by, x: bx, y: by, c, ph: rnd() * Math.PI * 2, sp: 0.6 + rnd() * 0.8 });
    }

    // Entry point: in the right margin when there is room (so it is visible),
    // otherwise inside the headline area so the search stays off the body text.
    const right = W - colR;
    const ex = right > SIDE_MIN ? colR + right * 0.45 : W * 0.78;
    const ey = right > SIDE_MIN ? H * 0.28 : topH * 0.3;
    let best = 0, bd = Infinity;
    P.forEach((p, i) => { const d = (p.bx - ex) ** 2 + (p.by - ey) ** 2; if (d < bd) { bd = d; best = i; } });
    entry = best;

    // k-NN graph (both directions), then bridge components so every node is reachable.
    const d2 = (a, b) => (P[a].bx - P[b].bx) ** 2 + (P[a].by - P[b].by) ** 2;
    const sets = P.map(() => new Set());
    const link = (a, b) => { sets[a].add(b); sets[b].add(a); };
    const dist = new Float64Array(n);
    const idx = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) { dist[j] = j === i ? Infinity : d2(i, j); idx[j] = j; }
      idx.sort((a, b) => dist[a] - dist[b]);
      for (let k = 0; k < M; k++) link(i, idx[k]);
    }
    const comp = new Int32Array(n).fill(-1);
    let nc = 0;
    for (let s0 = 0; s0 < n; s0++) {
      if (comp[s0] >= 0) continue;
      const stack = [s0];
      comp[s0] = nc;
      while (stack.length) for (const v of sets[stack.pop()]) if (comp[v] < 0) { comp[v] = nc; stack.push(v); }
      nc++;
    }
    for (let left = nc - 1; left > 0; left--) {
      let bd2 = Infinity, ba = 0, bb = 0;
      for (let a = 0; a < n; a++) {
        if (comp[a] !== 0) continue;
        for (let b = 0; b < n; b++) {
          if (comp[b] === 0) continue;
          const d = d2(a, b);
          if (d < bd2) { bd2 = d; ba = a; bb = b; }
        }
      }
      link(ba, bb);
      const merged = comp[bb];
      for (let i = 0; i < n; i++) if (comp[i] === merged) comp[i] = 0;
    }
    adj = sets.map((st) => [...st]);
    edges = [];
    adj.forEach((list, i) => list.forEach((j) => { if (i < j) edges.push([i, j]); }));
    built = true;
  }

  // ---------- beam search (records every expansion) ----------
  function beamSearch(qx, qy) {
    const dist = (i) => (P[i].bx - qx) ** 2 + (P[i].by - qy) ** 2;
    const seen = new Map([[entry, { d: dist(entry), parent: -1 }]]);
    const expanded = new Set();
    let beam = [entry];
    const steps = [];
    let comps = 1;
    while (steps.length < 500) {
      const cur = beam.find((i) => !expanded.has(i));
      if (cur === undefined) break;
      expanded.add(cur);
      const found = [];
      for (const nb of adj[cur]) {
        if (seen.has(nb)) continue;
        seen.set(nb, { d: dist(nb), parent: cur });
        comps++;
        found.push(nb);
      }
      beam = [...beam, ...found].sort((a, b) => seen.get(a).d - seen.get(b).d).slice(0, L);
      steps.push({ cur, found, beam, comps });
    }
    // Results are the top-k of the final beam, so a narrow beam or a selective
    // filter can return fewer than k matches (as in real filtered ANN search).
    const results = beam.filter((i) => filter < 0 || P[i].c === filter).slice(0, K);
    const path = [];
    for (let i = results[0]; i !== undefined && i !== -1; i = seen.get(i).parent) path.push(i);
    return { steps, seen, results, path };
  }

  function search(animated) {
    trace = beamSearch(q.x * W, q.y * H);
    shown = animated && !reduceMotion.matches ? 0 : trace.steps.length;
    stepMs = clamp(5500 / Math.max(1, trace.steps.length), 45, 170); // whole replay takes ~5.5 s
    lastStep = performance.now();
  }

  // ---------- drawing ----------
  function dot(x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); }

  function draw(t) {
    if (!built) return;
    const still = reduceMotion.matches;
    for (const p of P) {
      const a = still ? 0 : t * 0.00025 * p.sp + p.ph;
      p.x = p.bx + Math.sin(a) * 5;
      p.y = p.by + Math.cos(a * 1.3) * 5;
    }
    const Q = { x: q.x * W, y: q.y * H };
    ctx.clearRect(0, 0, W, H);

    // graph
    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.muted;
    ctx.globalAlpha = 0.09;
    ctx.beginPath();
    for (const [i, j] of edges) { ctx.moveTo(P[i].x, P[i].y); ctx.lineTo(P[j].x, P[j].y); }
    ctx.stroke();

    // points, batched by color
    for (let c = 0; c < 3; c++) {
      ctx.globalAlpha = filter < 0 || filter === c ? 0.55 : 0.12;
      ctx.fillStyle = colors.cat[c];
      ctx.beginPath();
      for (const p of P) if (p.c === c) { ctx.moveTo(p.x + 2.1, p.y); ctx.arc(p.x, p.y, 2.1, 0, Math.PI * 2); }
      ctx.fill();
    }

    if (trace) {
      const done = shown >= trace.steps.length;
      // search tree: edges from each expanded node to what it discovered
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      for (let s = 0; s < shown; s++) {
        const a = P[trace.steps[s].cur];
        for (const nb of trace.steps[s].found) { ctx.moveTo(a.x, a.y); ctx.lineTo(P[nb].x, P[nb].y); }
      }
      ctx.stroke();

      // expanded nodes
      ctx.fillStyle = colors.accent;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      for (let s = 0; s < shown; s++) { const p = P[trace.steps[s].cur]; ctx.moveTo(p.x + 3, p.y); ctx.arc(p.x, p.y, 3, 0, Math.PI * 2); }
      ctx.fill();

      if (!done) {
        const beam = shown > 0 ? trace.steps[shown - 1].beam : [entry];
        ctx.strokeStyle = colors.accent;
        ctx.lineWidth = 1.2;
        ctx.globalAlpha = 0.55;
        for (const i of beam) { dot(P[i].x, P[i].y, 6); ctx.stroke(); }
        const next = P[trace.steps[shown].cur];
        ctx.globalAlpha = 0.9;
        ctx.lineWidth = 2;
        dot(next.x, next.y, 8);
        ctx.stroke();
      } else {
        // route from the entry point to the best result
        ctx.strokeStyle = colors.accent;
        ctx.lineWidth = 2.2;
        ctx.globalAlpha = 0.9;
        ctx.beginPath();
        trace.path.forEach((i, k) => (k ? ctx.lineTo(P[i].x, P[i].y) : ctx.moveTo(P[i].x, P[i].y)));
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.45;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        for (const i of trace.results) { ctx.moveTo(Q.x, Q.y); ctx.lineTo(P[i].x, P[i].y); }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        for (const i of trace.results) {
          ctx.fillStyle = colors.cat[P[i].c];
          dot(P[i].x, P[i].y, 4.6);
          ctx.fill();
          ctx.strokeStyle = colors.bg;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    }

    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';

    // entry point
    const E = P[entry];
    ctx.globalAlpha = 1;
    ctx.strokeStyle = colors.text;
    ctx.fillStyle = colors.bg;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(E.x, E.y - 7); ctx.lineTo(E.x + 7, E.y); ctx.lineTo(E.x, E.y + 7); ctx.lineTo(E.x - 7, E.y); ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = colors.muted;
    ctx.fillText('entry', E.x + 10, E.y - 8);

    // query
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 2;
    dot(Q.x, Q.y, 7);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(Q.x - 3, Q.y); ctx.lineTo(Q.x + 3, Q.y);
    ctx.moveTo(Q.x, Q.y - 3); ctx.lineTo(Q.x, Q.y + 3);
    ctx.stroke();
    ctx.fillStyle = colors.accent;
    ctx.fillText('query', Q.x + 10, Q.y + 16);

    if (trace) {
      const s = Math.min(shown, trace.steps.length);
      const comps = s ? trace.steps[s - 1].comps : 1;
      const f = filter < 0 ? 'any' : NAMES[filter];
      const found = s >= trace.steps.length ? ` · results ${trace.results.length}/${K}` : '';
      const text = `modality = ${f} · hops ${s} · distance computations ${comps}/${P.length}${found}`;
      if (readout.textContent !== text) readout.textContent = text;
    }
  }

  // ---------- loop ----------
  // Auto queries land in the side margins when they are wide enough, so the search
  // is visible without crossing the text; otherwise anywhere.
  function pickTarget() {
    const left = colL, right = W - colR;
    let x;
    if (Math.max(left, right) > SIDE_MIN) {
      const useLeft = left > SIDE_MIN && (right <= SIDE_MIN || Math.random() < left / (left + right));
      x = useLeft ? 30 + Math.random() * (left - 90) : colR + 60 + Math.random() * (right - 90);
      target.y = 0.08 + Math.random() * 0.62;
    } else {
      x = W * (0.1 + Math.random() * 0.8);
      target.y = ((0.08 + Math.random() * 0.8) * topH) / H;
    }
    target.x = x / W;
  }

  function frame(t) {
    lastT = t;
    if (!built) { raf = requestAnimationFrame(frame); return; }
    if (mode === 'hover' && t - lastPointer > 3000) { mode = 'auto'; phase = 'hold'; holdUntil = t + 400; }
    if (mode === 'auto') {
      if (phase === 'move') {
        q.x += (target.x - q.x) * 0.06;
        q.y += (target.y - q.y) * 0.06;
        if (Math.hypot((target.x - q.x) * W, (target.y - q.y) * H) < 1.5) {
          q.x = target.x; q.y = target.y;
          search(true);
          phase = 'search';
        }
      } else if (phase === 'search') {
        while (t - lastStep > stepMs && shown < trace.steps.length) { shown++; lastStep += stepMs; }
        if (shown >= trace.steps.length) { phase = 'hold'; holdUntil = t + HOLD_MS; }
      } else if (phase === 'hold' && t > holdUntil) {
        pickTarget();
        phase = 'move';
      }
    }
    draw(t);
    raf = requestAnimationFrame(frame);
  }

  function update() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (!built) return;
    if (reduceMotion.matches) { search(false); draw(0); return; }
    if (visible && !document.hidden) raf = requestAnimationFrame(frame);
  }

  let resizeTimer = 0;
  function resize() {
    const r = stage.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    updateMask();
    build();
    if (!trace) { pickTarget(); q.x = target.x; q.y = target.y; }
    search(false);
    draw(lastT);
  }

  // ---------- input ----------
  function toQuery(e) {
    const r = canvas.getBoundingClientRect();
    q.x = target.x = clamp((e.clientX - r.left) / r.width, 0, 1);
    q.y = target.y = clamp((e.clientY - r.top) / r.height, 0, 1);
    lastPointer = performance.now();
  }

  stage.addEventListener('pointermove', (e) => {
    if (!built) return;
    if (e.pointerType !== 'mouse' || performance.now() < lockUntil) return;
    toQuery(e);
    mode = 'hover';
    search(false);
    if (reduceMotion.matches) draw(0);
  });
  stage.addEventListener('pointerdown', (e) => {
    if (!built) return;
    if (e.target.closest('button, a, input')) return;
    toQuery(e);
    mode = 'auto';
    phase = 'search';
    search(true);
    lockUntil = performance.now() + trace.steps.length * stepMs + 1200;
    if (reduceMotion.matches) draw(0);
  });

  buttons.forEach((b) =>
    b.addEventListener('click', () => {
      filter = +b.dataset.filter;
      buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      const animate = mode === 'auto' && !reduceMotion.matches;
      search(animate);
      if (animate) phase = 'search';
      if (reduceMotion.matches) draw(0);
    })
  );

  function syncParams() {
    outL.value = outL.textContent = L;
    outK.value = outK.textContent = K;
    for (const b of steppers) {
      const d = +b.dataset.delta;
      b.disabled = b.dataset.param === 'L' ? (d < 0 ? L <= 1 : L >= L_MAX) : (d < 0 ? K <= 1 : K >= K_MAX);
    }
  }
  steppers.forEach((b) =>
    b.addEventListener('click', () => {
      const d = +b.dataset.delta;
      if (b.dataset.param === 'L') { L = clamp(L + d, 1, L_MAX); K = Math.min(K, L); }
      else { K = clamp(K + d, 1, K_MAX); L = Math.max(L, K); }
      syncParams();
      if (!built) return;
      const animate = mode === 'auto' && !reduceMotion.matches;
      search(animate);
      if (animate) phase = 'search';
      if (reduceMotion.matches) draw(0);
    })
  );
  syncParams();

  new IntersectionObserver(([e]) => { visible = e.isIntersecting; update(); }).observe(stage);
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { resize(); update(); }, built ? 150 : 0);
  }).observe(stage);
  document.addEventListener('visibilitychange', update);
  reduceMotion.addEventListener('change', update);
  darkScheme.addEventListener('change', () => { readColors(); draw(lastT); });

  readColors();
})();
