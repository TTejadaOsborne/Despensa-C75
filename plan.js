// Sección "Plan": plan semanal del nutricionista (Día 1…7) con platos, recetas e ingredientes.
// Los datos NO viajan en el código: se cargan desde un fichero JSON a Firestore (recipes + state/plan).
import { db, doc, setDoc, onSnapshot } from "./firebase-config.js";
import { ZONES } from "./data.js";
import { matchIngredientToProduct, isIgnoredIngredient, DEFAULT_IGNORED } from "./pdf-import.js";

export const PLAN_SLOTS = [
  { id: "desayuno", label: "Desayuno" },
  { id: "media", label: "Media mañana" },
  { id: "comida", label: "Comida" },
  { id: "merienda", label: "Merienda" },
  { id: "cena", label: "Cena" }
];

const planRef = doc(db, "state", "plan");
const COUNT_UNITS = ["ud", "bolsa", "bote", "paquete"];

const PLATE_ICON = `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5.2"/><circle cx="12" cy="12" r="2.6"/><path d="M3.5 4v5.5a1.6 1.6 0 0 0 1.6 1.6H6V20M5.2 4v5M7 4v5M20.5 4c-1.6 1.2-2.5 3.2-2.5 5.5V13h2.5V20"/></svg>`;

const svg = (inner, w = 20) => `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
const ICON_BACK = svg(`<path d="M15 5l-7 7 7 7"/>`, 26);
const ICON_MENU = svg(`<path d="M4 7h16M4 12h16M4 17h16"/>`, 26);
const ICON_PERSON = svg(`<circle cx="12" cy="8" r="3.6"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/>`);
const ICON_CLOCK = svg(`<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`);
const ICON_SWAP = svg(`<path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>`, 22);

export function initPlan(ctx) {
  const { $, $$, escapeHtml, fmtNum, unitOf, openConfirm, closeSheet } = ctx;
  let plan = null;
  let planDay = 1;

  onSnapshot(planRef, snap => { plan = snap.exists() ? snap.data() : null; render(); });

  const recipeById = id => ctx.getRecipes().find(r => r.id === id);
  const productById = id => ctx.getProducts().find(p => p.id === id);
  const savePlan = patch => setDoc(planRef, patch, { merge: true });
  const norm = s => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const isSimple = r => r && (r.ingredients || []).length === 1 && norm(r.ingredients[0].name) === norm(r.name) && !(r.notes || "").trim();
  const dayData = n => (plan?.days || []).find(d => d.day === n);

  // ---------- Conversión de gramos a la unidad del producto ----------
  function convert(ing, product) {
    const g = ing.grams == null || ing.grams === "" ? NaN : Number(ing.grams);
    if (Number.isNaN(g) && !(COUNT_UNITS.includes(product.unit) && ing.units != null)) return null;
    switch (product.unit) {
      case "g": case "ml": return g;
      case "kg": case "l": return g / 1000;
      default: return COUNT_UNITS.includes(product.unit) && ing.units != null ? Number(ing.units) : null;
    }
  }

  // ---------- Necesidades de ingredientes de una lista de platos ----------
  function needsFor(dishIds, persons = 1) {
    const need = {}; // productId -> cantidad en unidad del producto
    const loose = new Set(); // sin medir o sin conversión
    dishIds.forEach(id => {
      const r = recipeById(id);
      if (!r) return;
      (r.ingredients || []).forEach(i => {
        if (i.unmeasured || i.amount == null || !i.productId) { loose.add(i.name); return; }
        need[i.productId] = (need[i.productId] || 0) + Number(i.amount) * persons;
      });
      (r.extras || []).forEach(i => loose.add(i.name));
    });
    return { need, loose: [...loose] };
  }

  // ---------- Ingredientes pendientes (no se crean en el inventario hasta que usas el plato) ----------
  async function materialize(ids) {
    for (const id of [...new Set(ids)]) {
      const r = recipeById(id);
      if (!r || !(r.pending || []).length) continue;
      const products = ctx.getProducts();
      const byProduct = {};
      const ingredients = (r.ingredients || []).map(i => ({ ...i }));
      ingredients.forEach(i => { if (i.productId) byProduct[i.productId] = i; });
      const extras = [...(r.extras || [])];
      const madeNow = {};
      for (const i of r.pending) {
        if (isIgnoredIngredient(i.name, DEFAULT_IGNORED)) { extras.push({ name: i.name, grams: i.grams, measure: i.measure ?? null }); continue; }
        let pid = madeNow[i.name] || matchIngredientToProduct(i.name, products)?.id;
        let prod = pid ? (products.find(p => p.id === pid) || { unit: guessUnit(i.name) }) : null;
        if (!pid) {
          const zone = guessZone(i.name);
          const clean = i.name.split("/")[0].trim();
          const ref = await ctx.addProduct({ name: clean.charAt(0).toUpperCase() + clean.slice(1), zone, location: guessLocation(zone), stock: 0, unit: guessUnit(i.name), needsBuy: false });
          pid = ref.id; madeNow[i.name] = pid; prod = { unit: guessUnit(i.name) };
        }
        const amount = convert(i, prod);
        if (amount == null) { ingredients.push({ productId: pid, name: i.name, amount: null, unmeasured: true, grams: i.grams, measure: i.measure ?? null }); continue; }
        if (byProduct[pid]) { byProduct[pid].amount = Math.round((Number(byProduct[pid].amount || 0) + amount) * 1000) / 1000; byProduct[pid].grams = (byProduct[pid].grams || 0) + i.grams; continue; }
        const e = { productId: pid, name: i.name, amount: Math.round(amount * 1000) / 1000, unit: prod.unit, grams: i.grams };
        if (i.measure) e.measure = i.measure;
        if (i.units != null) e.units = i.units;
        byProduct[pid] = e; ingredients.push(e);
      }
      await setDoc(doc(db, "recipes", id), { ingredients, extras, pending: [] }, { merge: true });
    }
    await new Promise(res => setTimeout(res, 60)); // deja que llegue el snapshot local
  }

  // ---------- Pantalla principal ----------
  function render() {
    const body = $("#planBody");
    if (!body) return;
    if (!plan || !(plan.days || []).length) {
      body.innerHTML = `
        <div class="plan-empty">
          <div class="plan-empty-icon">${PLATE_ICON}</div>
          <h3>Todavía no hay plan</h3>
          <p>Carga el plan de tu nutricionista desde el fichero que te pasó Claude. Se guarda en tu base de datos y desde ahí lo puedes editar.</p>
          <button class="btn btn-primary" id="plan-import-first">Cargar plan</button>
        </div>`;
      $("#plan-import-first").addEventListener("click", () => openImportSheet());
      return;
    }
    const chips = plan.days.map(d => `<button class="plan-chip ${d.day === planDay ? "active" : ""}" data-day="${d.day}">Día ${d.day}</button>`).join("");
    const day = dayData(planDay) || { slots: {} };
    const cards = PLAN_SLOTS.map(s => {
      const ids = day.slots?.[s.id];
      if (ids === undefined && !["desayuno", "comida", "cena"].includes(s.id)) return "";
      const rows = (ids || []).map((id, idx) => {
        const r = recipeById(id);
        const name = r ? r.name : "Plato eliminado";
        const simple = isSimple(r);
        const ing = simple ? r.ingredients[0] : null;
        return `
          <button class="plan-dish" data-slot="${s.id}" data-idx="${idx}">
            <span class="plan-thumb">${PLATE_ICON}</span>
            <span class="plan-dish-name">${escapeHtml(name)}${simple && ing.measure ? `<small>${escapeHtml(ing.measure)}</small>` : ""}</span>
            ${simple ? `<span class="plan-dish-g">${fmtNum(ing.grams)} g</span>` : ""}
            <span class="plan-chev">›</span>
          </button>`;
      }).join("");
      return `
        <div class="plan-card">
          <div class="plan-card-head"><span>${s.label}</span>${plan.times?.[s.id] ? `<span class="plan-time">🕘 ${escapeHtml(plan.times[s.id])}</span>` : ""}</div>
          ${rows || `<div class="plan-none">Sin plato asignado</div>`}
          <button class="plan-add" data-slot="${s.id}">+ Añadir plato</button>
        </div>`;
    }).join("");
    body.innerHTML = `
      <div class="plan-top">
        <div><h2>Plan semanal</h2><div class="plan-sub">${escapeHtml(plan.source || "")}</div></div>
        <div class="plan-actions">
          <button class="plan-pill" id="plan-apply">📅 Al calendario</button>
          <button class="plan-pill" id="plan-shop">🛒 Compra</button>
        </div>
      </div>
      <div class="plan-chips">${chips}</div>
      ${cards}
      <div class="plan-foot"><button class="mini-link" id="plan-reimport">Volver a cargar el plan (fichero)</button></div>`;
    $$(".plan-chip").forEach(b => b.addEventListener("click", () => { planDay = Number(b.dataset.day); render(); }));
    $$(".plan-dish").forEach(b => b.addEventListener("click", () => openDishSheet(b.dataset.slot, Number(b.dataset.idx))));
    $$(".plan-add").forEach(b => b.addEventListener("click", () => showSwap(b.dataset.slot, null)));
    $("#plan-apply").addEventListener("click", () => openApplySheet());
    $("#plan-shop").addEventListener("click", () => openShopSheet());
    $("#plan-reimport").addEventListener("click", () => openImportSheet());
  }

  // ---------- Pantallas a pantalla completa (estilo DietoPro) ----------
  const stripNum = t => String(t).replace(/^\s*\d+[.)]\s*/, "");
  const stepsOf = r => (r.notes || "").split("\n").map(stripNum).map(s => s.trim()).filter(Boolean);
  const gramsLabel = i => i.grams != null ? `${fmtNum(i.grams)} g` : (i.amount != null ? `${fmtNum(i.amount)} ${i.unit || ""}`.trim() : "");

  function openScreen({ title, body, footer, onBack, menu }) {
    $("#modalRoot").innerHTML = `
      <div class="plan-screen" id="ovPS">
        <header class="plan-bar">
          <button class="plan-bar-btn" id="ps-back" aria-label="Volver">${ICON_BACK}</button>
          <div class="plan-bar-title">${escapeHtml(title)}</div>
          ${menu ? `<button class="plan-bar-btn" id="ps-menu" aria-label="Más opciones">${ICON_MENU}</button>` : `<span class="plan-bar-btn"></span>`}
        </header>
        <div class="plan-scroll" id="ps-scroll">${body}</div>
        ${footer ? `<div class="plan-foot-bar">${footer}</div>` : ""}
      </div>`;
    $("#ps-back").addEventListener("click", onBack || closeSheet);
  }

  // Plato base de una lista de alternativas: el propio plato, aquel del que es alternativa, o el que lo lista
  function baseOf(r) {
    if (!r) return null;
    if (r.altFor) return recipeById(r.altFor) || null;
    if ((r.alternatives || []).length) return r;
    return ctx.getRecipes().find(x => (x.alternatives || []).includes(r.id)) || null;
  }

  // mode "plan": plato del día (valoración + menú); mode "preview": alternativa antes de confirmar el cambio
  function showDish({ id, slot, idx, mode, tab = "ing", from }) {
    const r = recipeById(id);
    if (!r) return closeSheet();
    const products = ctx.getProducts();
    const steps = stepsOf(r);
    const hasPrep = steps.length > 0 || !!r.tip;
    const curTab = hasPrep ? tab : "ing";
    const row = (i, extra) => `
      <div class="plan-ing">
        <div class="plan-ing-name">${escapeHtml(i.name)}${i.measure ? `<small>${escapeHtml(i.measure)}</small>` : ""}${extra ? `<small>${extra}</small>` : ""}</div>
        <div class="plan-ing-g">${gramsLabel(i)}</div>
      </div>`;
    let content;
    if (curTab === "ing") {
      const rows = (r.ingredients || []).map(i => {
        const p = i.productId ? products.find(x => x.id === i.productId) : null;
        let stock = "";
        if (p && i.amount != null && !i.unmeasured) {
          const have = Number(p.stock) || 0;
          stock = have >= i.amount ? `<span class="plan-ok">✓ tienes ${fmtNum(have)} ${unitOf(p).short}</span>` : `<span class="plan-low">te faltan ${fmtNum(Math.round((i.amount - have) * 100) / 100)} ${unitOf(p).short}</span>`;
        }
        return row(i, stock);
      }).join("") + (r.pending || []).map(i => row(i, "se añade al inventario al usarlo")).join("") + (r.extras || []).map(i => row(i, "no se mide")).join("");
      content = rows || `<div class="plan-none" style="padding-left:0;">Este plato todavía no tiene receta cargada.</div>`;
    } else {
      content = steps.map((t, n) => `<div class="plan-step"><span class="plan-step-n">${n + 1}</span><p>${escapeHtml(t)}</p></div>`).join("")
        + (r.tip ? `<div class="plan-note" style="margin-top:6px;">${escapeHtml(r.tip)}</div>` : "");
    }
    const rating = Number(r.rating) || 0;
    const body = `
      ${r.photo ? `<div class="plan-hero" style="background-image:url('${escapeHtml(r.photo)}')"></div>` : ""}
      <div class="plan-card2">
        <h2 class="plan-h">${escapeHtml(r.name)}</h2>
        <div class="plan-chips2">
          <span class="plan-chip2">${ICON_PERSON}Para 1 persona</span>
          ${r.minutes ? `<span class="plan-chip2">${ICON_CLOCK}${fmtNum(r.minutes)} min</span>` : ""}
        </div>
        ${hasPrep ? `<div class="plan-tabs"><button data-tab="ing" class="${curTab === "ing" ? "on" : ""}">Ingredientes</button><button data-tab="prep" class="${curTab === "prep" ? "on" : ""}">Preparación</button></div>` : `<div style="height:6px"></div>`}
        <div class="plan-tabbody">${content}</div>
      </div>
      ${mode === "plan" ? `
      <div class="plan-rate"><b>Valora este plato</b><span id="pd-stars">${[1, 2, 3, 4, 5].map(n => `<button class="plan-star" data-n="${n}" aria-label="${n} estrellas">${n <= rating ? "★" : "☆"}</button>`).join("")}</span></div>` : ""}`;
    const footer = `<button class="plan-cta" id="pd-swap">${ICON_SWAP}Intercambiar plato</button>`;
    const slotLabel = slot ? (PLAN_SLOTS.find(s => s.id === slot)?.label || "Plato") : "Plato";
    const again = extra => showDish({ id, slot, idx, mode, tab: curTab, from, ...extra });
    openScreen({
      title: mode === "plan" ? slotLabel : "Cambiar plato",
      body, footer,
      menu: true,
      onBack: mode === "plan" ? closeSheet : () => showSwap(slot, idx, from)
    });
    $$(".plan-tabs button").forEach(b => b.addEventListener("click", () => again({ tab: b.dataset.tab })));
    $$(".plan-star").forEach(b => b.addEventListener("click", async () => {
      const n = Number(b.dataset.n);
      await setDoc(doc(db, "recipes", id), { rating: n === rating ? 0 : n }, { merge: true });
      again({});
    }));
    if (mode === "plan") {
      $("#pd-swap").addEventListener("click", () => showSwap(slot, idx));
    } else {
      $("#pd-swap").addEventListener("click", async e => {
        e.currentTarget.disabled = true;
        await materialize([id]);
        setSlot(slot, arr => { if (idx != null) arr[idx] = id; else arr.push(id); });
        closeSheet();
      });
    }
    $("#ps-menu").addEventListener("click", e => {
      e.stopPropagation();
      if ($("#ps-pop")) return $("#ps-pop").remove();
      $("#ovPS").insertAdjacentHTML("beforeend", `
        <div class="plan-pop" id="ps-pop">
          <button id="pd-edit">✏️ Editar plato e ingredientes</button>
          ${mode === "plan" ? `<button id="pd-shop">🛒 Añadir a la compra</button><button id="pd-del" class="danger">🗑 Quitar del plan</button>` : ""}
        </div>`);
      $("#pd-edit").addEventListener("click", () => showEdit({ id, slot, idx, mode, from }));
      $("#pd-shop")?.addEventListener("click", () => openShopSheet([id]));
      $("#pd-del")?.addEventListener("click", () => { removeFromPlan(slot, idx); closeSheet(); });
    });
    $("#ovPS").addEventListener("click", e => { if (!e.target.closest("#ps-pop, #ps-menu")) $("#ps-pop")?.remove(); });
  }
  // ---------- Editar plato (ingredientes, receta, tiempo) ----------
  function showEdit(args) {
    const { id } = args;
    const r = recipeById(id);
    if (!r) return closeSheet();
    const products = ctx.getProducts().slice().sort((a, b) => a.name.localeCompare(b.name, "es"));
    const wg = i => i.grams != null ? i.grams : (i.amount != null ? (["kg", "l"].includes(i.unit) ? i.amount * 1000 : (["g", "ml"].includes(i.unit) ? i.amount : "")) : "");
    const rows = [
      ...(r.ingredients || []).map(i => ({ name: i.name, grams: wg(i), link: i.productId || "__later", measure: i.measure || "", units: i.units ?? null, orig: i })),
      ...(r.pending || []).map(i => ({ name: i.name, grams: i.grams ?? "", link: "__later", measure: i.measure || "", units: i.units ?? null })),
      ...(r.extras || []).map(i => ({ name: i.name, grams: i.grams ?? "", link: "__ignore", measure: i.measure || "", units: null }))
    ];
    const meta = { name: r.name, minutes: r.minutes ?? "", steps: stepsOf(r).join("\n"), tip: r.tip || "" };
    const rowHtml = (x, n) => `
      <div class="plan-edit-row" data-i="${n}">
        <div class="plan-edit-top">
          <input type="text" class="pe-name" value="${escapeHtml(x.name)}" placeholder="Ingrediente">
          <button class="pe-del" aria-label="Quitar ingrediente">×</button>
        </div>
        <div class="plan-edit-bot">
          <input type="number" class="pe-g" inputmode="decimal" min="0" step="any" value="${x.grams === "" || x.grams == null ? "" : x.grams}" placeholder="0"><span>g</span>
          <select class="pe-link">
            <option value="__later" ${x.link === "__later" ? "selected" : ""}>⏳ Sin producto aún</option>
            <option value="__ignore" ${x.link === "__ignore" ? "selected" : ""}>🚫 No medir</option>
            ${products.map(p => `<option value="${p.id}" ${x.link === p.id ? "selected" : ""}>${escapeHtml(p.name)} (${unitOf(p).short})</option>`).join("")}
          </select>
        </div>
      </div>`;
    const body = () => `
      <div class="plan-card2">
        <label class="plan-edit-lbl">Nombre del plato</label>
        <input type="text" id="pe-title" class="plan-edit-in" value="${escapeHtml(meta.name)}">
        <label class="plan-edit-lbl">Tiempo (minutos)</label>
        <input type="number" id="pe-min" class="plan-edit-in" inputmode="numeric" min="0" value="${meta.minutes}" placeholder="Opcional">
        <label class="plan-edit-lbl">Ingredientes <small>(por 1 persona)</small></label>
        <div id="pe-rows">${rows.map(rowHtml).join("")}</div>
        <button class="btn btn-secondary" id="pe-add" style="margin:10px 0 4px;">+ Añadir ingrediente</button>
        <label class="plan-edit-lbl">Preparación <small>(un paso por línea)</small></label>
        <textarea id="pe-steps" class="plan-edit-in" rows="8">${escapeHtml(meta.steps)}</textarea>
        <label class="plan-edit-lbl">Nota (opcional)</label>
        <textarea id="pe-tip" class="plan-edit-in" rows="2">${escapeHtml(meta.tip)}</textarea>
      </div>`;
    const back = () => showDish({ ...args, id });
    const grab = () => { // vuelca los campos del DOM a los datos
      meta.name = $("#pe-title").value; meta.minutes = $("#pe-min").value; meta.steps = $("#pe-steps").value; meta.tip = $("#pe-tip").value;
      $$(".plan-edit-row").forEach(el => {
        const x = rows[Number(el.dataset.i)]; if (!x) return;
        x.name = el.querySelector(".pe-name").value; x.grams = el.querySelector(".pe-g").value; x.link = el.querySelector(".pe-link").value;
      });
    };
    const paint = focusLast => {
      openScreen({ title: "Editar plato", body: body(), footer: `<button class="plan-cta" id="pe-save">Guardar cambios</button>`, onBack: back });
      $$(".pe-del").forEach(b => b.addEventListener("click", () => { grab(); rows.splice(Number(b.closest(".plan-edit-row").dataset.i), 1); paint(); }));
      $("#pe-add").addEventListener("click", () => { grab(); rows.push({ name: "", grams: "", link: "__later", measure: "", units: null, auto: true }); paint(true); });
      $$(".pe-name").forEach(inp => inp.addEventListener("change", () => {
        const el = inp.closest(".plan-edit-row"); const x = rows[Number(el.dataset.i)];
        if (x.auto && inp.value.trim()) { const m = matchIngredientToProduct(inp.value, products)?.id; if (m) el.querySelector(".pe-link").value = m; }
      }));
      if (focusLast) { const all = $$(".pe-name"); all[all.length - 1]?.focus(); $("#ps-scroll").scrollTop = $("#ps-scroll").scrollHeight; }
      $("#pe-save").addEventListener("click", async e => {
        e.currentTarget.disabled = true; grab();
        const ingredients = [], pending = [], extras = [], byP = {};
        for (const x of rows) {
          const name = x.name.trim(); if (!name) continue;
          const g = x.grams === "" || x.grams == null ? null : Number(x.grams);
          const measure = x.measure || null;
          if (x.link === "__ignore") { extras.push({ name, grams: g, measure }); continue; }
          if (x.link === "__later") { const e2 = { name, grams: g, measure }; if (x.units != null) e2.units = x.units; pending.push(e2); continue; }
          const p = products.find(q => q.id === x.link); if (!p) { pending.push({ name, grams: g, measure }); continue; }
          let amount = g != null ? convert({ grams: g, units: x.units }, p) : (x.orig && x.orig.productId === p.id ? x.orig.amount : null);
          if (amount == null && x.orig && x.orig.productId === p.id && g == null) amount = x.orig.amount ?? null;
          if (amount == null) { ingredients.push({ productId: p.id, name, amount: null, unmeasured: true, grams: g, measure }); continue; }
          amount = Math.round(amount * 1000) / 1000;
          if (byP[p.id]) { byP[p.id].amount = Math.round((byP[p.id].amount + amount) * 1000) / 1000; byP[p.id].grams = (byP[p.id].grams || 0) + (g || 0); continue; }
          const ent = { productId: p.id, name, amount, unit: p.unit, grams: g, measure };
          if (x.units != null) ent.units = x.units;
          byP[p.id] = ent; ingredients.push(ent);
        }
        const steps = meta.steps.split("\n").map(s => stripNum(s).trim()).filter(Boolean);
        await setDoc(doc(db, "recipes", id), {
          name: meta.name.trim() || r.name, minutes: meta.minutes === "" ? null : Number(meta.minutes),
          notes: steps.join("\n"), tip: meta.tip.trim(), ingredients, pending, extras
        }, { merge: true });
        await new Promise(res => setTimeout(res, 60));
        back();
      });
    };
    paint();
  }

  const openDishSheet = (slot, idx) => showDish({ id: dayData(planDay)?.slots?.[slot]?.[idx], slot, idx, mode: "plan" });

  function setSlot(slot, mutate) {
    const days = JSON.parse(JSON.stringify(plan.days));
    const d = days.find(x => x.day === planDay);
    d.slots[slot] = d.slots[slot] || [];
    mutate(d.slots[slot]);
    return savePlan({ days });
  }
  const removeFromPlan = (slot, idx) => setSlot(slot, arr => arr.splice(idx, 1));

  // ---------- Cambiar / añadir plato ----------
  function showSwap(slot, idx, state = {}) {
    let q = state.q || "";
    const slotLabel = PLAN_SLOTS.find(s => s.id === slot).label;
    const cur = idx != null ? dayData(planDay)?.slots?.[slot]?.[idx] : null;
    const curR = cur ? recipeById(cur) : null;
    const base = baseOf(curR);
    const altIds = base ? [base.id, ...(base.alternatives || []).filter(x => x !== base.id)] : [];
    const hasAlts = altIds.length > 1;
    const listFor = () => {
      const all = ctx.getRecipes();
      const match = r => norm(r.name).includes(norm(q));
      let list;
      if (q) list = all.filter(match).sort((a, b) => a.name.localeCompare(b.name, "es"));
      else if (hasAlts) list = altIds.map(recipeById).filter(Boolean);
      else {
        const same = all.filter(r => (r.slots || []).includes(slot) && !r.altFor);
        list = (same.length ? same : all).slice().sort((a, b) => a.name.localeCompare(b.name, "es"));
      }
      return list.filter(r => r.id !== cur);
    };
    const rows = () => {
      const list = listFor();
      return list.map(r => `
        <button class="plan-opt" data-id="${r.id}">
          <span class="plan-thumb">${PLATE_ICON}</span>
          <span class="plan-dish-name">${escapeHtml(r.name)}<small>${[r.minutes ? r.minutes + " min" : "", ((r.ingredients || []).length || (r.pending || []).length) ? "" : "sin receta cargada"].filter(Boolean).join(" · ")}</small></span>
          <span class="plan-chev">›</span>
        </button>`).join("") || `<div class="plan-none">Sin coincidencias.</div>`;
    };
    const note = hasAlts && !q
      ? `Alternativas que propone tu nutricionista para este plato (${altIds.length - 1}). El resto de platos los encuentras con el buscador.`
      : q ? "Resultados de la búsqueda en todos tus platos." : `Platos de ${slotLabel.toLowerCase()}. Usa el buscador para encontrar otros.`;
    openScreen({
      title: idx != null ? "Cambiar plato" : "Añadir plato",
      body: `
        <h3 class="plan-h2">Selecciona el nuevo plato</h3>
        <input type="text" id="sw-q" class="plan-search" placeholder="Buscar platos" value="${escapeHtml(q)}" autocomplete="off">
        <div class="plan-note" id="sw-note">${note}</div>
        <div class="plan-list" id="sw-list">${rows()}</div>`,
      onBack: idx != null ? () => showDish({ id: cur, slot, idx, mode: "plan" }) : closeSheet
    });
    const bind = () => $$("#sw-list .plan-opt").forEach(b => b.addEventListener("click", () => {
      const scroll = $("#ps-scroll")?.scrollTop || 0;
      showDish({ id: b.dataset.id, slot, idx, mode: "preview", from: { q, scroll } });
    }));
    $("#sw-q").addEventListener("input", e => {
      q = e.target.value;
      $("#sw-list").innerHTML = rows();
      $("#sw-note").textContent = q ? "Resultados de la búsqueda en todos tus platos." : note;
      bind();
    });
    bind();
    if (state.scroll) $("#ps-scroll").scrollTop = state.scroll;
  }

  // ---------- Aplicar al calendario ----------
  function openApplySheet() {
    const today = new Date(); const pad = n => String(n).padStart(2, "0");
    let start = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    $("#modalRoot").innerHTML = `
      <div class="overlay" id="ovAP"><div class="sheet plan-sheet">
        <h3 class="plan-title">Aplicar al calendario</h3>
        <div class="field"><label>Fecha del Día 1</label><input type="date" id="ap-start" value="${start}"></div>
        <p class="plan-soft">Rellena el Menú con los 7 días a partir de esa fecha. Lo ya cocinado no se toca; el resto de esas franjas se sobrescribe.</p>
        <div class="sheet-actions"><button class="btn btn-secondary" id="ap-cancel">Cancelar</button><button class="btn btn-primary" id="ap-ok">Aplicar</button></div>
      </div></div>`;
    $("#ovAP").addEventListener("click", e => { if (e.target.id === "ovAP") closeSheet(); });
    $("#ap-cancel").addEventListener("click", closeSheet);
    $("#ap-ok").addEventListener("click", async () => {
      start = $("#ap-start").value;
      if (!start) return;
      for (const d of plan.days) {
        const date = new Date(start + "T00:00:00"); date.setDate(date.getDate() + d.day - 1);
        const dateStr = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
        for (const [slot, ids] of Object.entries(d.slots)) {
          if (!ids.length || ctx.getSlotData(dateStr, slot).cooked) continue;
          const dishes = ids.map(id => ({ recipeId: id, recipeName: recipeById(id)?.name || "" }));
          await ctx.setMealSlot(dateStr, slot, { dishes, cooked: null });
        }
      }
      closeSheet();
    });
  }

  // ---------- Compra del plan ----------
  async function openShopSheet(onlyIds) {
    let persons = 1;
    let days = new Set(plan.days.map(d => d.day));
    let sel = null;
    await materialize(onlyIds || plan.days.flatMap(d => Object.values(d.slots || {}).flat()));
    const idsFor = () => onlyIds || [...days].flatMap(n => Object.values(dayData(n)?.slots || {}).flat());
    const draw = () => {
      const { need, loose } = needsFor(idsFor(), persons);
      const products = ctx.getProducts();
      const rows = Object.entries(need).map(([pid, n]) => {
        const p = products.find(x => x.id === pid); if (!p) return null;
        const have = Number(p.stock) || 0;
        const short = Math.max(0, n - have);
        return { p, n, have, short };
      }).filter(Boolean).sort((a, b) => ZONES.indexOf(a.p.zone) - ZONES.indexOf(b.p.zone) || a.p.name.localeCompare(b.p.name, "es"));
      if (!sel) sel = new Set(rows.filter(r => r.short > 0).map(r => r.p.id));
      $("#modalRoot").innerHTML = `
        <div class="overlay" id="ovSH"><div class="sheet plan-sheet">
          <h3 class="plan-title">Compra del plan</h3>
          ${onlyIds ? "" : `<div class="plan-chips small">${plan.days.map(d => `<button class="plan-chip ${days.has(d.day) ? "active" : ""}" data-d="${d.day}">Día ${d.day}</button>`).join("")}</div>`}
          <div class="field-row"><div class="field"><label>Personas</label><input type="number" id="sh-p" min="1" step="1" value="${persons}"></div></div>
          ${rows.map(r => `
            <label class="plan-shop-row">
              <input type="checkbox" data-pid="${r.p.id}" ${sel.has(r.p.id) ? "checked" : ""}>
              <span class="plan-shop-name">${escapeHtml(r.p.name)}<small>necesitas ${fmtNum(Math.round(r.n * 100) / 100)} ${unitOf(r.p).short} · tienes ${fmtNum(r.have)}</small></span>
              <span class="${r.short > 0 ? "plan-low" : "plan-ok"}">${r.short > 0 ? "faltan " + fmtNum(Math.ceil(r.short * 10) / 10) : "✓"}</span>
            </label>`).join("") || `<div class="plan-none">Ningún ingrediente medible en esta selección.</div>`}
          ${loose.length ? `<p class="plan-soft" style="margin-top:10px;">Sin medir o sin equivalencia (revisa a mano): ${loose.map(escapeHtml).join(", ")}.</p>` : ""}
          <div class="sheet-actions" style="margin-top:12px;"><button class="btn btn-secondary" id="sh-cancel">Cancelar</button><button class="btn btn-primary" id="sh-ok">Añadir a la compra</button></div>
        </div></div>`;
      $("#ovSH").addEventListener("click", e => { if (e.target.id === "ovSH") closeSheet(); });
      $("#sh-cancel").addEventListener("click", closeSheet);
      $("#sh-p").addEventListener("change", e => { persons = Math.max(1, Number(e.target.value) || 1); sel = null; draw(); });
      $$(".plan-chips.small .plan-chip").forEach(b => b.addEventListener("click", () => { const n = Number(b.dataset.d); days.has(n) ? days.delete(n) : days.add(n); sel = null; draw(); }));
      $$(".plan-shop-row input").forEach(c => c.addEventListener("change", () => { c.checked ? sel.add(c.dataset.pid) : sel.delete(c.dataset.pid); }));
      $("#sh-ok").addEventListener("click", async () => {
        const qty = {};
        for (const r of rows) {
          if (!sel.has(r.p.id)) continue;
          const short = Math.max(0, r.n - r.have);
          const step = ["g", "ml"].includes(r.p.unit) ? 1 : ["kg", "l"].includes(r.p.unit) ? 0.1 : 0.5;
          const q = Math.max(step, Math.ceil(short / step) * step);
          qty[r.p.id] = Math.round(q * 100) / 100;
          await ctx.updateProduct(r.p.id, { needsBuy: true });
        }
        await ctx.setShoppingQtyMany(qty);
        closeSheet();
      });
    };
    draw();
  }

  // ---------- Importar plan desde JSON ----------
  function guessZone(name) {
    const n = norm(name);
    const has = (...w) => w.some(x => n.includes(x));
    if (has("ternera", "pollo", "pavo", "cerdo", "lomo", "hamburguesa")) return "Carnes";
    if (has("atun en lata")) return "Otros";
    if (has("bacalao", "merluza", "dorada", "salmon", "gamba", "lubina", "trucha", "lenguado", "pescadilla", "pez espada", "atun", "sepia", "calamar")) return "Pescadería";
    if (has("jamon", "queso", "chorizo")) return "Embutidos y quesos";
    if (has("leche", "yogur", "kefir", "bebida de")) return "Leche y yogures";
    if (has("huevo", "arroz", "macarron", "espagueti", "fideo", "lenteja", "garbanzo", "pasta", "quinoa", "cuscus")) return "Huevos, arroz y pasta";
    if (has("pan ", "pan integral", "avena", "fajita", "tortita")) return "Pan y desayuno";
    if (has("cafe")) return "Café y zumos";
    if (has("pera", "platano", "kiwi", "arandano", "aguacate", "tomate", "zanahoria", "cebolla", "lechuga", "calabac", "calabaza", "puerro", "pimiento", "judia", "espinaca", "champi", "seta", "perejil", "ajo", "patata", "cilantro", "cebolleta", "manzana", "naranja", "limon", "pepino", "rabano", "remolacha", "boniato", "canonigo", "castana", "guisante", "pasas")) return "Frutas y verduras";
    return "Otros";
  }
  const guessUnit = name => (/^(leche|bebida|caldo|cafe|salsa|zumo|kefir)/.test(norm(name)) ? "ml" : "g");
  const guessLocation = zone => (["Carnes", "Pescadería", "Embutidos y quesos", "Leche y yogures"].includes(zone) ? "Nevera" : "Despensa");

  function openImportSheet() {
    let data = null, status = "", choice = {};
    let overwrite = !(plan && (plan.days || []).length);
    // ingredientes de los platos que están realmente en los 7 días del plan (no alternativas)
    const planNames = () => {
      const ids = new Set(data.days.flatMap(d => Object.values(d.slots || {}).flat()));
      return new Set(data.dishes.filter(d => ids.has(d.id)).flatMap(d => d.ingredients.map(i => i.name)));
    };
    const bulk = mode => {
      const pn = planNames();
      Object.keys(choice).forEach(n => {
        if (choice[n] !== "__new" && choice[n] !== "__later") return;
        choice[n] = mode === "all" ? "__new" : mode === "none" ? "__later" : (pn.has(n) ? "__new" : "__later");
      });
      draw2();
    };
    const draw = () => {
      const products = ctx.getProducts();
      let body;
      if (!data) {
        body = `<div class="field"><label>Fichero del plan (.json)</label><input type="file" id="im-file" accept="application/json,.json"></div>
                ${status ? `<div class="tip">${escapeHtml(status)}</div>` : ""}`;
      } else {
        const names = data._order || [...new Set(data.dishes.flatMap(d => d.ingredients.map(i => i.name)))].sort((a, b) => a.localeCompare(b, "es"));
        const count = v => names.filter(n => choice[n] === v).length;
        const opts = products.slice().sort((a, b) => a.name.localeCompare(b.name, "es"));
        body = `
          <p class="plan-soft">${data.dishes.length} platos · ${names.length} ingredientes. Revisa con qué producto de tu inventario se enlaza cada uno. "Crear producto" lo añade ya al Inventario (stock 0); "Crear al usarlo" lo deja pendiente y solo se crea cuando eliges ese plato o lo mandas a la compra.</p>
          <div class="plan-bulk"><button class="btn btn-secondary" data-bulk="plan">Solo los del plan semanal</button><button class="btn btn-secondary" data-bulk="all">Crear todos</button><button class="btn btn-secondary" data-bulk="none">Ninguno ahora</button></div>
          ${plan && (plan.days || []).length ? `<label class="plan-shop-row"><input type="checkbox" id="im-over" ${overwrite ? "checked" : ""}><span class="plan-shop-name">Reemplazar plan y recetas ya cargados<small>Si no, solo se añaden platos y alternativas nuevos, y se rellenan recetas que estaban vacías.</small></span></label>` : ""}
          <p class="plan-soft"><b>${names.filter(n => products.some(p => p.id === choice[n])).length}</b> enlazados · <b>${count("__new")}</b> a crear ya · <b>${count("__later")}</b> al usarlos · <b>${count("__ignore")}</b> sin medir</p>
          <div class="plan-map">${names.map(n => `
            <div class="plan-map-row"><span>${escapeHtml(n)}</span>
              <select data-n="${escapeHtml(n)}">
                <option value="__new" ${choice[n] === "__new" ? "selected" : ""}>➕ Crear producto</option>
                <option value="__later" ${choice[n] === "__later" ? "selected" : ""}>⏳ Incluir después (se crea al usarlo)</option>
                <option value="__ignore" ${choice[n] === "__ignore" ? "selected" : ""}>🚫 No medir</option>
                ${opts.map(p => `<option value="${p.id}" ${choice[n] === p.id ? "selected" : ""}>${escapeHtml(p.name)} (${unitOf(p).short})</option>`).join("")}
              </select></div>`).join("")}</div>`;
      }
      $("#modalRoot").innerHTML = `
        <div class="overlay" id="ovIM"><div class="sheet plan-sheet">
          <h3 class="plan-title">Cargar plan</h3>${body}
          <div class="sheet-actions" style="margin-top:12px;"><button class="btn btn-secondary" id="im-cancel">Cancelar</button>${data ? `<button class="btn btn-primary" id="im-ok">Cargar plan</button>` : ""}</div>
        </div></div>`;
      $("#ovIM").addEventListener("click", e => { if (e.target.id === "ovIM") closeSheet(); });
      $("#im-cancel").addEventListener("click", closeSheet);
      $("#im-file")?.addEventListener("change", async e => {
        try {
          const parsed = JSON.parse(await e.target.files[0].text());
          if (!parsed.dishes || !parsed.days) throw new Error("no parece un plan");
          data = parsed;
          const prods = ctx.getProducts();
          data.dishes.forEach(d => d.ingredients.forEach(i => {
            if (choice[i.name]) return;
            if (isIgnoredIngredient(i.name, DEFAULT_IGNORED)) choice[i.name] = "__ignore";
            else choice[i.name] = matchIngredientToProduct(i.name, prods)?.id || (planNames().has(i.name) ? "__new" : "__later");
          }));
          const rank = n => ({ __new: 0, __later: 1, __ignore: 3 })[choice[n]] ?? 2;
          data._order = [...new Set(data.dishes.flatMap(d => d.ingredients.map(i => i.name)))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "es"));
        } catch (err) { status = "No he podido leer el fichero: " + err.message; }
        draw();
      });
      $("#im-over")?.addEventListener("change", e => { overwrite = e.target.checked; });
      $$("[data-bulk]").forEach(b => b.addEventListener("click", () => bulk(b.dataset.bulk)));
      $$(".plan-map select").forEach(s => s.addEventListener("change", () => { choice[s.dataset.n] = s.value; draw2(); }));
      $("#im-ok")?.addEventListener("click", () => openConfirm(
        "Cargar plan",
        "Se crearán en el Inventario solo los productos marcados como \"Crear producto\"; el resto se crea cuando uses ese plato. Los platos se guardan como recetas. Si marcaste \"Reemplazar\", se sobrescriben las recetas ya cargadas (tus cambios en ellas se pierden).",
        "Cargar", doImport));
    };
    // actualizar solo los contadores sin perder el scroll del listado
    const draw2 = () => {
      const sc = $(".plan-sheet")?.scrollTop || 0;
      draw();
      const sh = $(".plan-sheet"); if (sh) sh.scrollTop = sc;
    };
    // Ejecuta tareas en paralelo (de 10 en 10) mostrando el avance
    const runAll = async (tasks, label) => {
      let done = 0;
      const show = () => { const el = $("#im-progress"); if (el) el.textContent = `${label}: ${done}/${tasks.length}`; };
      show();
      for (let k = 0; k < tasks.length; k += 10) {
        await Promise.all(tasks.slice(k, k + 10).map(t => t().then(() => { done++; show(); })));
      }
    };
    const doImport = async () => {
      $("#modalRoot").innerHTML = `<div class="overlay"><div class="sheet plan-sheet"><h3 class="plan-title">Cargando plan…</h3><p class="plan-soft">No cierres la app hasta que termine.</p><p id="im-progress" style="font-weight:700;"></p></div></div>`;
      try { await doImportInner(); }
      catch (err) {
        console.error(err);
        $("#modalRoot").innerHTML = `<div class="overlay"><div class="sheet plan-sheet"><h3 class="plan-title">No se pudo cargar el plan</h3><p class="plan-soft">${escapeHtml(err.message || String(err))}</p><p class="plan-soft">Es seguro volver a intentarlo: lo ya guardado se reutiliza.</p><div class="sheet-actions"><button class="btn btn-primary" id="im-err-ok">Cerrar</button></div></div></div>`;
        $("#im-err-ok").addEventListener("click", closeSheet);
      }
    };
    const doImportInner = async () => {
      const created = {};
      const prodTasks = Object.entries(choice).filter(([, v]) => v === "__new").map(([name]) => async () => {
        const zone = guessZone(name);
        const clean = name.split("/")[0].trim();
        const ref = await ctx.addProduct({ name: clean.charAt(0).toUpperCase() + clean.slice(1), zone, location: guessLocation(zone), stock: 0, unit: guessUnit(name), needsBuy: false });
        created[name] = ref.id;
      });
      await runAll(prodTasks, "Creando productos");
      const writes = [];
      const products = ctx.getProducts();
      const unitOfNew = name => guessUnit(name);
      let unconverted = 0;
      const existing = ctx.getRecipes();
      for (const d of data.dishes) {
        const ex = existing.find(r => r.id === d.id);
        const fill = ex && !(ex.ingredients || []).length && d.ingredients.length;
        if (ex && !overwrite && !fill) {
          const link = {};
          if (d.alternatives) link.alternatives = d.alternatives;
          if (d.altFor) link.altFor = d.altFor;
          if (d.minutes != null && ex.minutes == null) link.minutes = d.minutes;
          if (d.tip && !ex.tip) link.tip = d.tip;
          if (Object.keys(link).length) writes.push(() => setDoc(doc(db, "recipes", d.id), link, { merge: true }));
          continue;
        }
        const byProduct = {};
        const ingredients = [];
        const extras = [];
        const pending = [];
        d.ingredients.forEach(i => {
          const v = choice[i.name];
          if (v === "__later") { const e = { name: i.name, grams: i.grams }; if (i.measure) e.measure = i.measure; if (i.units != null) e.units = i.units; pending.push(e); return; }
          if (v === "__ignore") { extras.push({ name: i.name, grams: i.grams, measure: i.measure }); return; }
          const pid = v === "__new" ? created[i.name] : v;
          const prod = v === "__new" ? { unit: unitOfNew(i.name) } : products.find(p => p.id === pid);
          const amount = prod ? convert(i, prod) : null;
          if (amount == null) { unconverted++; ingredients.push({ productId: pid, name: i.name, amount: null, unmeasured: true, grams: i.grams, measure: i.measure }); return; }
          if (byProduct[pid]) { byProduct[pid].amount = Math.round((byProduct[pid].amount + amount) * 1000) / 1000; byProduct[pid].grams += i.grams; return; }
          byProduct[pid] = { productId: pid, name: i.name, amount: Math.round(amount * 1000) / 1000, unit: prod.unit, grams: i.grams, measure: i.measure ?? null, ...(i.units != null ? { units: i.units } : {}) };
          ingredients.push(byProduct[pid]);
        });
        writes.push(() => setDoc(doc(db, "recipes", d.id), { name: d.name, ingredients, extras, pending, notes: (d.steps || []).join("\n"), tip: d.tip || "", minutes: d.minutes ?? null, url: "", source: "dieta", slots: d.slots, alternatives: d.alternatives || (ex?.alternatives || []), altFor: d.altFor || null, rating: ex?.rating || 0 }));
      }
      await runAll(writes, "Guardando recetas");
      if (overwrite || !plan) await setDoc(planRef, { version: data.version || 1, source: data.source || "", times: data.times || {}, days: data.days });
      const nDays = (data.days || []).length;
      closeSheet();
      setTimeout(() => openConfirm("Plan cargado", `Listo: ${data.dishes.length} platos y ${nDays} días. Ya los ves en la pestaña Plan; en Menú aparecerán cuando pulses "Al calendario".${unconverted ? ` Además, ${unconverted} ingredientes están en un producto medido en unidades sin equivalencia en gramos: quedan como "no medido".` : ""}`, "Entendido", closeSheet), 200);
    };
    draw();
  }

  return { render };
}
