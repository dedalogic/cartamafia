// Clientes de MAFIA (Netlify Blobs, store "mafia-loyalty").
//  - REGISTRO DE CLIENTES: siempre activo. Cada pedido pagado actualiza la ficha del cliente (teléfono = ID).
//  - CLUB DE PUNTOS: apagado por defecto. Mientras esté apagado el cliente NO ve puntos ni premios; solo se acumulan en silencio los datos.
//  - Segmentos, patrón de compra, promos y reportes se calculan a partir de ese registro.
import { openStore } from "./_store.mjs";
import { CATOF, IDX } from "./_menu.mjs";

export const LOYALTY_STORE = "mafia-loyalty";
const ORDERS_STORE = "mafia-orders";
export const DEFAULT_CFG = { enabled:false, per:1000, goal:100, gift:"", prize:"Slice + Bebida gratis", fiel_orders:5 };
const TZ = "America/Santiago";
const store = () => openStore(LOYALTY_STORE);

/* ---------------- configuración ---------------- */
export async function readCfg(){
  try { const c = await store().get("config", { type:"json", consistency:"strong" }); return { ...DEFAULT_CFG, ...(c || {}) }; }
  catch { return { ...DEFAULT_CFG }; }
}
export async function saveCfg(patch){
  const cur = await readCfg(), n = { ...cur };
  const wasOn = !!cur.enabled;
  if (typeof patch.enabled === "boolean") n.enabled = patch.enabled;
  const num = (v, lo, hi) => { v = Math.round(Number(v)); return Number.isFinite(v) && v >= lo && v <= hi ? v : null; };
  const per = num(patch.per, 100, 100000), goal = num(patch.goal, 1, 100000), fo = num(patch.fiel_orders, 1, 1000);
  if (per) n.per = per; if (goal) n.goal = goal; if (fo) n.fiel_orders = fo;
  if (typeof patch.prize === "string" && patch.prize.trim()) n.prize = patch.prize.trim().slice(0, 80);
  if (typeof patch.gift === "string") n.gift = patch.gift.trim().slice(0, 80);       // puede quedar vacío: el aviso dice "un regalo sorpresa"
  await store().setJSON("config", n);
  if (n.enabled && (!wasOn || per)) { try { await recalcPoints(n); } catch (e){ console.error("recalcPoints", e.message); } }   // al encender, los puntos parten desde lo ya gastado
  return n;
}

/* ---------------- utilidades ---------------- */
// El teléfono es el ID del cliente: últimos 9 dígitos (formato chileno 9XXXXXXXX).
export function phoneKey(p){ const d = String(p || "").replace(/\D/g, ""); return d.length >= 9 ? d.slice(-9) : ""; }
const ckey = k => `c/${k}`;
export async function getCustomer(k){ return k ? await store().get(ckey(k), { type:"json", consistency:"strong" }) : null; }

