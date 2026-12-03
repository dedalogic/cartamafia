import test from "node:test";
import assert from "node:assert/strict";
import { installStores } from "./mocks.mjs";
process.env.MAFIA_ADMIN_PASSWORD = "caja123";
installStores();
const F = "../netlify/functions/";
const L = await import(F + "_loyalty.mjs");
const O = await import(F + "_mafia-orders.mjs");
const P = await import(F + "_mafia-pay.mjs");
const { openStore } = await import(F + "_store.mjs");
test("pago Checkout Pro registra al cliente y sync recupera pedidos pagados sin ficha", async () => {
  const os = openStore(O.ORDERS_STORE);
  const mk = (ref, phone) => ({ reference:ref, short_code:ref, status:"pending", total:10000, created_at:new Date().toISOString(), customer:{ name:"Ana", phone }, cart:{ items:[{ id:"pepperoni", name:"Pepperoni", quantity:1 }] } });
  const r1 = "MAFIA-" + Date.now().toString(36).toUpperCase().padStart(8, "0") + "-AAAAAAA1", r2 = "MAFIA-" + (Date.now() + 5).toString(36).toUpperCase().padStart(8, "0") + "-AAAAAAA2";
  await os.setJSON("orders/" + r1, mk(r1, "+56933334444")); await os.setJSON("orders/" + r2, mk(r2, "+56955556666"));
  const res = await P.reconcilePayment({ external_reference:r1, status:"approved", status_detail:"accredited", transaction_amount:10000, id:111 });
  assert.equal(res.outcome, "paid");
  assert.equal((await L.getCustomer("933334444")).orders, 1);
  // pedido pagado por otro camino que no registró al cliente
  const o2 = await os.get("orders/" + r2, { type:"json" }); o2.status = "paid"; o2.paid_at = new Date().toISOString(); await os.setJSON("orders/" + r2, o2);
  assert.equal(await L.getCustomer("955556666"), null);
  const s = await L.syncRecent();
  assert.equal(s.added, 1);
  assert.equal((await L.getCustomer("955556666")).orders, 1);
  const ix = await L.readIndex(); assert.ok(ix["955556666"] && ix["933334444"]);
  assert.equal((await L.syncRecent()).added, 0);
});
