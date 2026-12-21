// Hero demo: graph-based ANN search.
// Points live on a proximity graph. A beam search starts at a fixed entry
// point and greedily expands toward the query vector, one hop at a time.
(() => {
  const stage = document.querySelector('.hero-stage');
  const canvas = document.getElementById('vecspace');
  if (!stage || !canvas || !canvas.getContext) return;

  const ctx = canvas.getContext('2d');
  const ui = stage.querySelector('.vec-ui');
  const readout = document.getElementById('vec-readout');
  const buttons = [...stage.querySelectorAll('.vec-filter')];
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const darkScheme = matchMedia('(prefers-color-scheme: dark)');

  const K = 5;            // results returned
  const L = 10;           // beam width
  const M = 4;            // nearest-neighbor links per node
  const STEP_MS = 110;    // animation speed: one expansion per step
  const HOLD_MS = 2200;   // pause on the finished result
  const NAMES = ['text', 'image', 'audio'];

  let W = 0, H = 0, P = [], adj = [], entry = 0, filter = -1, colors = {};
  const q = { x: 0.72, y: 0.5 };
  const target = { x: 0.72, y: 0.5 };

  // search trace + animation state
  let trace = null;           // { steps, seen, results, path }
  let shown = 0;              // number of steps drawn so far
  let mode = 'auto';          // 'auto' | 'hover'
  let phase = 'move';         // auto: 'move' | 'search' | 'hold'
  let lastStep = 0, holdUntil = 0, lockUntil = 0, lastPointer = -1e9;
  let raf = 0, visible = true, lastT = 0;

  ui.hidden = false;

  // Seeded RNG so the layout is the same on every visit.
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const gauss = () => {
    let u = 0, v = 0;
    while (!u) u = rnd();
    while (!v) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const narrow = () => W < 600;

  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    colors = { cat: [v('--c0'), v('--c1'), v('--c2')], accent: v('--accent'), muted: v('--text-muted'), bg: v('--bg'), text: v('--text') };
  }

  // ---------- data + index ----------
  function build() {
    seed = 11;
    const n = narrow() ? 120 : 260;
    const clusters = Array.from({ length: 7 }, (_, i) => ({
      x: 0.32 + rnd() * 0.64, y: 0.12 + rnd() * 0.76, s: 0.035 + rnd() * 0.05, c: i % 3,
    }));
    P = [];
    for (let i = 0; i < n; i++) {
      let x, y, c;
      if (rnd() < 0.18) {
        x = rnd(); y = rnd(); c = Math.floor(rnd() * 3);
      } else {
        const cl = clusters[Math.floor(rnd() * clusters.length)];
        x = cl.x + gauss() * cl.s;
        y = cl.y + gauss() * cl.s * 1.4;
        c = rnd() < 0.75 ? cl.c : Math.floor(rnd() * 3);
      }
      P.push({ ox: clamp(x, 0.01, 0.99), oy: clamp(y, 0.03, 0.97), c, ph: rnd() * Math.PI * 2, sp: 0.6 + rnd() * 0.8 });
    }
    for (const p of P) { p.bx = p.ox * W; p.by = p.oy * H; p.x = p.bx; p.y = p.by; }

    // Entry point = medoid-ish node (closest to the centroid).
    const cx = P.reduce((s, p) => s + p.bx, 0) / n;
    const cy = P.reduce((s, p) => s + p.by, 0) / n;
    let best = 0, bd = Infinity;
    P.forEach((p, i) => { const d = (p.bx - cx) ** 2 + (p.by - cy) ** 2; if (d < bd) { bd = d; best = i; } });
    [P[0], P[best]] = [P[best], P[0]];
    entry = 0;

    // Proximity graph: each node links to its M nearest neighbors (both ways),
    // then disconnected clusters are bridged so every node is reachable.
    const d2 = (a, b) => (P[a].bx - P[b].bx) ** 2 + (P[a].by - P[b].by) ** 2;
    const sets = P.map(() => new Set());
    const link = (a, b) => { sets[a].add(b); sets[b].add(a); };
    for (let i = 0; i < n; i++) {
      const near = [];
      for (let j = 0; j < n; j++) if (j !== i) near.push([d2(i, j), j]);
      near.sort((a, b) => a[0] - b[0]);
      for (const [, j] of near.slice(0, M)) link(i, j);
    }
    for (;;) {
      // label components by flood fill from each unlabeled node
      const comp = new Array(n).fill(-1);
      let nc = 0;
      for (let s0 = 0; s0 < n; s0++) {
        if (comp[s0] >= 0) continue;
        const stack = [s0];
        comp[s0] = nc;
        while (stack.length) for (const v of sets[stack.pop()]) if (comp[v] < 0) { comp[v] = nc; stack.push(v); }
        nc++;
      }
      if (nc === 1) break;
      // bridge component 0 to its nearest outside node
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
    }
    adj = sets.map((st) => [...st]);
    edges = [];
    const seen = new Set();
    adj.forEach((list, i) => list.forEach((j) => {
      const key = i < j ? i * 10000 + j : j * 10000 + i;
      if (!seen.has(key)) { seen.add(key); edges.push([i, j]); }
    }));
  }
  let edges = [];

  // ---------- beam search (records every expansion) ----------
  function beamSearch(qx, qy) {
    const dist = (i) => (P[i].bx - qx) ** 2 + (P[i].by - qy) ** 2;
    const seen = new Map([[entry, { d: dist(entry), parent: -1, at: 0 }]]);
    const expanded = new Set();
    let beam = [entry];
    const steps = [];
    let comps = 1;
    while (steps.length < 80) {
      const cur = beam.find((i) => !expanded.has(i));
      if (cur === undefined) break;
      expanded.add(cur);
      const found = [];
      for (const nb of adj[cur]) {
        if (seen.has(nb)) continue;
        seen.set(nb, { d: dist(nb), parent: cur, at: steps.length + 1 });
        comps++;
        found.push(nb);
      }
      beam = [...beam, ...found].sort((a, b) => seen.get(a).d - seen.get(b).d).slice(0, L);
      steps.push({ cur, found, beam, comps });
    }
    const results = [...seen.keys()]
      .filter((i) => filter < 0 || P[i].c === filter)
      .sort((a, b) => seen.get(a).d - seen.get(b).d)
      .slice(0, K);
    const path = [];
    for (let i = results[0]; i !== undefined && i !== -1; i = seen.get(i).parent) path.push(i);
    return { steps, seen, results, path };
  }

  function search(animated) {
    trace = beamSearch(q.x * W, q.y * H);
    shown = animated && !reduceMotion.matches ? 0 : trace.steps.length;
    lastStep = performance.now();
  }

  // ---------- drawing ----------
  function dot(x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); }
  function line(a, b) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }

  function draw(t) {
    const still = reduceMotion.matches;
    for (const p of P) {
      const a = still ? 0 : t * 0.00025 * p.sp + p.ph;
      p.x = p.bx + Math.sin(a) * 0.004 * W;
      p.y = p.by + Math.cos(a * 1.3) * 0.006 * H;
    }
    const Q = { x: q.x * W, y: q.y * H };
    ctx.clearRect(0, 0, W, H);

    // graph
    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.muted;
    ctx.globalAlpha = 0.08;
    ctx.beginPath();
    for (const [i, j] of edges) { ctx.moveTo(P[i].x, P[i].y); ctx.lineTo(P[j].x, P[j].y); }
    ctx.stroke();

    // points
    for (const p of P) {
      ctx.globalAlpha = filter < 0 || p.c === filter ? 0.55 : 0.12;
      ctx.fillStyle = colors.cat[p.c];
      dot(p.x, p.y, 2.2);
      ctx.fill();
    }

    if (trace) {
      const done = shown >= trace.steps.length;
      // search tree: edges from each expanded node to what it discovered
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.22;
      for (let s = 0; s < shown; s++) for (const nb of trace.steps[s].found) line(P[trace.steps[s].cur], P[nb]);

      // expanded nodes
      ctx.fillStyle = colors.accent;
      ctx.globalAlpha = 0.85;
      for (let s = 0; s < shown; s++) { const p = P[trace.steps[s].cur]; dot(p.x, p.y, 3); ctx.fill(); }

      if (!done) {
        // current beam + the node about to be expanded
        const beam = shown > 0 ? trace.steps[shown - 1].beam : [entry];
        ctx.strokeStyle = colors.accent;
        ctx.lineWidth = 1.2;
        ctx.globalAlpha = 0.55;
        for (const i of beam) { dot(P[i].x, P[i].y, 6); ctx.stroke(); }
        const next = trace.steps[shown].cur;
        ctx.globalAlpha = 0.9;
        ctx.lineWidth = 2;
        dot(P[next].x, P[next].y, 8);
        ctx.stroke();
      } else {
        // greedy route from the entry point to the best result
        ctx.strokeStyle = colors.accent;
        ctx.lineWidth = 2.2;
        ctx.globalAlpha = 0.9;
        ctx.beginPath();
        trace.path.forEach((i, k) => (k ? ctx.lineTo(P[i].x, P[i].y) : ctx.moveTo(P[i].x, P[i].y)));
        ctx.stroke();
        // results
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.45;
        ctx.setLineDash([2, 4]);
        for (const i of trace.results) line(Q, P[i]);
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

    // entry point marker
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
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('entry', E.x + 10, E.y - 8);

    // query marker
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

    // readout
    if (trace) {
      const s = Math.min(shown, trace.steps.length);
      const comps = s ? trace.steps[s - 1].comps : 1;
      const f = filter < 0 ? 'any' : NAMES[filter];
      const text = `beam width L = ${L} · k = ${K} · modality = ${f} · hops ${s} · distance computations ${comps}/${P.length}`;
      if (readout.textContent !== text) readout.textContent = text;
    }
  }

  // ---------- loop ----------
  function pickTarget() {
    target.x = narrow() ? 0.15 + Math.random() * 0.7 : 0.45 + Math.random() * 0.5;
    target.y = 0.15 + Math.random() * 0.7;
  }

  function frame(t) {
    lastT = t;
    if (mode === 'hover' && t - lastPointer > 3000) { mode = 'auto'; phase = 'hold'; holdUntil = t + 400; }

    if (mode === 'auto') {
      if (phase === 'move') {
        q.x += (target.x - q.x) * 0.07;
        q.y += (target.y - q.y) * 0.07;
        if (Math.hypot((target.x - q.x) * W, (target.y - q.y) * H) < 1.5) {
          q.x = target.x; q.y = target.y;
          search(true);
          phase = 'search';
        }
      } else if (phase === 'search') {
        if (t - lastStep > STEP_MS) { shown++; lastStep = t; }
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
    if (reduceMotion.matches) { search(false); draw(0); return; }
    if (visible && !document.hidden) raf = requestAnimationFrame(frame);
  }

  function resize() {
    const r = stage.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    build();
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

  // Hover: the finished search follows the cursor.
  stage.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || performance.now() < lockUntil) return;
    toQuery(e);
    mode = 'hover';
    search(false);
    if (reduceMotion.matches) draw(0);
  });
  // Click / tap: replay the search step by step from the entry point.
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a')) return;
    toQuery(e);
    mode = 'auto';
    phase = 'search';
    search(true);
    lockUntil = performance.now() + trace.steps.length * STEP_MS + 1200;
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

  new IntersectionObserver(([e]) => { visible = e.isIntersecting; update(); }).observe(stage);
  new ResizeObserver(resize).observe(stage);
  document.addEventListener('visibilitychange', update);
  reduceMotion.addEventListener('change', update);
  darkScheme.addEventListener('change', () => { readColors(); draw(lastT); });

  readColors();
  resize();
  pickTarget();
  update();
})();
