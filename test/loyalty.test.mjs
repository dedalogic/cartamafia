import test from "node:test";
import assert from "node:assert/strict";
import { installStores } from "./mocks.mjs";
process.env.MAFIA_ADMIN_PASSWORD = "caja123";
const stores = installStores();
const F = "../netlify/functions/";
const L = await import(F + "_loyalty.mjs");
const admin = (await import(F + "loyalty-admin.mjs")).default;
const { openStore } = await import(F + "_store.mjs");
const post = (fn, body) => fn(new Request("https://x.test/x", { method:"POST", headers:{ "content-type":"application/json" }, body:JSON.stringify(body) }));
const ago = d => new Date(Date.now() - d * 86400000).toISOString();
const ord = (ref, phone, total, at, items = [{ id:"pepperoni", name:"Pepperoni", quantity:1, total_amount:total }]) => ({ reference:ref, status:"paid", paid_at:at, created_at:at, total, customer:{ name:"Ana", phone }, cart:{ items } });

test("registro siempre activo: guarda cliente aunque el club esté apagado y no suma puntos", async () => {
  const r = await L.registerOrder(ord("r1", "+56911112222", 12000, ago(1)));
  assert.equal(r.customer.orders, 1); assert.equal(r.customer.points, 0);
  assert.equal(await L.ticketView({ status:"paid", total:12000, customer:{ phone:"+56911112222" } }), null);
  await L.registerOrder(ord("r1", "+56911112222", 12000, ago(1)));           // idempotente
  assert.equal((await L.getCustomer("911112222")).orders, 1);
});
test("segmentos y fecha de cumpleaños", async () => {
  for (let i = 0; i < 5; i++) await L.registerOrder(ord("s" + i, "+56922223333", 10000, ago(5 + i)));
  const rows = await L.readIndex();
  assert.equal(L.segmentOf(rows["922223333"]), "estrella");
  assert.equal(L.segmentOf({ ...rows["911112222"], l:ago(60) }), "riesgo");
  assert.equal(L.segmentOf({ ...rows["911112222"], l:ago(120) }), "olvidado");
  assert.equal(L.parseBirth("05/03/1990"), "1990-03-05"); assert.equal(L.parseBirth("31/02/1990"), null); assert.equal(L.parseBirth("01/01/2024"), null);
});
test("aviso de cumpleaños sin regalo configurado y promo para olvidados", async () => {
  const t = new Date(), iso = `1990-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
  await L.setBirth("911112222", iso);
  const n = await L.noticeFor({ customer:{ phone:"+56911112222" } });
  assert.equal(n.kind, "birthday"); assert.match(n.body, /regalo sorpresa/); assert.ok(!/punto/i.test(JSON.stringify(n)));
  await L.setBirth("911112222", "1990-01-01"); await L.setBirth("911112222", null);
  await L.savePromo({ aud:"todos", name:"Hoy", offer:{ type:"regalo", text:"Bebida" } });
  assert.equal((await L.noticeFor({ customer:{ phone:"+56911112222" } })).kind, "promo");
});
test("importación del historial desde mafia-orders y reporte", async () => {
  const os = openStore("mafia-orders");
  await os.setJSON("orders/a-1", ord("a-1", "+56933334444", 9000, ago(3)));
  await os.setJSON("orders/a-2", ord("a-2", "+56933334444", 9000, ago(2)));
  await os.setJSON("orders/a-3", { ...ord("a-3", "+56955556666", 5000, ago(2)), status:"pending" });
  const m = await L.backfillBatch({ reset:true }); assert.equal(m.done, true);
  const rows = await L.readIndex(); assert.equal(rows["933334444"].o, 2); assert.ok(!rows["955556666"]);
  const to = new Date().toISOString().slice(0, 10), from = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
  const rep = await L.buildReport({ from, to });
  assert.equal(rep.kpis.orders, 2); assert.equal(rep.kpis.revenue, 18000);
});
test("endpoint admin exige clave y devuelve clientes", async () => {
  assert.equal((await post(admin, {})).status, 401);
  const j = await (await post(admin, { password:"caja123" })).json();
  assert.ok(j.customers.length >= 1); assert.equal(j.config.gift, "");
});
