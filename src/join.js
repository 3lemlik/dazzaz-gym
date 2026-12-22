// A player asks for an account from the app; staff check the name and number, then switch it on.
// The request id is the same key the player's account will have, so the app opens by itself once the account exists.
const PH = /^7\d{9}$/, CODE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/, KEY = /^[0-9a-f]{40}$/;
const hits = new Map();
const often = (ip, now) => { const a = (hits.get(ip) || []).filter(t => now - t < 36e5); if (hits.size > 5000) hits.clear(); a.push(now); hits.set(ip, a); return a.length > 500; };   // a whole gym shares one address
export async function join(db, b, ip, now) {
  const J = (c, id) => { const r = db.row(c, id); return r == null ? null : JSON.parse(r); };
  const open = k => { const m = J('members', k); return m && !m.card && !m.blk; };
  if (b.n === undefined) {
    if (!KEY.test(b.k || '')) return [400, { e: 'bad-data' }];
    if (open(b.k)) return [200, { st: 'ok' }];
    const j = J('joins', b.k); return [200, j ? { st: j.st, why: j.why || '' } : { st: 'none' }];
  }
  const name = String(b.n || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim(), p = String(b.p || ''), code = String(b.c || '');
  if (name.length < 5 || name.length > 60 || !name.includes(' ') || !PH.test(p) || !CODE.test(code)) return [400, { e: 'bad-data' }];
  if (often(ip, now)) return [429, { e: 'too-many' }];
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('dzm|' + p + '|' + code)), k = [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 40);
  if (J('blocks', p)) return [200, { st: 'no', k, why: 'راجع الكابتن بالقاعة' }];   // blocked by staff: no request is made
  if (open(k)) return [200, { st: 'ok', k }];
  const L = db.span('joins', '').map(r => [r.id, JSON.parse(r.j)]), phone = '0' + p;
  if (!L.some(x => x[0] === k) && (L.length >= 1500 || L.filter(x => x[1].phone === phone).length >= 4)) return [429, { e: 'too-many' }];
  db.put('joins', k, JSON.stringify({ name, phone, code, st: 'new', at: now })); return [200, { st: 'new', k }];
}
