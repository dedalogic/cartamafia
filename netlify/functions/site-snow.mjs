// Interruptor de la nieve del sitio. GET público (la carta lo consulta); POST con clave de admin para cambiarlo.
// Sin valor guardado = apagada.
import { json, checkAdmin, readJson } from "./_auth.mjs";
import { openStore } from "./_store.mjs";

const STORE = "mafia-menu", KEY = "snow-v1";
const read = async () => { try { const r = await openStore(STORE).get(KEY, { type:"json", consistency:"strong" }); return !!(r && r.on === true); } catch { return false; } };

export default async (req) => {
  if (req.method === "GET") return json({ snow: await read() });
  if (req.method !== "POST") return json({ error:"Método no permitido" }, 405);
  const body = await readJson(req);
  const bad = checkAdmin(body); if (bad) return bad;
  if (body.action === "set") await openStore(STORE).setJSON(KEY, { on: body.on === true || body.on === "true", updatedAt: new Date().toISOString() });
  return json({ snow: await read() });
};
