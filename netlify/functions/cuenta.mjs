// Cuenta del cliente con Google: sus pedidos y su cumpleaños quedan guardados y se ven desde cualquier aparato.
// Comprar sin cuenta sigue funcionando igual. Solo se guarda: id de Google, correo, nombre, cumpleaños y pedidos vinculados.
//   POST { op:"login", credential, pedidos?, birth? }   verifica el token de Google; devuelve sesión + pedidos
//   POST { op:"me", token }                              perfil y pedidos de la sesión
//   POST { op:"vincular", token, pedidos?, birth? }      agrega pedidos ({reference,key}) y cumpleaños a la cuenta
import { createHmac, timingSafeEqual } from "node:crypto";
import { json, readJson } from "./_auth.mjs";
import { openStore } from "./_store.mjs";
import { phoneKey, getCustomer, setBirth, parseBirth } from "./_loyalty.mjs";
import { getOrderByReference, statusKeyOk, shortCode } from "./_mafia-orders.mjs";

const CLIENT_ID = "581103414357-t7g02g2gfllag0gcgejapp0nikk3qtf7.apps.googleusercontent.com";
const SESION_MS = 60 * 864e5, MAX = 40;
const b64 = s => Buffer.from(s).toString("base64url");
const firmar = (p, key) => { const x = b64(JSON.stringify(p)); return x + "." + createHmac("sha256", key).update(x).digest("base64url"); };
function leer(token, key, now){
  const [x, s] = String(token || "").split("."); if (!x || !s) return null;
  const e = createHmac("sha256", key).update(x).digest("base64url");
  if (e.length !== s.length || !timingSafeEqual(Buffer.from(e), Buffer.from(s))) return null;
  try { const p = JSON.parse(Buffer.from(x, "base64url").toString()); return p.exp > now ? p : null; } catch { return null; }
}
async function verificarGoogle(credential, id){
  const r = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(credential));
  if (!r.ok) return null;
  const p = await r.json();
  if (p.aud !== id || !/^(https:\/\/)?accounts\.google\.com$/.test(p.iss || "") || String(p.email_verified) !== "true" || !p.sub) return null;
  return { sub:p.sub, email:p.email, name:p.name || p.given_name || "" };
}
const birthOk = v => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || "")); if (!m) return null; const d = +m[1], mo = +m[2], y = +m[3], dt = new Date(Date.UTC(y, mo - 1, d)); if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null; const age = (Date.now() - dt.getTime()) / 31557600000; return age >= 5 && age <= 110 ? m[0] : null; };

export async function handle(req, cuentas, env, deps = {}){
  if (req.method !== "POST") return json({ error:"Método no permitido" }, 405);
  const b = await readJson(req); if (!b) return json({ error:"Datos inválidos" }, 400);
  const key = env.MAFIA_SESSION_SECRET || env.MAFIA_ADMIN_PASSWORD;
  if (!key) return json({ error:"Falta configurar el servidor" }, 503);
  const now = deps.ahora ? deps.ahora() : Date.now(), id = env.GOOGLE_CLIENT_ID || CLIENT_ID;
  const getOrder = deps.getOrder || getOrderByReference;
  let sub, acc;
  if (b.op === "login"){
    const g = await (deps.verificar || verificarGoogle)(String(b.credential || ""), id);
    if (!g) return json({ error:"No se pudo iniciar sesión con Google" }, 401);
    sub = g.sub; acc = (await cuentas.get("c/" + sub, { type:"json" })) || { pedidos:[] };
    if (!acc.creado) acc.creado = now;
    acc.email = g.email; acc.name = g.name;
  } else if (b.op === "me" || b.op === "vincular"){
    const s = leer(b.token, key, now); if (!s) return json({ error:"Sesión vencida" }, 401);
    sub = s.sub; acc = (await cuentas.get("c/" + sub, { type:"json" })) || { pedidos:[] };
  } else return json({ error:"Operación desconocida" }, 400);

  if (b.op === "login" || b.op === "vincular"){
    for (const p of (Array.isArray(b.pedidos) ? b.pedidos : []).slice(0, MAX)){
      const ref = String(p && p.reference || ""); if (acc.pedidos.some(x => x.reference === ref)) continue;
      const o = await getOrder(ref);
      if (o && o.status === "paid" && statusKeyOk(o, String(p.key || ""))) acc.pedidos.push({ reference:ref, key:o.status_key, t:Date.parse(o.paid_at || o.created_at) || now });
    }
    acc.pedidos = acc.pedidos.sort((a, z) => z.t - a.t).slice(0, 100);
    const bd = birthOk(b.birth); if (bd && !acc.birth) acc.birth = bd;
    await cuentas.setJSON("c/" + sub, acc);
    // El cumpleaños de la cuenta también queda en la ficha del cliente (por teléfono), para ver su edad en Clientes.
    if (acc.birth && !deps.sinFidelidad){
      try {
        const iso = parseBirth(acc.birth);
        for (const p of acc.pedidos.slice(0, 5)){
          const o = await getOrder(p.reference), k = phoneKey(o && o.customer && o.customer.phone); if (!k) continue;
          const c = await getCustomer(k); if (c && !c.birth && iso) await setBirth(k, iso);
        }
      } catch {}
    }
  }
  const pedidos = [];
  for (const p of acc.pedidos.slice(0, 20)){
    const o = await getOrder(p.reference);
    if (o && o.status === "paid") pedidos.push({ reference:o.reference, key:p.key, short_code:o.short_code || shortCode(0), at:o.paid_at || o.created_at, total:o.total, st:o.kitchen_status || "nuevo", dt:o.delivery_type || "" });
  }
  const res = { ok:true, nombre:acc.name || "", email:acc.email || "", birth:acc.birth || "", pedidos };
  if (b.op === "login") res.token = firmar({ sub, exp:now + SESION_MS }, key);
  return json(res);
}
export default async (req) => handle(req, openStore("mafia-cuentas"), process.env);
