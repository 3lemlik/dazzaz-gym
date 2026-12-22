// Dazzaz Gym database: one SQLite store holding the same documents the site kept in Firestore.
// Staff are recognised by the Firebase sign-in they already use; visitors get only what rules() allows.
import { DurableObject } from 'cloudflare:workers';
import { Season } from './season.js';
import { join } from './join.js';

const enc = new TextEncoder();
const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const J = (o, s = 200) => new Response(typeof o === 'string' ? o : JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
const NAME = /^[A-Za-z0-9_]{1,40}$/, MAX = 1900000;
const isObj = x => x && typeof x === 'object' && !Array.isArray(x);

/* what somebody without a staff sign-in may do (same as the published Firestore rules) */
const rules = {
  list: c => c === 'storefront',
  get: c => ['storefront', 'cpub', 'members', 'mlog'].includes(c),
  set(c, id, d, old, has) {
    if (c === 'orders') return !old && d.src === 'store' && d.status === 'new' && d.no === id && Array.isArray(d.items) && d.items.length > 0 && d.items.length <= 30 && typeof d.customer === 'string' && d.customer.length <= 80;
    if (c === 'creminders') return !old && d.src === 'store' && d.status === 'new' && Object.keys(d).every(k => ['src', 'status', 'key', 'name', 'title', 'pid', 'at'].includes(k)) && typeof d.name === 'string' && d.name.length <= 80;
    if (c === 'cpub') return !!old && [...new Set([...Object.keys(d), ...Object.keys(old)])].every(k => k === 'got' || JSON.stringify(d[k]) === JSON.stringify(old[k]));
    if (c === 'mlog') return typeof d.d === 'string' && d.d.length < 600000 && has('members', id);
    return false;
  }
};

export class ShopDB extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); this.sql = ctx.storage.sql; this.keys = null; this.keysAt = 0; this.season = new Season(this);
    this.sql.exec('CREATE TABLE IF NOT EXISTS docs(c TEXT NOT NULL,id TEXT NOT NULL,j TEXT,seq INTEGER NOT NULL,PRIMARY KEY(c,id)) WITHOUT ROWID');
    this.sql.exec('CREATE INDEX IF NOT EXISTS bySeq ON docs(c,seq)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS n(k TEXT PRIMARY KEY,v INTEGER)');
    // prizes and discounts are looked up by player and by date, never by reading the whole list
    for (const x of ['swins', 'sdisc']) {
      this.sql.exec(`CREATE INDEX IF NOT EXISTS ${x}Mno ON docs(json_extract(j,'$.mno'),json_extract(j,'$.at')) WHERE c='${x}'`);
      this.sql.exec(`CREATE INDEX IF NOT EXISTS ${x}At ON docs(json_extract(j,'$.at')) WHERE c='${x}'`);
    }
    this.use = { r: 0, w: 0, q: 0 };
    this.seq = (this.sql.exec("SELECT v FROM n WHERE k='seq'").toArray()[0] || { v: 0 }).v;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  all(q, ...a) { const x = this.sql.exec(q, ...a), o = x.toArray(); this.use.r += x.rowsRead || 0; this.use.w += x.rowsWritten || 0; return o; }
  row(c, id) { const r = this.all('SELECT j FROM docs WHERE c=? AND id=?', c, id)[0]; return r && r.j != null ? r.j : null; }
  span(c, pre) { return this.all('SELECT id,j FROM docs WHERE c=? AND id>=? AND id<? AND j IS NOT NULL', c, pre, pre + '\uffff'); }
  mine(c, mno, n) { return this.all(`SELECT j FROM docs WHERE c='${c === 'swins' ? 'swins' : 'sdisc'}' AND json_extract(j,'$.mno')=? ORDER BY json_extract(j,'$.at') DESC LIMIT ?`, mno, n).map(r => r.j); }
  late(c, n) { return this.all(`SELECT j FROM docs WHERE c='${c === 'swins' ? 'swins' : 'sdisc'}' AND json_extract(j,'$.at')>0 ORDER BY json_extract(j,'$.at') DESC LIMIT ?`, n).map(r => r.j); }
  lvl(k) { const r = this.all("SELECT json_extract(j,'$.s.lv') v FROM docs WHERE c='mlog' AND id=?", k)[0]; return r ? +r.v || 0 : 0; }
  /* today's use against the free plan, kept roughly (written once every 25 requests) */
  meter() {
    if (++this.use.q < 25) return; const d = Math.floor(Date.now() / 864e5), u = this.use; this.use = { r: 0, w: 0, q: 0 };
    for (const k of ['q', 'r', 'w']) this.all('INSERT INTO n(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=v+excluded.v', `u${d}${k}`, u[k]);
    if (this.useDay !== d) { this.useDay = d; this.all("DELETE FROM n WHERE k GLOB 'u[0-9]*' AND k<?", `u${d - 30}`); }
  }
  used() { const d = Math.floor(Date.now() / 864e5), o = {}; for (const r of this.all("SELECT k,v FROM n WHERE k GLOB 'u[0-9]*'")) { const x = +r.k.slice(1, -1); (o[x] = o[x] || {})[r.k.slice(-1)] = r.v; } return { day: d, days: o, now: this.use, size: this.ctx.storage.sql.databaseSize }; }
  put(c, id, j) {
    const s = ++this.seq;
    this.ctx.storage.transactionSync(() => {
      this.all("INSERT INTO n(k,v) VALUES('seq',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", s);
      this.all('INSERT INTO docs(c,id,j,seq) VALUES(?,?,?,?) ON CONFLICT(c,id) DO UPDATE SET j=excluded.j,seq=excluded.seq', c, id, j, s);
    });
    this.tell(c, id, j, s); return s;
  }
  tell(c, id, j, s) {
    const now = Date.now() / 1000; let m = null;
    for (const w of this.ctx.getWebSockets()) {
      const a = w.deserializeAttachment() || {}; if (!(a.subs || []).includes(c)) continue;
      if (c !== 'storefront' && !(a.exp > now)) { try { w.send('{"t":"auth"}') } catch (e) {} continue; }
      m = m || (j != null && j.length > 200000 ? JSON.stringify({ t: 'big', c, id, s }) : `{"t":"chg","c":${JSON.stringify(c)},"id":${JSON.stringify(id)},"s":${s},"d":${j == null ? 'null' : j}}`);
      try { w.send(m) } catch (e) {}
    }
  }
  /* staff = a valid, unexpired Firebase ID token of this project, for an account listed in STAFF */
  async who(tok) {
    if (!tok) return null;
    try {
      const [h, p, s] = tok.split('.'), hd = JSON.parse(new TextDecoder().decode(b64(h))), pl = JSON.parse(new TextDecoder().decode(b64(p))), P = this.env.PROJECT, now = Date.now() / 1000;
      if (hd.alg !== 'RS256' || pl.aud !== P || pl.iss !== 'https://securetoken.google.com/' + P || !pl.sub || !(pl.exp > now) || pl.iat > now + 300) return null;
      if (!String(this.env.STAFF || '').split(',').map(x => x.trim()).filter(Boolean).includes(pl.sub)) return null;
      let k = this.keys && this.keys[hd.kid];
      if (!k && Date.now() - this.keysAt > 60000 || Date.now() - this.keysAt > 2.16e7) {
        const r = await fetch(this.env.JWKS || 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
        this.keys = Object.fromEntries(((await r.json()).keys || []).map(x => [x.kid, x])); this.keysAt = Date.now(); k = this.keys[hd.kid];
      }
      if (!k) return null;
      const key = await crypto.subtle.importKey('jwk', { kty: k.kty, n: k.n, e: k.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
      return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(s), enc.encode(h + '.' + p)) ? { uid: pl.sub, exp: pl.exp } : null;
    } catch (e) { return null; }
  }
  async fetch(q) {
    const u = new URL(q.url), [, op, c, id0] = u.pathname.split('/'), M = q.method;
    if (op === 'tick') { this.season.tick(Date.now()); return J({ ok: 1 }); }
    this.meter();
    if (op === 'live') {
      if (q.headers.get('Upgrade') !== 'websocket') return J({ e: 'ws' }, 426);
      const [a, b] = Object.values(new WebSocketPair()); this.ctx.acceptWebSocket(b); b.serializeAttachment({ subs: [], exp: 0 }); return new Response(null, { status: 101, webSocket: a });
    }
    if (!op) { const m = JSON.parse(this.row('meta', 'moved') || 'null'); return J({ ok: true, name: 'dazzaz-db', ready: !!this.env.STAFF, moved: m && { at: m.at, n: m.n }, seq: this.seq }); }
    if (op === 's') {
      if (M !== 'POST') return J({ e: 'method' }, 405); const t = await q.text(); if (t.length > 60000) return J({ e: 'too-big' }, 413);
      let b; try { b = JSON.parse(t) } catch (e) {} if (!isObj(b)) return J({ e: 'bad-data' }, 400);
      if (c === 'join') { const [s, d] = await join(this, b, q.headers.get('cf-connecting-ip') || '', Date.now()); return J(d, s); }
      const me = c === 'adm' && await this.who((q.headers.get('authorization') || '').replace(/^Bearer /, '')); if (me && b.a === 'use') return J(this.used()); const [s, d] = this.season.run(c, b, !!me); return J(d, s);
    }
    if (op !== 'd' && op !== 'q' || !NAME.test(c || '')) return J({ e: 'not-found' }, 404);
    const me = await this.who((q.headers.get('authorization') || '').replace(/^Bearer /, ''));
    const no = () => J({ e: 'permission-denied' }, 403);
    if (op === 'q') {
      if (M !== 'GET' || !me && !rules.list(c)) return no();
      const since = Math.max(0, +u.searchParams.get('since') || 0), s = this.seq, out = [];
      // stored text is joined as it is, so big collections never get parsed here
      const cur = this.sql.exec(since ? 'SELECT id,j,seq FROM docs WHERE c=? AND seq>?' : 'SELECT id,j,seq FROM docs WHERE c=? AND seq>? AND j IS NOT NULL', c, since);
      for (const r of cur) {
        if (u.searchParams.has('k') && r.j != null && !r.j.includes('"k":' + JSON.stringify(u.searchParams.get('k')))) continue;
        out.push(`[${JSON.stringify(r.id)},${r.seq},${r.j == null ? 'null' : r.j}]`);
      }
      this.use.r += cur.rowsRead || 0; return J(`{"s":${s},"docs":[${out.join(',')}]}`);
    }
    let id; try { id = decodeURIComponent(id0 || '') } catch (e) {} if (!id || id.length > 200) return J({ e: 'bad-id' }, 400);
    if (M === 'GET') { if (!me && !rules.get(c)) return no(); const r = this.row(c, id); return J(`{"d":${r == null ? 'null' : r}}`); }
    if (M === 'DELETE') { if (!me) return no(); return J({ s: this.row(c, id) == null ? this.seq : this.put(c, id, null) }); }
    if (M !== 'PUT' && M !== 'PATCH') return J({ e: 'method' }, 405);
    const t = await q.text(); if (enc.encode(t).length > MAX) return J({ e: 'too-big' }, 413);
    let d; try { d = JSON.parse(t) } catch (e) {} if (!isObj(d)) return J({ e: 'bad-data' }, 400);
    const oj = this.row(c, id), old = oj == null ? null : JSON.parse(oj);
    if (M === 'PATCH') {
      if (!old) return me ? J({ e: 'not-found' }, 404) : no();
      const n = JSON.parse(oj);
      for (const [k, v] of Object.entries(d)) { const ks = k.split('.'); if (ks.some(x => x === '__proto__' || !x)) return J({ e: 'bad-data' }, 400); let o = n; for (const x of ks.slice(0, -1)) o = o[x] = isObj(o[x]) ? o[x] : {}; o[ks.at(-1)] = v; }
      d = n;
    }
    if (!me && !rules.set(c, id, d, old, (a, b) => { const r = this.row(a, b); return r != null && !r.includes('"blk":1'); })) return no();
    if (['season', 'splay', 'swins', 'sxp', 'mday', 'sdisc'].includes(c)) return no();
    const j = JSON.stringify(d); return J({ s: j === oj ? this.seq : this.put(c, id, j) });
  }
  async webSocketMessage(w, m) {
    let x; try { x = JSON.parse(m) } catch (e) { return } const a = w.deserializeAttachment() || { subs: [], exp: 0 };
    if (x.t === 'auth') { const me = await this.who(x.k); a.exp = me ? me.exp : 0; w.serializeAttachment(a); w.send(JSON.stringify({ t: 'ok', staff: !!me })); }
    if (x.t === 'sub' && NAME.test(x.c || '')) {
      if (!rules.list(x.c) && !(a.exp > Date.now() / 1000)) return w.send(JSON.stringify({ t: 'no', c: x.c }));
      if (!a.subs.includes(x.c) && a.subs.length < 30) a.subs.push(x.c); w.serializeAttachment(a); w.send(JSON.stringify({ t: 'sub', c: x.c }));
    }
  }
  webSocketClose(w, code) { try { w.close(code === 1005 ? 1000 : code) } catch (e) {} }
}

export default {
  async scheduled(e, env) { await env.DB.get(env.DB.idFromName('main')).fetch('https://db/tick'); },
  async fetch(q, env) {
    const o = q.headers.get('origin') || '', ok = String(env.ORIGINS).split(',').includes(o);
    const cors = r => { if (r.status === 101) return r; const x = new Response(r.body, r); if (ok) { x.headers.set('access-control-allow-origin', o); x.headers.set('vary', 'origin') } x.headers.set('cache-control', 'no-store'); return x; };
    if (q.method === 'OPTIONS') return new Response(null, { status: 204, headers: ok ? { 'access-control-allow-origin': o, 'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE', 'access-control-allow-headers': 'authorization,content-type', 'access-control-max-age': '86400', vary: 'origin' } : {} });
    if (o && !ok) return J({ e: 'origin' }, 403); if (new URL(q.url).pathname.startsWith('/tick')) return cors(J({ e: 'not-found' }, 404));
    return cors(await env.DB.get(env.DB.idFromName('main')).fetch(q));
  }
};
