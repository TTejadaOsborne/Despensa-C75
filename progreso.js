// Progreso corporal: peso y composición (bioimpedancia). Se guarda en Firestore (colección `progress`),
// visible para Tomás y Bea en cualquier móvil. Cada medición lleva la persona y el aparato.
import { db, doc, collection, setDoc, deleteDoc, onSnapshot } from "./firebase-config.js";
const LEGACY_KEY = "despensa_progreso_v1"; // v3.13: datos que se guardaron solo en el móvil -> se suben una vez
const PKEY = "despensa_progreso_persona";
export const PERSONAS = ["Tomás", "Bea"];

const METRICS = [
  { id: "peso", label: "Peso", unit: "kg", dec: 1 },
  { id: "grasaPct", label: "% grasa", unit: "%", dec: 1 },
  { id: "grasaKg", label: "Masa grasa", unit: "kg", dec: 1, derived: true },
  { id: "magraKg", label: "Masa magra", unit: "kg", dec: 1, derived: true },
  { id: "musculoKg", label: "Masa muscular", unit: "kg", dec: 1 },
  { id: "aguaPct", label: "% agua", unit: "%", dec: 1 },
  { id: "visceral", label: "Grasa visceral", unit: "", dec: 0 }
];


// "82,4" o "82.4" -> 82.4 ; vacío -> null
export const num = v => { const t = String(v ?? "").trim().replace(",", "."); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? n : NaN; };

// Completa los valores derivados (masa grasa y masa magra) a partir del peso y el % de grasa.
export function withDerived(e) {
  const o = { ...e };
  if (o.peso != null && o.grasaPct != null) { o.grasaKg = Math.round(o.peso * o.grasaPct) / 100; o.magraKg = Math.round((o.peso - o.grasaKg) * 10) / 10; }
  return o;
}
const sorted = entries => entries.map(withDerived).sort((a, b) => a.fecha.localeCompare(b.fecha));

// Lectura orientativa de la evolución entre dos mediciones (la bioimpedancia tiene ruido: ±0,5 kg y depende de la hidratación).
export function interpret(a, b) {
  if (!a || !b || a === b) return "";
  const dP = b.peso != null && a.peso != null ? b.peso - a.peso : null;
  const dG = b.grasaKg != null && a.grasaKg != null ? b.grasaKg - a.grasaKg : null;
  const dM = b.magraKg != null && a.magraKg != null ? b.magraKg - a.magraKg : null;
  if (dG == null || dM == null) return dP == null ? "" : Math.abs(dP) < 0.5 ? "Peso estable." : dP < 0 ? "El peso baja." : "El peso sube.";
  const T = 0.5; // por debajo de esto, dentro del ruido de la medición
  const fat = dG < -T ? "baja" : dG > T ? "sube" : "estable", lean = dM < -T ? "baja" : dM > T ? "sube" : "estable";
  const m = { "baja|sube": "Pierdes grasa y ganas masa magra (recomposición).", "baja|estable": "Pierdes grasa y mantienes la masa magra.", "baja|baja": "Bajan la grasa y también la masa magra: conviene revisar proteína y entrenamiento de fuerza.", "estable|sube": "Ganas masa magra sin ganar grasa.", "estable|estable": "Composición estable.", "estable|baja": "Pierdes masa magra sin perder grasa: ojo.", "sube|sube": "Ganas masa magra y también grasa.", "sube|estable": "Sube la grasa y la masa magra se mantiene.", "sube|baja": "Sube la grasa y baja la masa magra: es la combinación menos favorable." };
  return m[fat + "|" + lean];
}


