// Panel: clientes, acciones, reportes y club de puntos. Solo administrador.
import { json, readJson, checkAdmin } from "./_auth.mjs";
import { readCfg, saveCfg, readIndex, segmentOf, topDow, prefCat, getCustomerDetail, backfillBatch, backfillStatus, syncRecent, listPromos, savePromo, deletePromo, giftDone, buildReport, SEG } from "./_loyalty.mjs";

const ageOf = iso => iso ? Math.floor((Date.now() - new Date(iso + "T00:00:00Z").getTime()) / 31557600000) : null;
const daysToBirthday = iso => {
  if (!iso) return null;
  const now = new Date(), [, m, d] = iso.split("-").map(Number);
  let t = Date.UTC(now.getUTCFullYear(), m - 1, d); const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (t < today) t = Date.UTC(now.getUTCFullYear() + 1, m - 1, d);
  return Math.round((t - today) / 86400000);
};

export default async (req) => {
  if (req.method !== "POST") return json({ error:"Método no permitido" }, 405);
  const b = await readJson(req); const bad = checkAdmin(b); if (bad) return bad;
  try {
    switch (b.action){
      case "set": return json({ config:await saveCfg(b.config || {}) });
      case "sync": return json(await syncRecent({ days:Number(b.days) || 60 }));
      case "backfill": return json({ meta:await backfillBatch({ reset:!!b.reset }) });
      case "detail": return json({ customer:await getCustomerDetail(String(b.phone || "")) });
      case "report": return json(await buildReport({ from:b.from, to:b.to }));
      case "promos": return json({ promos:await listPromos() });
      case "promo_save": return json({ promo:await savePromo(b.promo || {}) });
      case "promo_delete": await deletePromo(String(b.id || "")); return json({ ok:true });
      case "gift_done": await giftDone(String(b.phone || ""), String(b.tag || "").slice(0, 40)); return json({ ok:true });
    }
    // lista por defecto (y arranque automático de la importación del historial)
    let meta = await backfillStatus();
    if (!meta || !meta.done) meta = await backfillBatch();
    if (meta && meta.done && (!meta.synced_at || Date.now() - Date.parse(meta.synced_at) > 120000)){ try { await syncRecent(); } catch (e){ console.error("sync", e.message); } }
    const config = await readCfg(), rows = await readIndex(), now = Date.now();
    const customers = Object.values(rows).map(r => ({
      phone:r.p, name:r.n, orders:r.o, spent:r.s, first_at:r.f, last_at:r.l, seg:segmentOf(r, now), age:ageOf(r.bd), birth:r.bd, bday_in:daysToBirthday(r.bd),
      top:r.k, dow:topDow(r), pref:prefCat(r), cats:r.c, points:r.pt, gifts:r.g
    })).sort((x, y) => y.last_at.localeCompare(x.last_at));
    return json({ config, customers, meta, rules:SEG, promos:await listPromos() });
  } catch (e){ return json({ error:e.message || "Error" }, 500); }
};
