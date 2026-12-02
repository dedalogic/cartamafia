// Rango de fechas opcional (from/to en milisegundos) o, si no viene, los últimos N días.
export function rangeOf(body, defDays, maxDays){
  const now = Date.now(), DAY = 86400000;
  const f = Number(body && body.from), t = Number(body && body.to);
  if (Number.isFinite(f) && f > 0){
    const since = Math.max(f, now - maxDays * DAY);
    const until = Number.isFinite(t) && t > since ? Math.min(t, now + DAY) : now + DAY;
    return { since, until, days:Math.ceil((now - since) / DAY) };
  }
  const days = Math.min(Math.max(parseInt(body && body.days, 10) || defDays, 1), maxDays);
  return { since:now - days * DAY, until:Infinity, days };
}