const WD = { Mon:0, Tue:1, Wed:2, Thu:3, Fri:4, Sat:5, Sun:6 };
const fmt = new Intl.DateTimeFormat("en-GB", { timeZone:TZ, weekday:"short", hour:"2-digit", hourCycle:"h23", year:"numeric", month:"2-digit", day:"2-digit" });
export function localParts(iso){
  const p = Object.fromEntries(fmt.formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return { day:`${p.year}-${p.month}-${p.day}`, dow:WD[p.weekday] ?? 0, h:(+p.hour) % 24 };
}
export const bandOf = h => h < 16 ? 0 : h < 19 ? 1 : 2;                 // 0 almuerzo · 1 tarde · 2 noche
const DAY = 86400000;
const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
const catOf = id => { const c = CATOF[id]; return c === "pizzas" ? "pizza" : (c === "pastas" || c === "nuestras-pastas") ? "pasta" : c === "combos" ? "combo" : "otro"; };

/* ---------------- segmentos ---------------- */
export const SEG = { star_orders:5, freq_orders:3, risk_days:45, lost_days:90 };
export function segmentOf(r, now = Date.now()){
  const days = (now - Date.parse(r.l)) / DAY;
  if (days > SEG.lost_days) return "olvidado";
  if (days > SEG.risk_days) return "riesgo";
  if (r.o >= SEG.star_orders) return "estrella";
  if (r.o >= SEG.freq_orders) return "frecuente";
  return "nuevo";
}
export const topDow = r => { const m = Math.max(...r.d); return m >= 2 ? r.d.indexOf(m) : -1; };          // día habitual (mínimo 2 pedidos ese día)
export const prefCat = r => { const t = r.c.pizza + r.c.pasta; if (t < 2) return ""; return r.c.pizza / t >= .6 ? "pizza" : r.c.pasta / t >= .6 ? "pasta" : ""; };

/* ---------------- ficha del cliente ---------------- */
const newCustomer = (k, when) => ({ phone:k, name:"", birth:null, birth_skips:0, points:0, spent:0, orders:0, refs:[], likes:{}, first_at:when,
  last_at:when, last_earned:null, cats:{ pizza:0, pasta:0, combo:0, otro:0 }, dow:[0,0,0,0,0,0,0], band:[0,0,0], star_at:null, recovered:[], gifts:{}, log:[] });

// Fila compacta que va al índice (lo que usa el panel para listar y segmentar).
export function rowOf(c){
  const top = Object.entries(c.likes || {}).sort((x, y) => y[1] - x[1]).slice(0, 3).map(e => e[0]);
  return { p:c.phone, n:c.name || "", o:c.orders, s:c.spent, f:c.first_at, l:c.last_at, st:c.star_at || null, rc:c.recovered || [],
    c:c.cats, d:c.dow, b:c.band, k:top, bd:c.birth || null, pt:c.points || 0, g:c.gifts || {} };
}

const MAXTRY = 8;
async function rmw(key, mutate, init){
  const s = store();
  for (let i = 0; i < MAXTRY; i++){
    const r = await s.getWithMetadata(key, { type:"json", consistency:"strong" });
    const cur = r?.data ?? init();
    const out = mutate(cur);
    if (out === false) return null;
    const w = await s.setJSON(key, cur, r ? { onlyIfMatch:r.etag } : { onlyIfNew:true });
    if (w.modified) return cur;
  }
  return null;
}

const newCtx = () => ({ rows:new Map(), aggs:new Map() });
function aggAdd(agg, order, c, isNew, when){
  const lp = localParts(when), d = (agg.days[lp.day] ||= { o:0, r:0, n:0, x:0, b:[0,0,0], u:[] });
  d.o += 1; d.r += order.total || 0; if (isNew) d.n += 1; else d.x += 1; d.b[bandOf(lp.h)] += 1;
  if (!d.u.includes(c.phone)) d.u.push(c.phone);
  d.i ||= {};
  for (const it of (order.cart?.items || [])){ const x = (d.i[it.id] ||= [0, 0]); x[0] += it.quantity || 1; x[1] += it.total_amount || 0; }
}
const monthOf = when => localParts(when).day.slice(0, 7);

// Registra un pedido pagado en la ficha del cliente. Idempotente (la misma referencia no se cuenta dos veces).
export async function registerOrder(order, { ctx } = {}){
  const k = phoneKey(order?.customer?.phone); if (!k) return null;
  const cfg = await readCfg(), s = store(), when = order.paid_at || order.created_at || new Date().toISOString();
  let result = null;
  for (let i = 0; i < MAXTRY; i++){
    const r = await s.getWithMetadata(ckey(k), { type:"json", consistency:"strong" });
    const c = r?.data || newCustomer(k, when);
    if (c.refs.includes(order.reference)) return { customer:c, fresh:false };
    const prev = r?.data ? c.last_at : null;
    c.name = order.customer.name || c.name;
    c.orders += 1; c.spent += order.total || 0;
    c.refs = [...c.refs, order.reference].slice(-200);
    if (prev && daysBetween(prev, when) > SEG.lost_days) c.recovered = [...(c.recovered || []), when].slice(-5);
    if (!prev || when > c.last_at) c.last_at = when;
    if (!c.first_at || when < c.first_at) c.first_at = when;
    if (c.orders === SEG.star_orders && !c.star_at) c.star_at = when;
    const earned = Math.floor((order.total || 0) / cfg.per);
    if (cfg.enabled){ c.points += earned; c.last_earned = { ref:order.reference, points:earned }; }
    const lp = localParts(when);
    c.dow[lp.dow] += 1; c.band[bandOf(lp.h)] += 1;
    const items = (order.cart?.items || []);
    for (const it of items){ const q = it.quantity || 1; c.likes[it.name] = (c.likes[it.name] || 0) + q; c.cats[catOf(it.id)] += q; }
    c.log = [...(c.log || []), { r:order.reference, t:when, v:order.total || 0, i:items.map(it => [it.name, it.quantity || 1]) }].slice(-60);
    const w = await s.setJSON(ckey(k), c, r ? { onlyIfMatch:r.etag } : { onlyIfNew:true });
    if (w.modified){ result = { customer:c, fresh:true, isNew:c.orders === 1 }; break; }
  }
  if (!result) return null;
  const row = rowOf(result.customer), mk = monthOf(when);
  if (ctx){
    ctx.rows.set(k, row);
    let a = ctx.aggs.get(mk); if (!a){ a = (await s.get(`agg/${mk}`, { type:"json" })) || { days:{} }; ctx.aggs.set(mk, a); }
    aggAdd(a, order, result.customer, result.isNew, when);
  } else {
    try {
      await rmw("index", ix => { ix.rows[k] = row; }, () => ({ rows:{} }));
      await rmw(`agg/${mk}`, a => { aggAdd(a, order, result.customer, result.isNew, when); }, () => ({ days:{} }));
    } catch (e){ console.error("loyalty index", e.message); }
  }
  return result;
}
async function flushCtx(ctx){
  const s = store();
  if (ctx.rows.size) await rmw("index", ix => { for (const [k, v] of ctx.rows) ix.rows[k] = v; }, () => ({ rows:{} }));
  for (const [mk, a] of ctx.aggs) await s.setJSON(`agg/${mk}`, a);
}

// Compatibilidad: así se llama desde markOrderPaid. Ahora SIEMPRE registra al cliente (los puntos solo suman si el club está encendido).
export async function awardForOrder(order){ return registerOrder(order); }

// Lo que ve el cliente en su ticket: solo si el club de puntos está encendido.
export async function ticketView(order){
  const cfg = await readCfg(); if (!cfg.enabled || order.status !== "paid") return null;
  const c = await getCustomer(phoneKey(order.customer?.phone));
  if (!c) return null;
  const earned = Math.floor((order.total || 0) / cfg.per);
  return { points:c.points, earned, goal:cfg.goal, prize:cfg.prize, gift:cfg.gift, ask_birth:!c.birth && (c.birth_skips || 0) < 2 };
}

async function recalcPoints(cfg){
  const s = store(), { blobs } = await s.list({ prefix:"c/" }), rows = {};
  for (const b of blobs){
    const c = await s.get(b.key, { type:"json", consistency:"strong" }); if (!c) continue;
    c.points = Math.floor((c.spent || 0) / cfg.per); await s.setJSON(b.key, c); rows[c.phone] = rowOf(c);
  }
  await rmw("index", ix => { Object.assign(ix.rows, rows); }, () => ({ rows:{} }));
}

/* ---------------- cumpleaños ---------------- */
// "DD/MM/AAAA" -> "AAAA-MM-DD" o null si no es una fecha real y razonable.
export function parseBirth(v){
  const m = /^(\d{1,2})\D+(\d{1,2})\D+(\d{4})$/.exec(String(v || "").trim()); if (!m) return null;
  const d = +m[1], mo = +m[2], y = +m[3], dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  const age = (Date.now() - dt.getTime()) / 31557600000;
  if (age < 5 || age > 110) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
async function patchCustomer(k, fn){
  const s = store();
  for (let i = 0; i < MAXTRY; i++){
    const r = await s.getWithMetadata(ckey(k), { type:"json", consistency:"strong" }); if (!r) return false;
    if (fn(r.data) === false) return true;
    if ((await s.setJSON(ckey(k), r.data, { onlyIfMatch:r.etag })).modified){
      try { await rmw("index", ix => { ix.rows[k] = rowOf(r.data); }, () => ({ rows:{} })); } catch {}
      return true;
    }
  }
  return false;
}
export const setBirth = (k, iso) => patchCustomer(k, c => { c.birth = iso; });
export const skipBirth = k => patchCustomer(k, c => { c.birth_skips = (c.birth_skips || 0) + 1; });
// La cajera/admin marca que ya se entregó el regalo de este año (o de una promo).
export const giftDone = (k, tag) => patchCustomer(k, c => { c.gifts = { ...(c.gifts || {}), [tag]:new Date().toISOString() }; });

/* ---------------- lectura para el panel ---------------- */
export async function listCustomers(){
  const s = store(), { blobs } = await s.list({ prefix:"c/" }), out = [];
  for (const b of blobs){ const c = await s.get(b.key, { type:"json", consistency:"strong" }); if (c) out.push(c); }
  return out;
}
export async function readIndex(){ return (await store().get("index", { type:"json", consistency:"strong" }))?.rows || {}; }

export async function getCustomerDetail(k){
  const c = await getCustomer(k); if (!c) return null;
  const log = (c.log || []).slice(-12).reverse(), os = openStore(ORDERS_STORE);
  const orders = [];
  for (const l of log){
    let o = null;
    try { o = l.r ? await os.get("orders/" + l.r, { type:"json" }) : null; } catch { o = null; }
    const rt = o && o.ratings && Array.isArray(o.ratings.items) ? o.ratings : null;
    orders.push({ r:l.r || "", code:o ? (o.short_code || "") : "", t:l.t, v:l.v, st:o ? (o.status || "") : "", dt:o ? (o.delivery_type || "") : "",
      items:(l.i || []).map(x => [x[0], x[1]]),
      rating:rt ? { at:rt.at || "", items:rt.items.map(x => ({ name:x.name || "", stars:+x.stars || 0, comment:x.comment || "" })) } : null });
  }
  return { phone:c.phone, name:c.name, birth:c.birth, orders:c.orders, spent:c.spent, first_at:c.first_at, last_at:c.last_at,
    cats:c.cats, dow:c.dow, band:c.band, likes:c.likes, log:(c.log || []).slice(-8).reverse(), recent:orders, gifts:c.gifts || {}, points:c.points || 0 };
}

/* ---------------- importación del historial (por tandas, retoma sola) ---------------- */
export async function backfillBatch({ reset = false, budgetMs = 6500 } = {}){
  const s = store(), os = openStore(ORDERS_STORE);
  let meta = reset ? null : await s.get("meta", { type:"json", consistency:"strong" });
  if (reset){
    for (const pre of ["c/", "agg/"]) for (const b of (await s.list({ prefix:pre })).blobs) await s.delete(b.key);
    await s.delete("index");
  }
  if (!meta) meta = { cursor:"", done:false, processed:0, total:null, started_at:new Date().toISOString() };
  if (meta.done) return meta;
  const keys = (await os.list({ prefix:"orders/" })).blobs.map(b => b.key).sort();
  meta.total = keys.length;
  const t0 = Date.now(), ctx = newCtx();
  for (const key of keys){
    if (key <= meta.cursor) continue;
    if (Date.now() - t0 > budgetMs) break;
    const o = await os.get(key, { type:"json", consistency:"strong" });
    if (o && o.status === "paid") await registerOrder(o, { ctx });
    meta.cursor = key; meta.processed += 1;
  }
  await flushCtx(ctx);
  if (!keys.length || meta.cursor >= keys[keys.length - 1]){ meta.done = true; meta.finished_at = new Date().toISOString(); }
  await s.setJSON("meta", meta);
  return meta;
}
// Pone al día a los clientes de los últimos días (idempotente): registra pedidos pagados que no quedaron en la ficha y repara el índice.
export async function syncRecent({ days = 21, budgetMs = 6000 } = {}){
  const s = store(), os = openStore(ORDERS_STORE), since = Date.now() - days * 86400000, t0 = Date.now(), ctx = newCtx();
  const keys = (await os.list({ prefix:"orders/" })).blobs.map(b => b.key).sort().reverse();
  let added = 0;
  for (const key of keys){
    const t = parseInt(key.slice(7).split("-")[1], 36);
    if (Number.isFinite(t) && t < since - 86400000) break;
    if (Date.now() - t0 > budgetMs) break;
    const o = await os.get(key, { type:"json", consistency:"strong" });
    if (!o || o.status !== "paid") continue;
    const r = await registerOrder(o, { ctx });
    if (r){ if (r.fresh) added++; else { const k = phoneKey(o.customer && o.customer.phone); if (k) ctx.rows.set(k, rowOf(r.customer)); } }
  }
  await flushCtx(ctx);
  const meta = (await s.get("meta", { type:"json", consistency:"strong" })) || {};
  meta.synced_at = new Date().toISOString();
  await s.setJSON("meta", meta);
  return { added };
}
export async function backfillStatus(){ return (await store().get("meta", { type:"json", consistency:"strong" })) || null; }

/* ---------------- promos ---------------- */
// Una promo: { id, aud, name, offer:{type:"regalo"|"descuento"|"2x1", text}, cond:"any"|"min"|"pizza", cond_value, day, until, active, web, created_at }
export const AUDIENCES = ["olvidado", "riesgo", "estrella", "frecuente", "nuevo", "pizza", "pasta", "habito", "todos"];
export async function listPromos(){ return (await store().get("promos", { type:"json", consistency:"strong" })) || []; }
export async function savePromo(p){
  const aud = AUDIENCES.includes(p.aud) ? p.aud : "todos";
  const type = ["regalo", "descuento", "2x1"].includes(p.offer?.type) ? p.offer.type : "regalo";
  const clean = {
    id:typeof p.id === "string" && /^[a-z0-9-]{3,40}$/.test(p.id) ? p.id : "p-" + Date.now().toString(36),
    aud, name:String(p.name || "").trim().slice(0, 60) || "Promo",
    offer:{ type, text:String(p.offer?.text || "").trim().slice(0, 80) },
    cond:["any", "min", "pizza"].includes(p.cond) ? p.cond : "any",
    cond_value:Math.max(0, Math.min(1000000, Math.round(Number(p.cond_value) || 0))),
    day:Number.isInteger(p.day) && p.day >= 0 && p.day <= 6 ? p.day : 4,
    until:/^\d{4}-\d{2}-\d{2}$/.test(p.until || "") ? p.until : "",
    active:p.active !== false, web:p.web !== false, created_at:p.created_at || new Date().toISOString()
  };
  const list = await listPromos(), i = list.findIndex(x => x.id === clean.id);
  if (i >= 0) list[i] = { ...list[i], ...clean }; else list.push(clean);
  await store().setJSON("promos", list);
  return clean;
}
export async function deletePromo(id){ await store().setJSON("promos", (await listPromos()).filter(p => p.id !== id)); }

const fmtCL = iso => { const [y, m, d] = iso.split("-"); return `${+d}/${+m}/${y}`; };
function promoApplies(p, r, todayLocal){
  if (!p.active || !p.web) return false;
  if (p.until && todayLocal.day > p.until) return false;
  const seg = segmentOf(r);
  switch (p.aud){
    case "todos": return true;
    case "olvidado": case "riesgo": case "estrella": case "frecuente": case "nuevo": return seg === p.aud;
    case "pizza": return prefCat(r) === "pizza";
    case "pasta": return prefCat(r) === "pasta";
    case "habito": return todayLocal.dow === p.day && topDow(r) === p.day;
    default: return false;
  }
}
const promoText = p => {
  const t = p.offer.text;
  const title = p.offer.type === "regalo" ? "Tenemos un regalo para ti" : p.offer.type === "descuento" ? (t ? `${t} de descuento hoy` : "Tenemos un descuento para ti") : "Tenemos un 2x1 para ti";
  const cond = p.cond === "min" && p.cond_value ? `En compras desde $${p.cond_value.toLocaleString("es-CL")}` : p.cond === "pizza" ? "En pizzas" : "En tu pedido de hoy";
  const body = p.offer.type === "regalo" ? `${t || "Regalo sorpresa"}. ${cond}.` : p.offer.type === "2x1" ? `${t || "2x1"}. ${cond}.` : `${cond}.`;
  return { title, body: body + (p.until ? ` Hasta el ${fmtCL(p.until)}.` : "") };
};

// Lo que la carta le muestra al cliente que vuelve (cumpleaños o promo vigente). Nunca muestra puntos.
export async function noticeFor(order){
  const k = phoneKey(order?.customer?.phone); if (!k) return null;
  const c = await getCustomer(k); if (!c) return null;
  const cfg = await readCfg(), lp = localParts(new Date().toISOString());
  if (c.birth){
    const [y, m, d] = c.birth.split("-"), [ty, tm, td] = lp.day.split("-");
    if (m === tm && d === td && !(c.gifts || {})[`bday-${ty}`])
      return { kind:"birthday", title:"¡Feliz cumpleaños!", body:cfg.gift ? `Tu regalo: ${cfg.gift}. Pídelo en caja con tu código.` : "Te tenemos un regalo sorpresa. Pídelo en caja con tu código.", code:`MAFIA-${k.slice(-4)}` };
  }
  const r = rowOf(c);
  for (const p of await listPromos()) if (promoApplies(p, r, lp)){ const t = promoText(p); return { kind:"promo", id:p.id, title:t.title, body:t.body }; }
  return null;
}

/* ---------------- reportes ---------------- */
const dayList = (from, to) => { const out = []; for (let t = Date.parse(from + "T12:00:00Z"); t <= Date.parse(to + "T12:00:00Z"); t += DAY) out.push(new Date(t).toISOString().slice(0, 10)); return out; };
const dowOfDay = day => (new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7;
async function readAggDays(from, to){
  const s = store(), months = [...new Set(dayList(from, to).map(d => d.slice(0, 7)))], days = {};
  for (const m of months){ const a = await s.get(`agg/${m}`, { type:"json", consistency:"strong" }); if (a) Object.assign(days, a.days); }
  return Object.fromEntries(Object.entries(days).filter(([d]) => d >= from && d <= to));
}
function periodStats(days, rows){
  const list = Object.values(days), orders = list.reduce((a, d) => a + d.o, 0), rev = list.reduce((a, d) => a + d.r, 0);
  const act = new Set(list.flatMap(d => d.u)), arr = [...act].map(p => rows[p]).filter(Boolean);
  const rec = arr.length ? Math.round(arr.filter(r => r.o >= 2).length * 100 / arr.length) : 0;
  const gaps = arr.filter(r => r.o >= 2).map(r => daysBetween(r.f, r.l) / (r.o - 1)), gap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
  return { active:act.size, orders, revenue:rev, ticket:orders ? Math.round(rev / orders) : 0, recompra:rec, gap:Math.round(gap * 10) / 10 };
}
export async function buildReport({ from, to }){
  const ok = x => /^\d{4}-\d{2}-\d{2}$/.test(x || "");
  if (!ok(from) || !ok(to) || from > to) throw new Error("Rango de fechas inválido");
  const n = dayList(from, to).length; if (n > 400) throw new Error("Rango demasiado largo");
  const rows = await readIndex();
  const prevTo = new Date(Date.parse(from + "T12:00:00Z") - DAY).toISOString().slice(0, 10), prevFrom = new Date(Date.parse(prevTo + "T12:00:00Z") - (n - 1) * DAY).toISOString().slice(0, 10);
  const days = await readAggDays(from, to), prev = await readAggDays(prevFrom, prevTo);
  const cur = periodStats(days, rows), pre = periodStats(prev, rows);
  // semanas (lunes a domingo)
  const weeks = {};
  for (const [day, d] of Object.entries(days)){
    const t = Date.parse(day + "T12:00:00Z"), mon = new Date(t - dowOfDay(day) * DAY).toISOString().slice(0, 10);
    const w = (weeks[mon] ||= { week:mon, nuevos:0, recurrentes:0 }); w.nuevos += d.n; w.recurrentes += d.x;
  }
  const heat = Array.from({ length:7 }, () => [0, 0, 0]);
  for (const [day, d] of Object.entries(days)) d.b.forEach((v, i) => { heat[dowOfDay(day)][i] += v; });
  // retención: clientes cuya primera compra cae en el rango
  const cohort = Object.values(rows).filter(r => { const d = localParts(r.f).day; return d >= from && d <= to; }), tot = cohort.length;
  const pc = k => tot ? Math.round(cohort.filter(r => r.o >= k).length * 100 / tot) : 0;
  // movimiento
  const inR = iso => { const d = localParts(iso).day; return d >= from && d <= to; }, plus = (iso, nd) => new Date(Date.parse(iso) + nd * DAY).toISOString();
  const mv = { recuperados:0, a_riesgo:0, olvidados:0, estrellas:0 };
  for (const r of Object.values(rows)){
    mv.recuperados += (r.rc || []).filter(inR).length;
    if (inR(plus(r.l, SEG.risk_days))) mv.a_riesgo += 1;
    if (inR(plus(r.l, SEG.lost_days))) mv.olvidados += 1;
    if (r.st && inR(r.st)) mv.estrellas += 1;
  }
  // categorías por segmento
  const mix = {};
  for (const r of Object.values(rows)){ const sg = segmentOf(r), m = (mix[sg] ||= { pizza:0, pasta:0, combo:0 }); m.pizza += r.c.pizza; m.pasta += r.c.pasta; m.combo += r.c.combo; }
  // ventas por producto (con foto del menú cuando existe)
  const sumI = ds => { const m = {}; for (const d of Object.values(ds)) for (const [id, v] of Object.entries(d.i || {})){ const x = (m[id] ||= [0, 0]); x[0] += v[0]; x[1] += v[1]; } return m; };
  const im = sumI(days), cats = {};
  const prods = Object.entries(im).map(([id, v]) => { const it = IDX[id], c = CATOF[id] || "otros"; cats[c] = (cats[c] || 0) + v[1]; return { id, name:it?.name || id, cat:c, img:it?.img || "", units:v[0], revenue:v[1] }; }).filter(p => IDX[p.id]).sort((a, b) => b.units - a.units);
  const totRev = Object.values(cats).reduce((a, b) => a + b, 0);
  const sales = { top:prods.slice(0, 12), low:prods.filter(p => p.units > 0).slice(-5).reverse(), cats:Object.entries(cats).map(([c, v]) => ({ cat:c, pct:totRev ? Math.round(v * 100 / totRev) : 0, img:(prods.find(p => p.cat === c) || {}).img || "" })).sort((a, b) => b.pct - a.pct), units:prods.reduce((a, p) => a + p.units, 0) };
  const delta = (a, b) => b ? Math.round((a - b) * 1000 / b) / 10 : null;
  return { from, to, days:n, kpis:{ ...cur, prev:pre, d_active:delta(cur.active, pre.active), d_ticket:cur.ticket - pre.ticket, d_recompra:cur.recompra - pre.recompra, d_gap:Math.round((cur.gap - pre.gap) * 10) / 10 },
    weeks:Object.values(weeks).sort((a, b) => a.week.localeCompare(b.week)), heat, retention:{ nuevos:tot, p2:pc(2), p3:pc(3), p5:pc(5) }, movement:mv, mix, sales };
}
