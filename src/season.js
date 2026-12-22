import { Member } from './member.js';
// Seasons: the judge. Time, place, points and draws are decided here; the phone only reports.
// Weight lifted never enters, and workout length is only a gate (too quick = not counted), never points.
const DAY = 864e5, TZ = 3 * 36e5, N = x => +x || 0, dayOf = t => Math.floor((t + TZ) / DAY);
const dist = (a, b, c, d) => { const r = Math.PI / 180, x = Math.sin((c - a) * r / 2), y = Math.sin((d - b) * r / 2); return 12742000 * Math.asin(Math.sqrt(x * x + Math.cos(a * r) * Math.cos(c * r) * y * y)); };
const rnd = n => { const a = new Uint32Array(1), m = Math.floor(2 ** 32 / n) * n; do crypto.getRandomValues(a); while (a[0] >= m); return a[0] % n; };
const code = () => { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; return Array.from({ length: 5 }, () => A[rnd(A.length)]).join(''); };
const S0 = c => dayOf(Date.parse(c.st + 'T12:00:00Z')), range = (v, lo, hi, d) => v == null || v === '' || !isFinite(+v) ? d : Math.max(lo, Math.min(hi, Math.round(+v)));
/* tier of the player's app level (same steps as the app: خام، برونزي، فولاذي، وحش، أسطورة) */
const rkOf = al => [1, 4, 10, 16, 24].reduce((q, x, i) => (al || 1) >= x ? i : q, 0);

export function tidy(x) {
  const c = x || {}, b = c.box || {};
  return { on: c.on ? 1 : 0, no: Math.max(1, N(c.no)), name: String(c.name || '').slice(0, 40), st: /^\d{4}-\d\d-\d\d$/.test(c.st) ? c.st : '2000-01-01', days: range(c.days, 7, 120, 45),
    minMin: range(c.minMin, 5, 120, 30), minSets: range(c.minSets, 1, 40, 8), cap: range(c.cap, 1, 7, 5), day: range(c.day, 0, 500, 20), full: range(c.full, 0, 500, 20), skip: range(c.skip, 0, 100, 3), lvl: range(c.lvl, 20, 5000, 100),
    prizes: [0, 1, 2].map(i => String((c.prizes || [])[i] || '').slice(0, 80)),
    box: { pct: range(b.pct, 0, 100, 30), lo: range(b.lo, 0, 1000, 10), hi: Math.max(range(b.lo, 0, 1000, 10), range(b.hi, 0, 1000, 30)), items: (b.items || []).slice(0, 30).map(i => ({ id: String(i.id).slice(0, 20), n: String(i.n || '').slice(0, 60), q: range(i.q, 0, 9999, 0) })).filter(i => i.n) },
    mis: (c.mis || []).slice(0, 40).map(m => ({ id: String(m.id).slice(0, 20), sc: ['d', 'w', 's'].includes(m.sc) ? m.sc : 'w', k: ['days', 'clean', 'early', 'weeks'].includes(m.k) ? m.k : 'days', n: range(m.n, 1, 120, 1), m: range(m.m, 1, 7, 3), pt: range(m.pt, 0, 1000, 0), box: range(m.box, 0, 10, 0), on: m.on === 0 || m.on === false ? 0 : 1 })) };
}
/* counted workouts: one a day, at most cap days a week; the best of a day wins */
export function counted(c, p) {
  const s = S0(c), D = {};
  for (const w of p.W || []) { if (!w.q || w.v) continue; const d = dayOf(w.s) - s; if (d < 0 || d >= c.days) continue; const pt = c.day + Math.round(c.full * w.r) - c.skip * w.sk; if (!D[d] || pt > D[d].pt) D[d] = { d, pt, w }; }
  const wk = {}; return Object.values(D).sort((a, b) => a.d - b.d).filter(x => { const k = Math.floor(x.d / 7); wk[k] = (wk[k] || 0) + 1; return wk[k] <= c.cap; });
}
const hour = t => new Date(t + TZ).getUTCHours();
export function progress(c, m, L, today) {
  const w = Math.floor(today / 7), A = L.filter(x => m.sc === 'd' ? x.d === today : m.sc === 'w' ? Math.floor(x.d / 7) === w : true);
  if (m.k === 'clean') return A.filter(x => !x.w.sk && x.w.r >= 1).length;
  if (m.k === 'early') return A.filter(x => hour(x.w.s) < 14).length;
  if (m.k === 'weeks') { const k = {}; L.forEach(x => { const q = Math.floor(x.d / 7); k[q] = (k[q] || 0) + 1; }); let best = 0, run = 0; for (let i = 0; i <= w; i++) { run = (k[i] || 0) >= m.m ? run + 1 : 0; best = Math.max(best, run); } return best; }
  return A.length;
}
const per = (m, today) => m.id + ':' + (m.sc === 'd' ? 'd' + today : m.sc === 'w' ? 'w' + Math.floor(today / 7) : 's');
export const points = (c, p) => Math.max(0, counted(c, p).reduce((a, x) => a + x.pt, 0) + Object.values(p.got || {}).reduce((a, g) => a + g[0], 0));

