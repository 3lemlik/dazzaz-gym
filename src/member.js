// Memberships: a player who stays subscribed and keeps training earns a lower renewal price.
// No subscription dates: a player who comes to the gym at least once every 30 days is still subscribed.
// Attendance = a workout started inside the gym; training days = workouts finished there.
const DAY = 864e5, TZ = 3 * 36e5, N = x => +x || 0, dayOf = t => Math.floor((t + TZ) / DAY), dNo = s => /^\d{4}-\d\d-\d\d$/.test(s || '') ? Math.floor(Date.parse(s + 'T00:00:00Z') / DAY) : null;
const R = (v, lo, hi, d) => v == null || v === '' || !isFinite(+v) ? d : Math.max(lo, Math.min(hi, Math.round(+v)));
export const addM = (d, m) => { const x = new Date(d * DAY), q = x.getUTCDate(); x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + m); x.setUTCDate(Math.min(q, new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate())); return Math.floor(x / DAY); };
export const months = t => t.u === 'y' ? t.n * 12 : t.n;
export function tidyM(x) {
  const c = x || {}; return { on: c.on ? 1 : 0, gap: R(c.gap, 0, 60, 5), tiers: (c.tiers || []).slice(0, 8).map(t => ({ id: String(t.id).slice(0, 20), name: String(t.name || '').slice(0, 30), n: R(t.n, 1, 24, 3), u: t.u === 'y' ? 'y' : 'm', days: R(t.days, 0, 30, 12), lvl: R(t.lvl, 1, 200, 1), pct: R(t.pct, 1, 100, 10) })).filter(t => t.name).sort((a, b) => months(a) - months(b) || a.pct - b.pct) };
}
export class Member {
  constructor(s) { this.s = s; }
  cfg() { return tidyM(this.s.get('season', 'mem')); }
  rec(no, now) { const r = this.s.get('mday', String(no)) || { mno: no, from: dayOf(now), D: {}, used: {} }; r.A = r.A || {}; return r; }
  seen(no, now) { const r = this.rec(no, now); r.A[dayOf(now)] = 1; this.put(r); }
  /* the unbroken run of visits up to today: a gap longer than 30 days plus the grace days ends it */
  run(r, since0, gap, today) {
    const L = [...new Set([...Object.keys(r.A), ...Object.keys(r.D)].map(Number))].sort((a, b) => a - b), lim = 30 + gap; if (!L.length) return { since: Math.min(today, since0 ?? today), last: null, broke: 0 };
    let s = L.length - 1; while (s > 0 && L[s] - L[s - 1] <= lim) s--; const last = L.at(-1), broke = today - last > lim ? 1 : 0;
    let since = L[s]; if (s === 0 && since0 != null && since - Math.min(r.from, since) <= lim) since = Math.min(since, since0);   // an old member keeps the date staff gave
    return { since: broke ? today : since, last, broke };
  }
  put(r) { this.s.set('mday', String(r.mno), r); }
  mark(no, t, on, now) { const r = this.rec(no, now), d = dayOf(t); r.from = Math.min(r.from, d); if (on) r.D[d] = 1; else delete r.D[d]; this.put(r); }
  awards(no) { return (no == null ? this.s.db.late('sdisc', 300) : this.s.db.mine('sdisc', no, 12)).map(x => JSON.parse(x)); }
  /* where the player stands against every level of membership */
  state(m, lv, now) {
    const c = this.cfg(), r = this.rec(m.no, now), today = dayOf(now), u = this.run(r, dNo(m.since), c.gap, today), broke = u.broke, late = u.last == null ? 0 : today - u.last, since = u.since, days = Object.keys(r.D).map(Number);
    const T = c.tiers.map(t => {
      const k = months(t), due = addM(since, k), win = Math.min(due - since, today - r.from + 1), got = days.filter(d => d > today - Math.max(win, 1)).length, avg = Math.round(got / Math.max(30, win) * 30);
      const okT = !broke && today >= due, okD = avg >= t.days && (win >= 30 || !t.days), okL = lv >= t.lvl, u = r.used[t.id];
      return { ...t, left: broke ? null : Math.max(0, due - today), span: due - since, avg, okT, okD, okL, ok: okT && okD && okL ? 1 : 0, again: u == null ? 0 : Math.max(0, addM(u, k) - today) };
    });
    return { c, r, T, broke, late, since };
  }
  view(m, k, now) {
    const c0 = this.cfg(); if (!c0.on || !c0.tiers.length) return null; const lv = Math.max(1, this.s.db.lvl(k)), S = this.state(m, lv, now), L = this.awards(m.no); if (!this.s.get('mday', String(m.no))) this.put(S.r);
    let a = L.find(x => x.st === 'wait' || x.st === 'ok');
    if (a && S.broke) { a.st = 'lost'; this.s.set('sdisc', a.code, a); a = null; }
    const no = L.find(x => x.st === 'no'), hold = no && now - N(no.dat) < 30 * DAY, best = S.T.filter(t => t.ok && !t.again).sort((x, y) => y.pct - x.pct)[0];
    if (best && !hold && (!a || best.pct > a.pct)) {
      if (!a) { let cd; do cd = this.s.newCode(); while (this.s.get('sdisc', cd) || this.s.get('swins', cd)); a = { code: cd, mno: m.no }; }
      Object.assign(a, { nm: String(m.name || ''), tid: best.id, tn: best.name, pct: best.pct, st: 'wait', at: now, avg: best.avg, lv, since: S.since }); this.s.set('sdisc', a.code, a);
    }
    const have = S.T.filter(t => t.ok).at(-1), nx = S.T.find(t => !t.ok);
    return { lv, broke: S.broke ? 1 : 0, gap: c0.gap, late: S.late, have: have ? have.id : '', next: nx ? nx.id : '', T: S.T.map(({ id, name, n, u, days, lvl, pct, left, span, avg, okT, okD, okL, ok, again }) => ({ id, name, n, u, days, lvl, pct, left, span, avg, okT, okD, okL, ok, again })), aw: a ? { st: a.st, pct: a.pct, tn: a.tn, code: a.st === 'ok' ? a.code : '' } : null, no: hold ? no.why || '' : null };
  }
  admin(b, now) {
    if (b.a === 'mem') this.s.set('season', 'mem', tidyM(b.mem));
    if (b.a === 'aw') {
      const a = this.s.get('sdisc', String(b.code)), st = b.st; if (a && (a.st === 'wait' && ['ok', 'no'].includes(st) || a.st === 'ok' && st === 'used' || a.st === 'used' && st === 'ok' && now - N(a.dat) < DAY)) {
        const r = this.rec(a.mno, now), T = this.cfg().tiers, me = T.find(t => t.id === a.tid), low = T.filter(t => t.id === a.tid || me && months(t) <= months(me));
        if (st === 'used') { a.prev = {}; for (const t of low) { a.prev[t.id] = r.used[t.id] ?? null; r.used[t.id] = dayOf(now); } this.put(r); }
        if (a.st === 'used') { for (const [k, v] of Object.entries(a.prev || {})) if (v == null) delete r.used[k]; else r.used[k] = v; this.put(r); }
        a.st = st; a.dat = now; a.why = st === 'no' ? String(b.why || '').slice(0, 120) : ''; this.s.set('sdisc', a.code, a);
      }
    }
    const raw = this.s.get('season', 'mem'), g = this.cfg().gap, today = dayOf(now), act = {};
    for (const [, r] of this.s.rows('mday', '')) { r.A = r.A || {}; const u = this.run(r, null, g, today); if (u.last != null) act[r.mno] = [today - u.last, today - u.since]; }
    return { mem: raw ? tidyM(raw) : null, aw: this.awards(), act };
  }
}
