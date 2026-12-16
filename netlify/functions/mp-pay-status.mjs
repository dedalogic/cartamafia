// El cliente consulta aquí si su pago con el botón de Mercado Pago quedó aprobado.
// Si el aviso aún no llegó, se buscan los pagos de este pedido directamente en Mercado Pago.
import { json } from "./_auth.mjs";
import { getOrderByReference, statusKeyOk, publicOrderView } from "./_mafia-orders.mjs";
import { mpConfigured } from "./_mp.mjs";
import { searchPaymentsByRef, reconcilePayment } from "./_mafia-pay.mjs";

export default async (req) => {
  if (req.method !== "GET") return json({ error:"Método no permitido" }, 405);
  const url = new URL(req.url);
  let order = await getOrderByReference(url.searchParams.get("ref"));
  if (!order || !statusKeyOk(order, url.searchParams.get("key") || "")) return json({ error:"Pedido no encontrado" }, 404);
  let pay_state = order.status === "paid" ? "paid" : "none", pay_detail = "";
  if (order.status === "pending" && order.mp_preference_id && mpConfigured()){
    try {
      const pays = await searchPaymentsByRef(order.reference);
      // Estado del intento de pago: en revisión (hay que esperar), rechazado (puede reintentar) o sin pago.
      const st = x => String(x.status || "");
      if (pays.some(x => ["in_process", "pending", "authorized", "in_mediation"].includes(st(x)))) pay_state = "review";
      else if (pays.some(x => st(x) === "approved")) pay_state = "review";          // aprobado pero aún no acreditado/conciliado
      else if (pays.length && pays.every(x => ["rejected", "cancelled", "refunded", "charged_back"].includes(st(x)))){ pay_state = "rejected"; pay_detail = String(pays[0].status_detail || ""); }
      for (const pay of pays){
        const rec = await reconcilePayment(pay);
        if (rec.outcome === "paid" || rec.outcome === "already"){ order = await getOrderByReference(order.reference); pay_state = "paid"; break; }
        if (rec.outcome === "mismatch") return json({ ...publicOrderView(order), problem:"amount_mismatch" });
      }
    } catch (e){ console.error("pay-status search", e.message); }
  }
  return json({ ...publicOrderView(order), pay_state, pay_detail });
};
