// Horario de pedidos online (hora de Chile): abre 12:00, cierra 23:45 todos los días.
// Excepciones por fecha (feriados, cierres especiales): EXC["AAAA-MM-DD"] = { abre, cierra } en minutos.
export const TZ = "America/Santiago", ABRE = 12 * 60, CIERRA = 23 * 60 + 45;
const EXC = {
  "2026-12-24": { cierra: 16 * 60 + 30 },
};

export function chile(now = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(now)).map(x => [x.type, x.value]));
  return { dia: p.year + "-" + p.month + "-" + p.day, min: (+p.hour) * 60 + (+p.minute) };
}
const hh = m => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
const reglas = dia => ({ abre: ABRE, cierra: CIERRA, ...(EXC[dia] || {}) });
function diaSig(dia) { const [y, m, d] = dia.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10); }

export function servicio(now = Date.now()) {
  const c = chile(now), r = reglas(c.dia), sig = reglas(diaSig(c.dia));
  const abierto = c.min >= r.abre && c.min < r.cierra;
  return { abierto, abre: hh(r.abre), cierra: hh(r.cierra), hoyAbre: c.min < r.abre, abreManana: hh(sig.abre) };
}

export function mensajeCierre(s) {
  return s.hoyAbre ? "Pedidos cerrados. Abrimos a las " + s.abre + " (hora de Chile)." : "Pedidos cerrados por hoy. Abrimos mañana a las " + s.abreManana + " (hora de Chile).";
}
