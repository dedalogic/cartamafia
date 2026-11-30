// Público: el cliente anota su cumpleaños (autorizado con la clave del pedido). Funciona aunque el club de puntos esté apagado.
import { json, readJson } from "./_auth.mjs";
import { getOrderByReference, statusKeyOk } from "./_mafia-orders.mjs";
import { phoneKey, parseBirth, setBirth, skipBirth, getCustomer } from "./_loyalty.mjs";

export default async (req) => {
  if (req.method !== "POST") return json({ error:"Método no permitido" }, 405);
  const b = await readJson(req); if (!b) return json({ error:"Solicitud inválida" }, 400);
  const order = await getOrderByReference(b.ref);
  if (!order || !statusKeyOk(order, b.key || "") || order.status !== "paid") return json({ error:"Pedido no encontrado" }, 404);
  const k = phoneKey(order.customer?.phone); if (!k) return json({ error:"Sin teléfono" }, 400);
  if (b.ask){ const c = await getCustomer(k); return json({ ask: !!c && c.orders >= 2 && !c.birth && (c.birth_skips || 0) < 2 }); }
  if (b.skip){ await skipBirth(k); return json({ ok:true }); }
  const iso = parseBirth(b.birth);
  if (!iso) return json({ error:"Revisa la fecha." }, 400);
  return (await setBirth(k, iso)) ? json({ ok:true }) : json({ error:"Inténtalo de nuevo." }, 409);
};