// ---- Importar el CSV que exporta Withings (Health Mate → Ajustes → Exportar todos los datos de salud → weight.csv) ----
const norm = t => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
function splitCsv(text) {
  const first = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] || "";
  const sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ";" : ",";
  const rows = []; let row = [], cur = "", q = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '"' && src[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && src[i + 1] === "\n") i++; row.push(cur); cur = ""; if (row.some(x => x.trim())) rows.push(row); row = []; }
    else cur += c;
  }
  row.push(cur); if (row.some(x => x.trim())) rows.push(row);
  return rows;
}
const dateOf = v => {
  const t = String(v || "").trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
};
// Devuelve { entries, skipped, found } o lanza Error si no reconoce el fichero. Una medición por día (la primera del día).
export function parseWithingsCsv(text, aparato = "Báscula Withings") {
  const rows = splitCsv(text);
  if (rows.length < 2) throw new Error("el fichero está vacío");
  const head = rows[0].map(norm);
  const find = (re, not) => head.findIndex(h => re.test(h) && !(not && not.test(h)));
  const iD = find(/^(date|fecha|datum)/), iW = find(/(weight|peso)/, /(fat|grasa|free|libre|muscle|musculo|bone|hueso|hydration|hidrat)/);
  if (iD < 0 || iW < 0) throw new Error("no encuentro las columnas de fecha y peso (¿es el weight.csv de Withings?)");
  const iFatPct = find(/(fat ratio|% ?grasa|grasa.*%|porcentaje.*grasa|body fat)/), iFatKg = find(/(fat mass|masa grasa)/, /(ratio|%|free|libre)/);
  const iMus = find(/(muscle|musculo)/), iHyd = find(/(hydration|hidrat|agua|water)/);
  const byDay = new Map(); let skipped = 0;
  const n = v => { const x = num(v); return x == null || Number.isNaN(x) ? null : x; };
  rows.slice(1).forEach((r, k) => {
    const f = dateOf(r[iD]), peso = n(r[iW]);
    if (!f || peso == null || peso < 20 || peso > 400) { skipped++; return; }
    if (byDay.has(f)) return; // varias pesadas el mismo día: me quedo con la primera
    const o = { id: "w" + f.replace(/-/g, "") + k, fecha: f, peso, aparato };
    let g = iFatPct >= 0 ? n(r[iFatPct]) : null;
    if (g == null && iFatKg >= 0) { const fk = n(r[iFatKg]); if (fk != null) g = Math.round(fk / peso * 1000) / 10; }
    if (g != null && g > 0 && g < 70) o.grasaPct = g;
    const mu = iMus >= 0 ? n(r[iMus]) : null; if (mu != null && mu > 0) o.musculoKg = mu;
    const hy = iHyd >= 0 ? n(r[iHyd]) : null;
    if (hy != null && hy > 0) o.aguaPct = hy < peso * 0.9 && !/%/.test(head[iHyd]) ? Math.round(hy / peso * 1000) / 10 : hy;
    byDay.set(f, o);
  });
  if (!byDay.size) throw new Error("no he encontrado pesadas válidas");
  return { entries: [...byDay.values()], skipped, found: { grasa: iFatPct >= 0 || iFatKg >= 0, musculo: iMus >= 0, agua: iHyd >= 0 } };
}

