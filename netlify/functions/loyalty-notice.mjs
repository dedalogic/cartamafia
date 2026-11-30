// Público: aviso para el cliente que vuelve (cumpleaños o promo vigente). Se identifica con un pedido suyo (ref + clave). Nunca devuelve puntos.
import { json, readJson } from "./_auth.mjs";
import { getOrderByReference, statusKeyOk } from "./_mafia-orders.mjs";
import { noticeFor } from "./_loyalty.mjs";

export default async (req) => {
  if (req.method !== "POST") return json({ error:"Método no permitido" }, 405);
  const b = await readJson(req); if (!b) return json({ error:"Solicitud inválida" }, 400);
  const order = await getOrderByReference(b.ref);
  if (!order || !statusKeyOk(order, b.key || "") || order.status !== "paid") return json({ notice:null });
  return json({ notice:await noticeFor(order) });
};
