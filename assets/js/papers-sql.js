// Publications console: filter the paper list with a small subset of SQL.
(() => {
  const root = document.getElementById('paper-sql');
  if (!root) return;
  root.hidden = false;

  const form = root.querySelector('.sql-console');
  const input = document.getElementById('sql-input');
  const status = document.getElementById('sql-status');
  const empty = root.querySelector('.sql-empty');
  const planEl = root.querySelector('.sql-plan');
  const chips = [...root.querySelectorAll('.sql-chip')];
  const DEFAULT = input.value;

  const COLUMNS = {
    title: 'text', authors: 'text', venue: 'text', year: 'int',
    track: 'text', first_author: 'bool', keywords: 'text',
  };

  const rows = [...document.querySelectorAll('#publications .pub')].map((el, i) => ({
    el, i, list: el.parentElement,
    title: el.querySelector('.pub-title').textContent.trim(),
    authors: el.querySelector('.pub-authors').textContent.replace(/\s+/g, ' ').trim(),
    venue: el.dataset.venue,
    year: Number(el.dataset.year),
    track: el.dataset.track,
    first_author: el.dataset.first === 'true',
    keywords: el.dataset.keywords,
  }));
  const lists = [...new Set(rows.map((r) => r.list))];

  class SqlError extends Error {}

  // ---------- tokenizer ----------
  function tokenize(src) {
    const re = /\s*(?:('(?:[^']|'')*')|(\d+)|(<>|!=|>=|<=|=|<|>)|([A-Za-z_][A-Za-z0-9_]*)|([*(),;]))/y;
    const out = [];
    re.lastIndex = 0;
    while (re.lastIndex < src.length) {
      const start = re.lastIndex;
      if (!src.slice(start).trim()) break;
      const m = re.exec(src);
      if (!m) {
        const ch = src.slice(start).trim()[0];
        throw new SqlError(ch === "'" ? 'unterminated quoted string' : `syntax error at or near "${ch}"`);
      }
      if (m[1] !== undefined) out.push({ t: 'str', v: m[1].slice(1, -1).replace(/''/g, "'") });
      else if (m[2] !== undefined) out.push({ t: 'num', v: Number(m[2]) });
      else if (m[3] !== undefined) out.push({ t: 'op', v: m[3] });
      else if (m[4] !== undefined) out.push({ t: 'id', v: m[4], u: m[4].toUpperCase() });
      else out.push({ t: 'p', v: m[5] });
    }
    return out;
  }

  // ---------- helpers ----------
  const norm = (v) => (typeof v === 'string' ? v.toLowerCase() : v);
  const eq = (a, b) => (typeof a === 'string' ? a.toLowerCase() === String(b).toLowerCase() : a == b); // eslint-disable-line eqeqeq
  const compare = (a, b) =>
    typeof a === 'number' && typeof b === 'number' ? a - b : String(norm(a)).localeCompare(String(norm(b)));
  const likeRx = (pat) =>
    new RegExp('^' + pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$', 'is');

  const KEYWORDS = new Set(['AND', 'OR', 'NOT', 'LIKE', 'ILIKE', 'IN', 'TRUE', 'FALSE']);
  const fmtTokens = (toks) =>
    toks
      .map((t) => (t.t === 'str' ? `'${t.v.replace(/'/g, "''")}'` : t.t === 'id' ? (KEYWORDS.has(t.u) ? t.u : t.v.toLowerCase()) : String(t.v)))
      .join(' ')
      .replace(/\( /g, '(').replace(/ \)/g, ')').replace(/ ,/g, ',');
  const fmtMs = (ms) => (ms < 0.1 ? '<0.1' : ms.toFixed(2));

  // ---------- parser ----------
  function parse(tokens) {
    let i = 0;
    const peek = () => tokens[i];
    const isP = (v) => peek() && (peek().t === 'p' || peek().t === 'op') && peek().v === v;
    const near = () => new SqlError(tokens[i] ? `syntax error at or near "${tokens[i].v}"` : 'syntax error at end of input');
    const kw = (w) => peek() && peek().t === 'id' && peek().u === w;
    const eat = (w) => (kw(w) ? (i++, true) : false);
    const expect = (w) => { if (!eat(w)) throw near(); };

    const column = () => {
      const t = peek();
      if (!t || t.t !== 'id') throw near();
      const name = t.v.toLowerCase();
      if (!(name in COLUMNS)) throw new SqlError(`column "${t.v}" does not exist`);
      i++;
      return name;
    };
    const value = () => {
      const t = peek();
      if (!t) throw near();
      if (t.t === 'str' || t.t === 'num') { i++; return t.v; }
      if (t.t === 'id' && (t.u === 'TRUE' || t.u === 'FALSE')) { i++; return t.u === 'TRUE'; }
      throw near();
    };

    function orExpr() {
      let f = andExpr();
      while (eat('OR')) { const a = f, b = andExpr(); f = (r) => a(r) || b(r); }
      return f;
    }
    function andExpr() {
      let f = notExpr();
      while (eat('AND')) { const a = f, b = notExpr(); f = (r) => a(r) && b(r); }
      return f;
    }
    function notExpr() {
      if (eat('NOT')) { const f = notExpr(); return (r) => !f(r); }
      return primary();
    }
    function primary() {
      if (isP('(')) {
        i++;
        const f = orExpr();
        if (!isP(')')) throw near();
        i++;
        return f;
      }
      const c = column();
      const neg = eat('NOT');
      if (eat('LIKE') || eat('ILIKE')) {
        const rx = likeRx(String(value()));
        return (r) => rx.test(String(r[c])) !== neg;
      }
      if (eat('IN')) {
        if (!isP('(')) throw near();
        i++;
        const vals = [value()];
        while (isP(',')) { i++; vals.push(value()); }
        if (!isP(')')) throw near();
        i++;
        return (r) => vals.some((v) => eq(r[c], v)) !== neg;
      }
      if (neg) throw near();
      const t = peek();
      if (t && t.t === 'op') {
        i++;
        const v = value();
        switch (t.v) {
          case '=': return (r) => eq(r[c], v);
          case '!=': case '<>': return (r) => !eq(r[c], v);
          case '<': return (r) => compare(r[c], v) < 0;
          case '>': return (r) => compare(r[c], v) > 0;
          case '<=': return (r) => compare(r[c], v) <= 0;
          case '>=': return (r) => compare(r[c], v) >= 0;
        }
      }
      if (COLUMNS[c] === 'bool') return (r) => r[c];
      throw near();
    }

    expect('SELECT');
    if (isP('*')) i++;
    else { column(); while (isP(',')) { i++; column(); } }
    expect('FROM');
    const tbl = peek();
    if (!tbl || tbl.t !== 'id') throw near();
    if (tbl.v.toLowerCase() !== 'papers') throw new SqlError(`relation "${tbl.v}" does not exist`);
    i++;

    let where = () => true;
    const order = [];
    let limit = Infinity;
    let whereText = '';
    if (eat('WHERE')) { const ws = i; where = orExpr(); whereText = fmtTokens(tokens.slice(ws, i)); }
    if (eat('ORDER')) {
      expect('BY');
      do {
        const c = column();
        let dir = 1;
        if (eat('DESC')) dir = -1; else eat('ASC');
        order.push([c, dir]);
      } while (isP(',') && ++i);
    }
    if (eat('LIMIT')) {
      const t = peek();
      if (!t || t.t !== 'num') throw near();
      limit = t.v;
      i++;
    }
    if (isP(';')) i++;
    if (i < tokens.length) throw near();
    return { where, whereText, order, limit };
  }

  // ---------- execution ----------
  function execute(src) {
    if (!src) return { rows, note: '' };
    const ex = /^\s*explain(\s+analyze)?\b\s*/i.exec(src);
    const body = ex ? src.slice(ex[0].length) : src;
    if (!/^\s*select\b/i.test(body)) {
      if (ex) throw new SqlError(body.trim() ? `syntax error at or near "${body.trim().split(/\s+/)[0]}"` : 'syntax error at end of input');
      const terms = src.toLowerCase().split(/\s+/).filter(Boolean);
      const hit = rows.filter((r) => {
        const hay = [r.title, r.authors, r.venue, r.year, r.keywords].join(' ').toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
      return { rows: hit, note: ' · keyword search (tip: SQL works too)' };
    }
    const tp = performance.now();
    const q = parse(tokenize(body));
    const planMs = performance.now() - tp;
    const te = performance.now();
    const matched = rows.filter(q.where);
    let res = matched;
    if (q.order.length) {
      res = [...res].sort((a, b) => {
        for (const [c, d] of q.order) {
          const x = compare(a[c], b[c]);
          if (x) return x * d;
        }
        return a.i - b.i;
      });
    }
    const out = res.slice(0, q.limit);
    const execMs = performance.now() - te;
    if (!ex) return { rows: out, note: '' };
    const analyze = Boolean(ex[1]);
    return {
      rows: out,
      plan: planText(q, matched.length, out.length, analyze, planMs, execMs),
      note: '',
      label: `EXPLAIN${analyze ? ' ANALYZE' : ''}`,
    };
  }

  // Postgres-style plan: Limit -> Sort -> Seq Scan (with Filter).
  function planText(q, matched, out, analyze, planMs, execMs) {
    const est = (n) => (analyze ? `(actual rows=${n} loops=1)` : `(rows=${n})`);
    const nodes = [];
    if (q.limit !== Infinity) nodes.push({ name: 'Limit', n: out, detail: [] });
    if (q.order.length) {
      nodes.push({ name: 'Sort', n: matched, detail: [`Sort Key: ${q.order.map(([c, d]) => c + (d < 0 ? ' DESC' : '')).join(', ')}`] });
    }
    const scan = { name: 'Seq Scan on papers', n: matched, detail: [] };
    if (q.whereText) {
      scan.detail.push(`Filter: (${q.whereText})`);
      if (analyze) scan.detail.push(`Rows Removed by Filter: ${rows.length - matched}`);
    }
    nodes.push(scan);

    const lines = [];
    nodes.forEach((nd, k) => {
      const head = k === 0 ? ' ' : ' '.repeat(3 + 6 * (k - 1)) + '->  ';
      lines.push(`${head}${nd.name}  ${est(nd.n)}`);
      const pad = ' '.repeat(k === 0 ? 3 : 6 * k + 3);
      for (const d of nd.detail) lines.push(pad + d);
    });
    if (analyze) lines.push(` Planning Time: ${fmtMs(planMs)} ms`, ` Execution Time: ${fmtMs(execMs)} ms`);
    const w = Math.max(...lines.map((l) => l.length));
    const title = ' '.repeat(Math.max(0, (w - 10) >> 1)) + 'QUERY PLAN';
    return [title, '-'.repeat(w), ...lines, `(${lines.length} row${lines.length === 1 ? '' : 's'})`].join('\n');
  }

  function render(result) {
    const shown = new Set(result);
    for (const r of rows) r.el.hidden = !shown.has(r);
    for (const r of result) r.list.appendChild(r.el);
    for (const list of lists) {
      const any = [...list.children].some((li) => !li.hidden);
      list.hidden = !any;
      if (list.previousElementSibling) list.previousElementSibling.hidden = !any;
    }
    empty.hidden = result.length > 0;
  }

  function run() {
    const src = input.value.trim();
    const t0 = performance.now();
    let out;
    try {
      out = execute(src);
    } catch (e) {
      if (!(e instanceof SqlError)) throw e;
      status.textContent = `ERROR:  ${e.message}`;
      status.classList.add('is-error');
      planEl.hidden = true;
      return;
    }
    render(out.rows);
    const ms = performance.now() - t0;
    const n = out.rows.length;
    status.textContent = out.plan
      ? `${out.label}: ${n} matching paper${n === 1 ? '' : 's'} shown below`
      : `(${n} row${n === 1 ? '' : 's'})  Time: ${fmtMs(ms)} ms${out.note}`;
    planEl.hidden = !out.plan;
    planEl.textContent = out.plan || '';
    status.classList.remove('is-error');
    chips.forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.q === input.value)));
  }

  let timer = 0;
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 150); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { input.value = DEFAULT; run(); }
  });
  form.addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(timer); run(); });
  chips.forEach((c) => c.addEventListener('click', () => { input.value = c.dataset.q; run(); }));

  run();
})();