export function initProgreso(ctx) {
  const { $, $$, escapeHtml, closeSheet, openConfirm } = ctx;
  let docs = [];            // todas las mediciones (de las dos personas), desde Firestore
  let synced = false;
  let persona = (() => { try { const p = localStorage.getItem(PKEY); if (PERSONAS.includes(p)) return p; } catch (e) {} return PERSONAS[0]; })();
  const mine = () => docs.filter(e => (e.persona || PERSONAS[0]) === persona);
  const put = e => setDoc(doc(db, "progress", e.id), e).catch(() => {});
  let metric = "peso";
  let dev = null; // aparato mostrado
  let msg = "";

  const fmt = (v, dec = 1) => v == null ? "—" : Number(v).toLocaleString("es-ES", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const fecha = s => { const [y, m, d] = s.split("-"); return `${d}/${m}/${y.slice(2)}`; };
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const delta = (d, dec = 1, unit = "") => d == null ? "" : `${d > 0 ? "+" : d < 0 ? "−" : ""}${fmt(Math.abs(d), dec)}${unit ? " " + unit : ""}`;
  const M = id => METRICS.find(m => m.id === id);

  function chart(list, mt) {
    const pts = list.filter(e => e[mt.id] != null);
    if (!pts.length) return `<div class="pg-empty">Aún no hay datos de «${mt.label}».</div>`;
    const W = 340, H = 170, L = 38, R = 12, T = 14, B = 26;
    const vals = pts.map(e => e[mt.id]);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi - lo < 1) { const c = (hi + lo) / 2; lo = c - 0.5; hi = c + 0.5; }
    const pad = (hi - lo) * 0.15; lo -= pad; hi += pad;
    const t0 = new Date(pts[0].fecha).getTime(), t1 = new Date(pts[pts.length - 1].fecha).getTime();
    const x = e => pts.length === 1 || t1 === t0 ? (L + W - R) / 2 : L + ((new Date(e.fecha).getTime() - t0) / (t1 - t0)) * (W - L - R);
    const y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const grid = [0, 0.5, 1].map(f => { const v = lo + (hi - lo) * f; return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="pg-grid"/><text x="${L - 6}" y="${y(v) + 4}" class="pg-ax" text-anchor="end">${fmt(v, mt.dec === 0 ? 0 : 1)}</text>`; }).join("");
    const path = pts.map((e, i) => `${i ? "L" : "M"}${x(e).toFixed(1)},${y(e[mt.id]).toFixed(1)}`).join(" ");
    const dots = pts.map(e => `<circle cx="${x(e).toFixed(1)}" cy="${y(e[mt.id]).toFixed(1)}" r="3.6" class="pg-dot"/>`).join("");
    const last = pts[pts.length - 1];
    return `<svg viewBox="0 0 ${W} ${H}" class="pg-chart" role="img" aria-label="Evolución de ${mt.label}">${grid}
      <text x="${L}" y="${H - 6}" class="pg-ax">${fecha(pts[0].fecha)}</text><text x="${W - R}" y="${H - 6}" class="pg-ax" text-anchor="end">${fecha(last.fecha)}</text>
      ${pts.length > 1 ? `<path d="${path}" class="pg-line"/>` : ""}${dots}
      <text x="${Math.min(x(last), W - R - 2)}" y="${y(last[mt.id]) - 9}" class="pg-last" text-anchor="end">${fmt(last[mt.id], mt.dec)}${mt.unit ? " " + mt.unit : ""}</text></svg>`;
  }

  function render() {
    const root = $("#progresoBody"); if (!root) return;
    const all = sorted(mine());
    const devs = [...new Set(all.map(e => e.aparato || "Sin indicar"))];
    if (!dev || !devs.includes(dev)) dev = all.length ? (all[all.length - 1].aparato || "Sin indicar") : null;
    const list = all.filter(e => (e.aparato || "Sin indicar") === dev);
    const first = list[0], last = list[list.length - 1], prev = list[list.length - 2];
    const mt = M(metric);
    const stat = (title, a, b) => {
      if (!a || !b || a === b) return "";
      const rows = METRICS.filter(m => a[m.id] != null && b[m.id] != null && m.id !== "visceral").map(m => `<span>${m.label} <b>${delta(b[m.id] - a[m.id], 1, m.unit)}</b></span>`).join("");
      return `<div class="pg-card"><div class="pg-card-h">${title} <small>${fecha(a.fecha)} → ${fecha(b.fecha)}</small></div><div class="pg-deltas">${rows}</div><p class="pg-read">${escapeHtml(interpret(a, b))}</p></div>`;
    };
    root.innerHTML = `
      <div class="pg-head"><h2>Progreso</h2><button class="btn btn-primary" id="pg-add">+ Medición</button></div>
      <div class="pg-chips pg-people">${PERSONAS.map(p => `<button class="pg-chip ${p === persona ? "on" : ""}" data-p="${p}">${p}</button>`).join("")}</div>
      <p class="pg-priv">👥 Visible para los dos, en cualquier móvil. ${synced ? "" : "Cargando…"}</p>
      ${msg ? `<div class="pg-msg">${escapeHtml(msg)}</div>` : ""}
      ${!list.length ? `<div class="pg-card"><p class="pg-read">Aún no hay mediciones de ${persona}. Pulsa «+ Medición» y apunta la última que te hicieron (peso, % grasa, masa muscular…). Con dos o más verás la evolución.</p></div>` : `
        <div class="pg-card pg-now"><div class="pg-card-h">Última medición <small>${fecha(last.fecha)}</small></div>
          <div class="pg-big"><b>${fmt(last.peso)}</b> kg</div>
          <div class="pg-deltas">${METRICS.filter(m => last[m.id] != null && m.id !== "peso").map(m => `<span>${m.label} <b>${fmt(last[m.id], m.dec)}${m.unit ? " " + m.unit : ""}</b></span>`).join("")}</div></div>
        ${devs.length > 1 ? `<div class="pg-chips pg-devs"><span class="pg-lbl">Aparato</span>${devs.map(d => `<button class="pg-chip ${d === dev ? "on" : ""}" data-dev="${escapeHtml(d)}">${escapeHtml(d)}</button>`).join("")}</div><p class="pg-warn">Cada aparato mide a su manera: solo se comparan mediciones del mismo.</p>` : ""}
        <div class="pg-chips">${METRICS.filter(m => list.some(e => e[m.id] != null)).map(m => `<button class="pg-chip ${m.id === metric ? "on" : ""}" data-m="${m.id}">${m.label}</button>`).join("")}</div>
        ${chart(list, mt)}
        ${stat("Desde la anterior", prev, last)}${stat("Desde la primera", first, last)}
        <div class="pg-card"><div class="pg-card-h">Historial</div>${list.slice().reverse().map(e => `<button class="pg-row" data-id="${e.id}"><span class="pg-row-d">${fecha(e.fecha)}</span><span class="pg-row-v">${fmt(e.peso)} kg${e.grasaPct != null ? ` · ${fmt(e.grasaPct)} % grasa` : ""}${e.musculoKg != null ? ` · ${fmt(e.musculoKg)} kg músculo` : ""}</span><span class="plan-chev">›</span></button>`).join("")}</div>`}
      <div class="pg-card"><div class="pg-card-h">Datos</div>
        <p class="pg-read">Las mediciones se guardan en la nube de Despensa y las ven los dos. Si alguien borra algo por error, «Guardar copia» te permite recuperarlo.</p>
        <div class="pg-actions"><button class="btn btn-secondary" id="pg-copy" ${list.length ? "" : "disabled"}>📋 Copiar resumen</button><button class="btn btn-secondary" id="pg-exp" ${list.length ? "" : "disabled"}>⬇️ Guardar copia</button><button class="btn btn-secondary" id="pg-imp">⬆️ Recuperar copia</button><button class="btn btn-secondary" id="pg-wit">⚖️ Importar de Withings (CSV)</button></div>
        <input type="file" id="pg-file" accept="application/json,.json" hidden><input type="file" id="pg-wfile" accept=".csv,text/csv" hidden></div>`;
    $("#pg-add").addEventListener("click", () => openForm(null));
    $$("#progresoBody [data-p]").forEach(b => b.addEventListener("click", () => { persona = b.dataset.p; dev = null; msg = ""; try { localStorage.setItem(PKEY, persona); } catch (e) {} render(); }));
    $$("#progresoBody [data-dev]").forEach(b => b.addEventListener("click", () => { dev = b.dataset.dev; msg = ""; render(); }));
    $$("#progresoBody [data-m]").forEach(b => b.addEventListener("click", () => { metric = b.dataset.m; msg = ""; render(); }));
    $$("#progresoBody .pg-row").forEach(b => b.addEventListener("click", () => openForm(b.dataset.id)));
    $("#pg-copy")?.addEventListener("click", copySummary);
    $("#pg-exp")?.addEventListener("click", exportData);
    $("#pg-imp").addEventListener("click", () => $("#pg-file").click());
    $("#pg-file").addEventListener("change", importData);
    $("#pg-wit").addEventListener("click", () => $("#pg-wfile").click());
    $("#pg-wfile").addEventListener("change", importWithings);
  }

  function openForm(id) {
    const e = id ? docs.find(x => x.id === id) : null;
    const v = k => e && e[k] != null ? String(e[k]).replace(".", ",") : "";
    const inp = (k, label, ph) => `<div class="field"><label>${label}</label><input type="text" inputmode="decimal" id="pf-${k}" value="${v(k)}" placeholder="${ph}" autocomplete="off"></div>`;
    $("#modalRoot").innerHTML = `<div class="overlay" id="ovPF"><div class="sheet">
      <h3>${e ? "Editar medición" : "Nueva medición"}</h3>
      <p class="pg-read" style="margin:-6px 0 12px;">Para: <b>${escapeHtml(e ? e.persona || PERSONAS[0] : persona)}</b></p>
      <div class="field"><label>Fecha</label><input type="date" id="pf-fecha" value="${e ? e.fecha : todayStr()}" max="${todayStr()}"></div>
      <div class="field-row">${inp("peso", "Peso (kg)", "82,4")}${inp("grasaPct", "% grasa", "18,5")}</div>
      <div class="field-row">${inp("musculoKg", "Masa muscular (kg)", "36,2")}${inp("aguaPct", "% agua", "57")}</div>
      <div class="field-row">${inp("visceral", "Grasa visceral", "8")}<div class="field"></div></div>
      <div class="field"><label>Aparato</label><input type="text" id="pf-aparato" list="pf-aparatos" maxlength="40" value="${escapeHtml(e ? e.aparato || "" : (sorted(mine()).slice(-1)[0]?.aparato || ""))}" placeholder="Báscula Withings, consulta de Laura…" autocomplete="off"><datalist id="pf-aparatos">${[...new Set(["Báscula Withings", "Consulta de Laura", ...docs.map(x => x.aparato).filter(Boolean)])].map(x => `<option value="${escapeHtml(x)}">`).join("")}</datalist></div>
      <div class="field"><label>Nota (opcional)</label><input type="text" id="pf-nota" maxlength="140" value="${e ? escapeHtml(e.nota || "") : ""}" placeholder="Ayunas, tras entrenar, otro aparato…" autocomplete="off"></div>
      <p class="pg-err" id="pf-err" hidden></p>
      <div class="sheet-actions">${e ? `<button class="btn btn-secondary" id="pf-del" style="color:var(--danger);">Eliminar</button>` : `<button class="btn btn-secondary" id="pf-cancel">Cancelar</button>`}<button class="btn btn-primary" id="pf-ok">Guardar</button></div>
    </div></div>`;
    $("#ovPF").addEventListener("click", ev => { if (ev.target.id === "ovPF") closeSheet(); });
    $("#pf-cancel")?.addEventListener("click", closeSheet);
    $("#pf-del")?.addEventListener("click", () => openConfirm("Eliminar medición", `¿Eliminar la medición del ${fecha(e.fecha)}?`, "Eliminar", () => { deleteDoc(doc(db, "progress", e.id)).catch(() => {}); closeSheet(); msg = ""; render(); }, true));
    $("#pf-ok").addEventListener("click", () => {
      const err = t => { const p = $("#pf-err"); p.textContent = t; p.hidden = false; };
      const o = { id: e ? e.id : "m" + Date.now().toString(36), persona: e ? e.persona || PERSONAS[0] : persona, fecha: $("#pf-fecha").value };
      if (!o.fecha) return err("Pon la fecha.");
      for (const k of ["peso", "grasaPct", "musculoKg", "aguaPct", "visceral"]) { const n = num($(`#pf-${k}`).value); if (Number.isNaN(n)) return err("Hay un número que no entiendo. Usa cifras, p. ej. 82,4."); if (n != null && n < 0) return err("No puede haber valores negativos."); o[k] = n; }
      if (o.peso == null) return err("El peso es obligatorio.");
      if (o.peso < 20 || o.peso > 400) return err("Revisa el peso: parece fuera de rango.");
      if (o.grasaPct != null && o.grasaPct > 70) return err("Revisa el % de grasa: parece fuera de rango.");
      if (o.aguaPct != null && o.aguaPct > 90) return err("Revisa el % de agua: parece fuera de rango.");
      const nota = $("#pf-nota").value.trim(); if (nota) o.nota = nota;
      const ap = $("#pf-aparato").value.trim(); if (ap) o.aparato = ap;
      dev = ap || "Sin indicar";
      put(o); // Firestore actualiza la lista al instante y sincroniza cuando hay conexión
      closeSheet(); msg = ""; render();
    });
  }

  // Resumen en texto para pegarlo en el chat y pedir una lectura de la evolución.
  function summaryText() {
    const list = sorted(mine());
    const cols = METRICS.filter(m => list.some(e => e[m.id] != null));
    return `Evolución corporal de ${persona} (bioimpedancia; fecha | ${cols.map(m => m.label + (m.unit ? " (" + m.unit + ")" : "")).join(" | ")}):\n` + list.map(e => `${e.fecha} | ${cols.map(m => e[m.id] != null ? fmt(e[m.id], m.dec) : "-").join(" | ")}${e.nota ? "  # " + e.nota : ""}`).join("\n");
  }
  async function copySummary() {
    const t = summaryText();
    try { await navigator.clipboard.writeText(t); msg = "Resumen copiado. Pégalo en el chat para comentar la evolución."; }
    catch (e) { msg = ""; openConfirm("Resumen", t, "Cerrar", closeSheet); return; }
    render();
  }
  function exportData() {
    const blob = new Blob([JSON.stringify({ app: "despensa-progreso", version: 2, entries: docs }, null, 1)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `progreso-${todayStr()}.json`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    msg = "Copia guardada en tus descargas."; render();
  }
  async function importData(ev) {
    const f = ev.target.files[0]; if (!f) return;
    try {
      const p = JSON.parse(await f.text());
      if (!p || !Array.isArray(p.entries)) throw new Error("no parece una copia de progreso");
      const clean = p.entries.filter(x => x && typeof x.fecha === "string" && Number.isFinite(x.peso)).map(x => ({ ...x, persona: PERSONAS.includes(x.persona) ? x.persona : persona, id: String(x.id || "m" + Math.random().toString(36).slice(2, 8)) }));
      const have = new Set(docs.map(x => x.id));
      let added = 0; clean.forEach(x => { if (!have.has(x.id)) added++; });
      await Promise.all(clean.map(x => setDoc(doc(db, "progress", x.id), x)));
      msg = `Copia recuperada: ${added} ${added === 1 ? "medición nueva" : "mediciones nuevas"}.`;
    } catch (e) { msg = "No he podido leer el fichero: " + e.message; }
    render();
  }

  async function importWithings(ev) {
    const f = ev.target.files[0]; if (!f) return;
    try {
      const r = parseWithingsCsv(await f.text());
      const have = new Set(mine().filter(x => x.aparato === "Báscula Withings").map(x => x.fecha));
      const nuevas = r.entries.filter(x => !have.has(x.fecha)).map(x => ({ ...x, persona, id: `w-${persona.toLowerCase()}-${x.fecha}` }));
      await Promise.all(nuevas.map(x => setDoc(doc(db, "progress", x.id), x))); dev = "Báscula Withings";
      const pl = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
      msg = `${nuevas.length === 1 ? "Importada" : "Importadas"} ${pl(nuevas.length, "pesada", "pesadas")} de Withings (${pl(r.entries.length - nuevas.length, "ya estaba", "ya estaban")}${r.skipped ? `, ${pl(r.skipped, "fila sin peso válido ignorada", "filas sin peso válido ignoradas")}` : ""}).` + (r.found.grasa ? "" : " Ese fichero no trae % de grasa: el peso sí.");
    } catch (e) { msg = "No he podido leer el CSV: " + e.message; }
    render();
  }

  // Datos de la v3.13 (solo en el móvil): se suben una vez a la nube compartida y se borran del móvil.
  try {
    const old = JSON.parse(localStorage.getItem(LEGACY_KEY) || "null");
    if (old && Array.isArray(old.entries) && old.entries.length) {
      const p = /^bea/i.test(old.name || "") ? "Bea" : PERSONAS[0];
      Promise.all(old.entries.map(e => setDoc(doc(db, "progress", e.id), { ...e, persona: p }))).then(() => localStorage.removeItem(LEGACY_KEY)).catch(() => {});
    } else if (old) localStorage.removeItem(LEGACY_KEY);
  } catch (e) {}
  onSnapshot(collection(db, "progress"), snap => { const a = []; snap.forEach(d => a.push({ id: d.id, ...d.data() })); docs = a; synced = true; render(); });
  render();
  return { render };
}