export class Season {
  constructor(db) { this.db = db; this.b = null; this.mem = new Member(this); }
  newCode() { return code(); }
  get(c, id) { const r = this.db.row(c, id); return r == null ? null : JSON.parse(r); }
  set(c, id, d) { this.db.put(c, id, JSON.stringify(d)); }
  cfg() { const x = this.get('season', 'cfg'); return x ? tidy(x) : null; }
  rows(c, pre) { return this.db.span(c, pre).map(r => [r.id, JSON.parse(r.j)]); }
  /* the standings live in one record, so a request reads one row instead of every player */
  board(c) {
    const key = JSON.stringify([2, c.no, c.st, c.days, c.cap, c.day, c.full, c.skip]);
    if (!this.b || this.b.key !== key) {
      const s = this.get('season', 'bd_' + c.no); this.b = { key, m: new Map() };
      if (s && s.key === key) for (const x of s.m) this.b.m.set(x.mno, x); else { for (const [, p] of this.rows('splay', c.no + '_')) this.mark(c, p); this.save(c); }
    }
    return [...this.b.m.values()].filter(x => !x.ban && x.sp > 0).sort((a, b) => b.sp - a.sp || a.sk - b.sk || a.t - b.t);
  }
  save(c) { this.set('season', 'bd_' + c.no, { key: this.b.key, m: [...this.b.m.values()] }); }
  mark(c, p) {
    const L = counted(c, p), q = (p.W || []).filter(w => w.q && !w.v), z = q.length ? dayOf(q.at(-1).s) : 0;
    this.b.m.set(p.mno, { o: p.op ? p.op.s : 0, z, mno: p.mno, nm: p.nm, hid: p.hid, ban: p.ban, al: p.al || 1, sp: points(c, p), sk: (p.W || []).reduce((a, w) => a + (w.v ? 0 : w.sk), 0), t: L.length ? L.at(-1).w.f : 0, n: L.length });
  }
  keep(c, p) { p.upd = Date.now(); this.set('splay', c.no + '_' + p.mno, p); this.board(c); this.mark(c, p); this.save(c); }
  state(c, now) { const d = dayOf(now) - S0(c); return !c.on ? 'off' : d < 0 ? 'soon' : d >= c.days ? 'end' : 'on'; }
  player(c, m) {
    const p = this.get('splay', c.no + '_' + m.no) || { mno: m.no, W: [], got: {}, box: 0, opened: 0, hid: m.cur && m.cur.c && m.cur.c.gender === 'أنثى' ? 1 : 0 };
    p.nm = String(m.name || '').trim().split(/\s+/).slice(0, 2).join(' '); return p;
  }
  xp(mno, add) { const x = this.get('sxp', String(mno)) || { xp: 0 }; if (add) { x.xp = Math.max(0, x.xp + add); this.set('sxp', String(mno), x); } return x.xp; }
  left(c) { const s = this.get('season', 'stock_' + c.no) || {}; return c.box.items.map(i => ({ ...i, l: Math.max(0, i.q - N(s[i.id])) })); }
  win(c, p, o) { let cd; do cd = code(); while (this.get('swins', cd)); const w = { no: c.no, mno: p.mno, nm: p.nm, code: cd, at: Date.now(), st: 'wait', ...o }; this.set('swins', cd, w); return w; }
  settle(c, now) {
    if (this.state(c, now) !== 'end' || this.get('season', 'end_' + c.no)) return;
    const B = this.board(c), top = B.slice(0, 3).map((x, i) => ({ r: i + 1, mno: x.mno, nm: x.nm, hid: x.hid, sp: x.sp }));
    this.set('season', 'end_' + c.no, { at: now, top, name: c.name, players: B.length }); top.forEach((x, i) => { if (c.prizes[i]) this.win(c, x, { src: 'top', r: x.r, what: c.prizes[i] }); });
  }
  at(b) { const g = this.get('members', 'gym-loc'); if (!g || !g.on || !N(g.lat) || !N(g.lng)) return ''; if (typeof b.lat !== 'number' || typeof b.lng !== 'number') return 'noloc'; return dist(g.lat, g.lng, b.lat, b.lng) <= (N(g.r) || 150) + Math.min(Math.max(0, N(b.acc)), 60) && N(b.acc) <= 200 ? '' : 'away'; }
  grant(c, p, now) {
    const t = dayOf(now) - S0(c), L = counted(c, p), out = []; p.got = p.got || {};
    for (const m of c.mis) { if (!m.on) continue; const k = per(m, t); if (p.got[k] || progress(c, m, L, t) < m.n) continue; p.got[k] = [m.pt, m.box, now]; p.box += m.box; if (m.pt) this.xp(p.mno, m.pt); out.push({ id: m.id, pt: m.pt, box: m.box }); }
    return out;
  }
  view(c, m, now) {
    const st = this.state(c, now), p = this.player(c, m), t = Math.min(c.days - 1, dayOf(now) - S0(c)), L = counted(c, p), B = this.board(c), sp = points(c, p), i = B.findIndex(x => x.mno === m.no);
    if (!this.b.m.has(m.no)) { this.mark(c, p); this.save(c); }
    const A = [...this.b.m.values()].filter(x => !x.ban).sort((a, b) => b.sp - a.sp || a.sk - b.sk || a.t - b.t || a.mno - b.mno);
    const nm = x => x.nm, e = this.get('season', 'end_' + c.no);
    return { st, no: c.no, name: c.name, from: c.st, days: c.days, day: t, cap: c.cap, pts: { day: c.day, full: c.full, skip: c.skip }, minMin: c.minMin, minSets: c.minSets, prizes: c.prizes, lvl: c.lvl,
      box: { lo: c.box.lo, hi: c.box.hi, items: this.left(c).map(x => ({ n: x.n, l: x.l ? 1 : 0 })) },
      mis: c.mis.filter(x => x.on).map(x => ({ id: x.id, sc: x.sc, k: x.k, n: x.n, m: x.m, pt: x.pt, box: x.box, v: t < 0 ? 0 : Math.min(x.n, progress(c, x, L, t)), ok: p.got && p.got[per(x, t)] ? 1 : 0 })),
      me: { sp, lv: 1 + Math.floor(sp / c.lvl), in: sp % c.lvl, r: i < 0 ? 0 : i + 1, box: p.box, hid: p.hid ? 1 : 0, ban: p.ban ? 1 : 0, d: L.map(x => x.d), xp: this.xp(m.no) },
      top: A.slice(0, 60).map((x, q) => ({ r: q + 1, nm: nm(x), sp: x.sp, lv: 1 + Math.floor(x.sp / c.lvl), al: x.al || 1, rk: rkOf(x.al), me: x.mno === m.no ? 1 : 0 })), all: A.length,
      wins: this.db.mine('swins', m.no, 20).map(x => JSON.parse(x)).map(x => ({ what: x.what, code: x.code, st: x.st, src: x.src, r: x.r, at: x.at })), end: e ? e.top.map(x => ({ r: x.r, nm: nm(x), sp: x.sp })) : null };
  }
  run(op, b, staff) {
    const now = Date.now(), r = this.play(op, b, staff, now); if (r[0] !== 200 || op === 'tv') return r;
    if (op === 'adm') { if (b.a !== 'tv') Object.assign(r[1], this.mem.admin(b, now)); return r; }
    const m = this.get('members', b.k); (r[1].v || r[1]).mb = this.mem.view(m, b.k, now);
    if (op === 'me' && b.all) { r[1].doc = m; r[1].gym = this.get('members', 'gym-loc'); } return r;   // one request instead of three
  }
  /* why a finished workout does not count; '' = it does */
  judge(c, o, b, now) { const sets = range(b.sets, 1, 300, 1), done = range(b.done, 0, sets, 0), el = Math.min(now - o.s, Math.max(0, N(b.dur)) || 0); return now - o.s > 6 * 36e5 ? 'late' : el < c.minMin * 6e4 ? 'short' : done < c.minSets ? 'few' : el / done < 4e4 || N(b.fast) > .4 ? 'fast' : this.at(b); }
  /* between seasons training days still count for the membership */
  track(op, b, m, now, st) {
    const out = { st, me: { xp: this.xp(m.no) } }, w = String(b.w || '').slice(0, 20), r = this.mem.rec(m.no, now);
    if (op === 'start' && w) { const why = this.at(b); if (why) return [200, { ok: 0, why }]; r.A = r.A || {}; r.A[dayOf(now)] = 1; if (!r.op || r.op.w !== w) r.op = { w, s: now }; this.mem.put(r); return [200, { ok: 1, why: st }]; }
    if (op === 'done') { const o = r.op; if (!o || o.w !== w) return [200, { q: 0, why: 'nostart', v: out }]; const why = this.judge(this.cfg() || tidy({}), o, b, now); delete r.op; if (!why) r.D[dayOf(o.s)] = 1; this.mem.put(r); return [200, { q: 0, why: why || 'off', v: out }]; }
    return null;
  }
  play(op, b, staff, now) {
    const c = this.cfg();
    if (op === 'tv') return this.tv(c, b, now);
    if (op === 'adm') return staff ? this.admin(c, b, now) : [403, { e: 'permission-denied' }];
    if (typeof b.k !== 'string' || !/^[0-9a-f]{40}$/.test(b.k)) return [400, { e: 'bad-key' }];
    const m = this.get('members', b.k); if (!m || m.card || !m.no) return [403, { e: 'permission-denied' }];
    if (!c || !c.on) return this.track(op, b, m, now, 'off') || [200, { st: 'off', me: { xp: this.xp(m.no) } }];
    this.settle(c, now); const st = this.state(c, now), p = this.player(c, m);
    if (st !== 'on' && (op === 'start' || op === 'done') && !(p.W || []).some(x => x.w === b.w)) { const r = this.track(op, b, m, now, st); if (r) { if (r[1].v) r[1].v = this.view(c, m, now); return r; } }
    if (op === 'me') return [200, this.view(c, m, now)];
    if (op === 'hide') { p.hid = b.on ? 1 : 0; this.keep(c, p); return [200, this.view(c, m, now)]; }
    if (op === 'start') {
      const w = String(b.w || '').slice(0, 20); if (st !== 'on' || !w) return [200, { ok: 0, why: st }];
      if (p.op && p.op.w === w) return [200, { ok: 1 }]; if ((p.W || []).some(x => x.w === w)) return [200, { ok: 0, why: 'again' }];
      const why = this.at(b); if (why) return [200, { ok: 0, why }];
      p.op = { w, s: now }; p.al = range(b.al, 1, 999, p.al || 1); this.keep(c, p); this.mem.seen(p.mno, now); return [200, { ok: 1 }];
    }
    if (op === 'done') {
      const w = String(b.w || '').slice(0, 20), o = p.op, old = (p.W || []).find(x => x.w === w); if (old) return [200, { q: old.q, why: old.why, again: 1, v: this.view(c, m, now) }];
      if (st !== 'on') return [200, { q: 0, why: st }]; if (!o || o.w !== w) return [200, { q: 0, why: 'nostart', v: this.view(c, m, now) }];
      const sets = range(b.sets, 1, 300, 1), done = range(b.done, 0, sets, 0), sk = range(b.sk, 0, 40, 0), el = Math.min(now - o.s, Math.max(0, N(b.dur)) || 0);
      const why = this.judge(c, o, b, now); if (!why) this.mem.mark(p.mno, o.s, 1, now);
      const b0 = points(c, p); p.al = range(b.al, 1, 999, p.al || 1); p.W.push({ w, s: o.s, f: now, min: Math.round(el / 6e4), q: why ? 0 : 1, why, r: Math.round(done / sets * 100) / 100, sk, t: String(b.t || '').slice(0, 40) }); delete p.op;
      const mis = why ? [] : this.grant(c, p, now), L = counted(c, p), x = L.find(y => y.w.w === w); if (x) this.xp(p.mno, 0); this.keep(c, p); const sp = points(c, p);
      return [200, { q: why ? 0 : 1, why, cap: !why && !x ? 1 : 0, add: sp - b0, mis, up: Math.floor(sp / c.lvl) > Math.floor(b0 / c.lvl) ? 1 + Math.floor(sp / c.lvl) : 0, v: this.view(c, m, now) }];
    }
    if (op === 'open') {
      if (!(p.box > 0) || p.ban) return [200, { ok: 0, v: this.view(c, m, now) }]; p.box--; p.opened = N(p.opened) + 1;
      const I = this.left(c).filter(x => x.l > 0); let g;
      if (I.length && rnd(100) < c.box.pct) { let r = rnd(I.reduce((a, x) => a + x.l, 0)), i = 0; while (r >= I[i].l) r -= I[i++].l; const s = this.get('season', 'stock_' + c.no) || {}; s[I[i].id] = N(s[I[i].id]) + 1; this.set('season', 'stock_' + c.no, s); const w = this.win(c, p, { src: 'box', what: I[i].n, item: I[i].id }); g = { what: w.what, code: w.code }; }
      else { const x = c.box.lo + rnd(c.box.hi - c.box.lo + 1); this.xp(p.mno, x); g = { xp: x }; }
      this.keep(c, p); return [200, { ok: 1, g, v: this.view(c, m, now) }];
    }
    return [404, { e: 'not-found' }];
  }
  /* the order shown on the wall changes once a night, at 2:45 in Baghdad, before the free plan starts a new day at 3:00 */
  night(c, now) {
    const id = Math.floor((now + TZ - 99e5) / DAY), k = 'bt_' + c.no, o = this.get('season', k); if (o && o.id === id && (o.top.length || !this.board(c).length)) return o;
    const s = { id, top: this.board(c).slice(0, 20).map(x => [x.mno, x.sp]) }; this.set('season', k, s); return s;
  }
  tick(now) { const c = this.cfg(); if (c && c.on) { this.settle(c, now); this.night(c, now); } }
  /* the screen on the gym wall: opens with its own code, shows what players already see */
  tv(c, b, now) {
    const t = this.get('season', 'tv'); if (!t || String(b.s || '').toUpperCase() !== t.code) return [403, { e: 'permission-denied' }];
    const o = { msg: t.msg || '', hid: t.hid || [], at: now }; if (!c || !c.on) return [200, { ...o, st: 'off' }];
    this.settle(c, now); const st = this.state(c, now), live = this.board(c), B = st === 'end' ? live : this.night(c, now).top.map(([n, sp]) => ({ ...this.b.m.get(n), sp })).filter(x => x.mno && !x.ban), d = dayOf(now) - S0(c), nm = x => x.nm, today = dayOf(now), P = [...this.b.m.values()].filter(p => !p.ban);
    const here = P.filter(p => p.o && now - p.o < 3 * 36e5), did = P.filter(p => p.z === today);
    return [200, { ...o, st, name: c.name, no: c.no, from: c.st, days: c.days, day: d, prizes: c.prizes, top: B.slice(0, 10).map((x, i) => ({ r: i + 1, id: x.mno, nm: nm(x), sp: x.sp, lv: 1 + Math.floor(x.sp / c.lvl), al: x.al || 1, rk: rkOf(x.al) })), all: B.length,
      now: here.sort((x, y) => y.o - x.o).slice(0, 12).map(p => ({ id: p.mno, nm: nm(p), m: Math.floor((now - p.o) / 6e4) })), here: here.length, today: new Set([...here, ...did].map(p => p.mno)).size,
      mis: c.mis.filter(m => m.on && m.sc !== 'd').slice(0, 6).map(m => ({ sc: m.sc, k: m.k, n: m.n, m: m.m, pt: m.pt, box: m.box })),
      wins: this.db.late('swins', 25).map(x => JSON.parse(x)).filter(w => w.no === c.no && w.src === 'box').slice(0, 6).map(w => { const p = this.b.m.get(w.mno) || w; return { nm: nm({ ...w, hid: p.hid }), what: w.what, at: w.at }; }) }];
  }
  admin(c, b, now) {
    if (b.a === 'tv') { const t = this.get('season', 'tv') || { code: '', msg: '' }; if (!t.code || b.fresh) t.code = code(); if (typeof b.msg === 'string') t.msg = b.msg.slice(0, 160); if (Array.isArray(b.hid)) { const A = ['soon', 'shop', 'board', 'now', 'prizes', 'mis', 'wins', 'msg', 'app'], h = A.filter(k => b.hid.includes(k)); if (A.every(k => h.includes(k))) return [400, { e: 'no-scene' }]; t.hid = h; } this.set('season', 'tv', t); return [200, { tv: t }]; }
    if (b.a === 'save') { const o = this.get('season', 'cfg'), n = tidy(b.cfg); if (o && n.no < N(o.no)) return [400, { e: 'old-season' }]; this.set('season', 'cfg', n); this.b = null; c = n; }
    if (!c) return [200, { cfg: null }];
    this.settle(c, now); const P = b.mno && this.get('splay', c.no + '_' + b.mno);
    if (P && b.a === 'void') { const w = P.W.find(x => x.w === b.w); if (w) { w.v = b.on ? 1 : 0; if (b.on) for (const [k, g] of Object.entries(P.got || {})) if (g[2] === w.f) { delete P.got[k]; P.box = Math.max(0, P.box - g[1]); if (g[0]) this.xp(P.mno, -g[0]); } this.mem.mark(P.mno, w.s, P.W.some(q => q.q && !q.v && dayOf(q.s) === dayOf(w.s)), now); this.keep(c, P); } }
    if (P && b.a === 'ban') { P.ban = b.on ? 1 : 0; this.keep(c, P); }
    if (P && b.a === 'gift') { P.box += range(b.n, 1, 10, 1); this.keep(c, P); }
    if (b.a === 'give') { const w = this.get('swins', String(b.code)); if (w) { w.st = b.on ? 'given' : 'wait'; w.gat = b.on ? now : 0; this.set('swins', w.code, w); } }
    const B = this.board(c), R = new Map(B.map((x, i) => [x.mno, i + 1]));
    return [200, { cfg: c, st: this.state(c, now), day: dayOf(now) - S0(c), left: this.left(c), end: this.get('season', 'end_' + c.no), past: this.rows('season', 'end_').map(x => ({ no: +x[0].slice(4), ...x[1] })).filter(x => x.no !== c.no),
      P: this.rows('splay', c.no + '_').map(([, p]) => ({ mno: p.mno, nm: p.nm, ban: p.ban ? 1 : 0, hid: p.hid ? 1 : 0, box: p.box, opened: N(p.opened), sp: points(c, p), r: R.get(p.mno) || 0, n: counted(c, p).length, W: p.W.slice(-30).reverse() })).sort((x, y) => (x.r || 1e9) - (y.r || 1e9)), wins: this.db.late('swins', 300).map(x => JSON.parse(x)) }];
  }
}
