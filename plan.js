// Sección "Plan": plan semanal del nutricionista (Día 1…7) con platos, recetas e ingredientes.
// Los datos NO viajan en el código: se cargan desde un fichero JSON a Firestore (recipes + state/plan).
import { db, doc, setDoc, deleteDoc, onSnapshot } from "./firebase-config.js";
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
const removedRef = doc(db, "state", "removed"); // ids de alternativas eliminadas: el cargador del plan no las recrea
const portionsRef = doc(db, "state", "portions"); // raciones: { tomas, bea } (1 = ración base de la receta)
const COUNT_UNITS = ["ud", "bolsa", "bote", "paquete"];
// Unidades que se pueden elegir al editar un ingrediente. f = equivalencia en g/ml (cda, cdta y taza son aproximadas).
const QUNITS = [
  { id: "g", short: "g", grp: "mass", f: 1 }, { id: "kg", short: "kg", grp: "mass", f: 1000 },
  { id: "ml", short: "ml", grp: "mass", f: 1 }, { id: "l", short: "l", grp: "mass", f: 1000 },
  { id: "cda", short: "cda", grp: "mass", f: 15 }, { id: "cdta", short: "cdta", grp: "mass", f: 5 }, { id: "taza", short: "taza", grp: "mass", f: 240 },
  { id: "ud", short: "ud", grp: "count" }, { id: "bolsa", short: "bolsa", grp: "count" }, { id: "bote", short: "bote", grp: "count" }, { id: "paquete", short: "paq.", grp: "count" }
];
const QMAP = Object.fromEntries(QUNITS.map(u => [u.id, u]));

export const PLATE_ICON = `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5.2"/><circle cx="12" cy="12" r="2.6"/><path d="M3.5 4v5.5a1.6 1.6 0 0 0 1.6 1.6H6V20M5.2 4v5M7 4v5M20.5 4c-1.6 1.2-2.5 3.2-2.5 5.5V13h2.5V20"/></svg>`;

const svg = (inner, w = 20) => `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
const ICON_BACK = svg(`<path d="M15 5l-7 7 7 7"/>`, 26);
const ICON_MENU = svg(`<path d="M4 7h16M4 12h16M4 17h16"/>`, 26);
const ICON_PERSON = svg(`<circle cx="12" cy="8" r="3.6"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/>`);
const ICON_CLOCK = svg(`<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`);
const ICON_SWAP = svg(`<path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>`, 22);

// Miniatura del plato: la guarda la propia receta (campo thumb, ~5 KB). La imagen grande vive en la colección images/{id}.
export const thumbHtml = r => r && r.thumb
  ? `<span class="plan-thumb has-img"><img src="${r.thumb}" alt="" loading="lazy"></span>`
  : `<span class="plan-thumb">${PLATE_ICON}</span>`;

async function loadBitmap(file) {
  if (window.createImageBitmap) { try { return await createImageBitmap(file); } catch (e) {} }
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => { URL.revokeObjectURL(url); res(im); };
    im.onerror = () => rej(new Error("No se pudo leer la imagen (¿formato no compatible, p. ej. HEIC?)."));
    im.src = url;
  });
}
// Reduce la imagen para guardarla en Firestore (sin Storage): grande ≤ ~380 KB y miniatura cuadrada de 128 px.
async function processImage(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error("El fichero no es una imagen.");
  const bmp = await loadBitmap(file);
  const W = bmp.naturalWidth || bmp.width, H = bmp.naturalHeight || bmp.height;
  const draw = (w, h, sx, sy, sw, sh) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h);
    x.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h); return c;
  };
  let side = 960, q = 0.82, full = "";
  for (let i = 0; i < 6; i++) {
    const k = Math.min(1, side / Math.max(W, H));
    full = draw(Math.round(W * k), Math.round(H * k), 0, 0, W, H).toDataURL("image/jpeg", q);
    if (full.length < 380000) break;
    side = Math.round(side * 0.8); q = Math.max(0.55, q - 0.07);
  }
  if (full.length > 900000) throw new Error("La imagen es demasiado grande para guardarla.");
  const m = Math.min(W, H);
  const thumb = draw(128, 128, (W - m) / 2, (H - m) / 2, m, m).toDataURL("image/jpeg", 0.72);
  return { full, thumb };
}

export function initPlan(ctx) {
  const { $, $$, escapeHtml, fmtNum, unitOf, openConfirm, closeSheet } = ctx;
  let plan = null;

  onSnapshot(planRef, snap => { plan = snap.exists() ? snap.data() : null; ctx.onPlanChange?.(); });
  const factor = v => { const n = Number(String(v).replace(",", ".")); return isFinite(n) && n >= 0 ? n : 1; };
  let portions = { tomas: 1, bea: 1 };
  const pTotal = () => portions.tomas + portions.bea;
  let removedIds = [];
  onSnapshot(removedRef, snap => { removedIds = snap.exists() ? (snap.data().ids || []) : []; });
  onSnapshot(portionsRef, snap => { if (snap.exists()) { const d = snap.data(); portions = { tomas: factor(d.tomas ?? 1), bea: factor(d.bea ?? 1) }; } ctx.onPlanChange?.(); });

  const recipeById = id => ctx.getRecipes().find(r => r.id === id);
  // Favoritos: campo `fav` en la receta (se comparte entre los dos móviles). `favHook` refresca el contador del filtro de la pantalla abierta.
  let favHook = null;
  const favStar = r => `<span class="plan-fav ${r.fav ? "on" : ""}" data-fav="${r.id}" role="button" aria-label="Favorito">${r.fav ? "★" : "☆"}</span>`;
  const favCount = ids => ids.reduce((n, id) => n + (recipeById(id)?.fav ? 1 : 0), 0);
  const setFavChip = on => { const b = $("#sw-fav"); if (!b) return; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); b.querySelector(".tb-ico").textContent = on ? "★" : "☆"; };
  function setHidden(id, on) {
    const r = recipeById(id); if (!r) return;
    r.hidden = on; // optimista
    setDoc(doc(db, "recipes", id), { hidden: on }, { merge: true }).catch(() => {});
  }
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  // Fechas (de hoy en adelante) en las que este plato está elegido en el menú.
  const usedOn = id => {
    const today = todayStr(), out = [];
    for (const ds of Object.keys(ctx.getMenuMap?.() || {})) {
      if (ds < today) continue;
      if (PLAN_SLOTS.some(s => ctx.getDishes(ds, s.id).some(d => d.recipeId === id))) out.push(ds);
    }
    return out.sort();
  };
  // Elimina la alternativa de verdad (receta, imagen y vínculo con su plato base) y la apunta para que el plan no la recree.
  function deleteAlternative(id) {
    const r = recipeById(id); if (!r) return;
    r.hidden = true; // desaparece de las listas al instante; el snapshot confirma el borrado
    const base = r.altFor ? recipeById(r.altFor) : null;
    if (base) { base.alternatives = (base.alternatives || []).filter(x => x !== id); setDoc(doc(db, "recipes", base.id), { alternatives: base.alternatives }, { merge: true }).catch(() => {}); }
    if (r.hasImage) deleteDoc(doc(db, "images", id)).catch(() => {});
    removedIds = [...new Set([...removedIds, id])];
    setDoc(removedRef, { ids: removedIds }, { merge: true }).catch(() => {});
    deleteDoc(doc(db, "recipes", id)).catch(() => {});
  }
  function toggleFav(id) {
    const r = recipeById(id); if (!r) return null;
    r.fav = !r.fav; // optimista; el snapshot de Firestore lo confirma
    setDoc(doc(db, "recipes", id), { fav: r.fav }, { merge: true }).catch(() => {});
    favHook?.();
    return r.fav;
  }
  // Barra superior única: ⭐ (n) filtra favoritos; a su lado, los atajos (solo en las pantallas de cambio de plato).
  const topBar = (t, on, n, actions = true) => `<div class="plan-toolbar">
    <button class="tb-chip fav-chip ${on ? "on" : ""}" id="sw-fav" aria-label="Solo favoritos" aria-pressed="${on}"><span class="tb-ico">${on ? "★" : "☆"}</span><span class="tb-n">(<b id="sw-favn">${n}</b>)</span></button>
    ${actions ? `${t.dateStr ? `<button class="tb-chip" data-more="new"><span class="tb-ico">✨</span>Nueva</button><button class="tb-chip" data-more="free"><span class="tb-ico">✏️</span>Apunte</button>` : ""}<button class="tb-chip" id="sw-mine"><span class="tb-ico">📖</span>Mis recetas</button>` : ""}
  </div>`;
  const productById = id => ctx.getProducts().find(p => p.id === id);
  const savePlan = patch => setDoc(planRef, patch, { merge: true });

  // ---------- Imágenes de los platos ----------
  const imgCache = new Map();
  function loadFull(id, cb) {
    if (imgCache.has(id)) return cb(imgCache.get(id));
    let un = null, finished = false;
    un = onSnapshot(doc(db, "images", id), snap => {
      finished = true;
      if (snap.exists() && snap.data().data) { imgCache.set(id, snap.data().data); cb(snap.data().data); }
      if (un) un();
    });
    if (finished) un();
  }
  async function saveImage(id, file) {
    const { full, thumb } = await processImage(file);
    await setDoc(doc(db, "images", id), { data: full, updatedAt: Date.now() });
    await setDoc(doc(db, "recipes", id), { thumb, hasImage: true }, { merge: true });
    imgCache.set(id, full);
  }
  async function removeImage(id) {
    await deleteDoc(doc(db, "images", id));
    await setDoc(doc(db, "recipes", id), { thumb: "", hasImage: false }, { merge: true });
    imgCache.delete(id);
  }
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

  // ---------- Unidades de cantidad (editor) ----------
  // Equivalencias caseras aproximadas en g/ml (1 ml ≈ 1 g); sirven para descontar del inventario.
  function toProductUnit(qty, qid, p) {
    const qu = QMAP[qid]; if (!qu || qty == null || Number.isNaN(qty)) return null;
    if (COUNT_UNITS.includes(p.unit)) return qu.grp === "count" ? qty : null;
    if (qu.grp === "count") return null; // ud/bolsa… no tienen equivalencia en g/ml
    const base = qty * qu.f;
    return p.unit === "g" || p.unit === "ml" ? base : (p.unit === "kg" || p.unit === "l" ? base / 1000 : null);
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

  // ---------- Destino de un plato: plan base (Día N) o una fecha del Menú ----------
  // t = { day } (plantilla) | { dateStr } (menú)
  const idsOf = (t, slot) => t.dateStr ? ctx.getDishes(t.dateStr, slot).map(d => d.recipeId || null) : (dayData(t.day)?.slots?.[slot] || []);
  async function setDaySlot(day, slot, mutate) {
    const days = JSON.parse(JSON.stringify(plan.days));
    const d = days.find(x => x.day === day);
    d.slots[slot] = d.slots[slot] || [];
    mutate(d.slots[slot]);
    await savePlan({ days });
  }
  async function putDish(t, slot, idx, id) {
    if (t.dateStr) {
      const dishes = ctx.getDishes(t.dateStr, slot).slice();
      const dish = { recipeId: id, recipeName: recipeById(id)?.name || "" };
      if (idx != null) dishes[idx] = dish; else dishes.push(dish);
      return ctx.saveDishes(t.dateStr, slot, dishes);
    }
    return setDaySlot(t.day, slot, arr => { if (idx != null) arr[idx] = id; else arr.push(id); });
  }
  async function dropDish(t, slot, idx) {
    if (t.dateStr) return ctx.saveDishes(t.dateStr, slot, ctx.getDishes(t.dateStr, slot).filter((_, i) => i !== idx));
    return setDaySlot(t.day, slot, arr => arr.splice(idx, 1));
  }

  // ---------- Plan base (Día 1…7): consulta y ajuste de la plantilla ----------
  function openBase(day = 1) {
    if (!plan || !(plan.days || []).length) { openImportSheet(); return; }
    const chips = plan.days.map(d => `<button class="plan-chip ${d.day === day ? "active" : ""}" data-day="${d.day}">Día ${d.day}</button>`).join("");
    const data = dayData(day) || { slots: {} };
    const cards = PLAN_SLOTS.map(s => {
      const ids = data.slots?.[s.id];
      if (ids === undefined && !["desayuno", "comida", "cena"].includes(s.id)) return "";
      const rows = (ids || []).map((id, idx) => {
        const r = recipeById(id);
        return `
          <button class="plan-dish" data-slot="${s.id}" data-idx="${idx}">
            ${thumbHtml(r)}
            <span class="plan-dish-name">${escapeHtml(r ? r.name : "Plato eliminado")}${r?.minutes ? `<small>${fmtNum(r.minutes)} min</small>` : ""}</span>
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
    openScreen({
      title: "Plan base",
      body: `<div class="plan-note">Es la plantilla de 7 días. Desde Menú → ⋯ → «Aplicar plan a esta semana» se copia a la semana que elijas; los cambios que hagas aquí solo afectan a futuras aplicaciones.</div>
        <div class="plan-chips">${chips}</div>${cards}`,
      onBack: closeSheet
    });
    const again = () => openBase(day);
    $$("#ovPS .plan-chip").forEach(b => b.addEventListener("click", () => openBase(Number(b.dataset.day))));
    $$("#ovPS .plan-dish").forEach(b => b.addEventListener("click", () => {
      const slot = b.dataset.slot, idx = Number(b.dataset.idx);
      showDish({ id: idsOf({ day }, slot)[idx], slot, idx, mode: "plan", t: { day }, ret: again });
    }));
    $$("#ovPS .plan-add").forEach(b => b.addEventListener("click", () => showSwap({ day }, b.dataset.slot, null, {}, again)));
  }

  // ---------- Pantallas a pantalla completa (estilo DietoPro) ----------
  const stripNum = t => String(t).replace(/^\s*\d+[.)]\s*/, "");
  const stepsOf = r => (r.notes || "").split("\n").map(stripNum).map(s => s.trim()).filter(Boolean);
  const nice = n => fmtNum(Math.round(n * 10) / 10);
  const gramsLabel = (i, f = 1) => i.qty != null && i.qty !== "" && i.qunit ? `${nice(i.qty * f)} ${QMAP[i.qunit]?.short || i.qunit}`
    : i.grams != null ? `${nice(i.grams * f)} g` : (i.amount != null ? `${nice(i.amount * f)} ${i.unit || ""}`.trim() : "");
  const hasQty = i => (i.qty != null && i.qty !== "" && i.qunit) || i.grams != null || i.amount != null;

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
    favHook = null;
    $("#ps-scroll")?.addEventListener("click", e => {
      const s = e.target.closest?.(".plan-fav"); if (!s) return;
      e.stopPropagation(); e.preventDefault(); // no abre la ficha
      const on = toggleFav(s.dataset.fav); if (on == null) return;
      $$(`#ps-scroll .plan-fav[data-fav="${s.dataset.fav}"]`).forEach(x => { x.classList.toggle("on", on); x.textContent = on ? "★" : "☆"; });
    }, true);
  }

  // Plato base de una lista de alternativas: el propio plato, aquel del que es alternativa, o el que lo lista
  function baseOf(r) {
    if (!r) return null;
    if (r.altFor) return recipeById(r.altFor) || null;
    if ((r.alternatives || []).length) return r;
    return ctx.getRecipes().find(x => (x.alternatives || []).includes(r.id)) || null;
  }

  // mode "plan": plato del día (valoración + menú); mode "preview": alternativa antes de confirmar el cambio
  function showDish({ id, slot, idx, mode, tab = "ing", from, t, ret, locked }) {
    const r = recipeById(id);
    if (!r) return closeSheet();
    const products = ctx.getProducts();
    const steps = stepsOf(r);
    const hasPrep = steps.length > 0 || !!r.tip;
    const curTab = hasPrep ? tab : "ing";
    const row = (i, extra) => `
      <div class="plan-ing">
        <div class="plan-ing-name">${escapeHtml(i.name)}${i.measure && pTotal() === 1 ? `<small>${escapeHtml(i.measure)}</small>` : ""}${extra ? `<small>${extra}</small>` : ""}</div>
        <div class="plan-ing-g">${gramsLabel(i, pTotal())}${hasQty(i) && portions.tomas > 0 && portions.bea > 0 ? `<small>Tomás ${gramsLabel(i, portions.tomas)} · Bea ${gramsLabel(i, portions.bea)}</small>` : ""}</div>
      </div>`;
    let content;
    if (curTab === "ing") {
      const rows = (r.ingredients || []).map(i => {
        const p = i.productId ? products.find(x => x.id === i.productId) : null;
        let stock = "";
        if (p && i.amount != null && !i.unmeasured) {
          const have = Number(p.stock) || 0;
          const need = i.amount * pTotal();
          stock = have >= need ? `<span class="plan-ok">✓ tienes ${fmtNum(have)} ${unitOf(p).short}</span>` : `<span class="plan-low">te faltan ${fmtNum(Math.round((need - have) * 100) / 100)} ${unitOf(p).short}</span>`;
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
      ${r.thumb
        ? `<div class="plan-hero2"><img id="pd-img" data-id="${id}" src="${imgCache.get(id) || r.thumb}" alt=""><button class="plan-hero-btn" id="pd-photo">📷 Cambiar</button></div>`
        : (r.photo ? `<div class="plan-hero" style="background-image:url('${escapeHtml(r.photo)}')"></div>` : "") + `<button class="plan-hero2 empty" id="pd-photo"><span>📷</span><b>Añadir imagen del plato</b></button>`}
      <input type="file" id="pd-file" accept="image/*" hidden>
      <div class="plan-card2">
        <h2 class="plan-h">${escapeHtml(r.name)}</h2>
        <div class="plan-chips2">
          <button class="plan-chip2 plan-chip-btn" id="pd-portions" title="Cambiar raciones">${ICON_PERSON}Tomás + Bea</button>
          ${r.minutes ? `<span class="plan-chip2">${ICON_CLOCK}${fmtNum(r.minutes)} min</span>` : ""}
          <button class="plan-chip2 plan-chip-btn fav-big ${r.fav ? "on" : ""}" id="pd-fav">${r.fav ? "★ Favorito" : "☆ Favorito"}</button>
        </div>
        ${/^https?:\/\//i.test(r.url || "") ? `<a class="plan-link" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">🔗 Ver receta original</a>` : ""}
        ${hasPrep ? `<div class="plan-tabs"><button data-tab="ing" class="${curTab === "ing" ? "on" : ""}">Ingredientes</button><button data-tab="prep" class="${curTab === "prep" ? "on" : ""}">Preparación</button></div>` : `<div style="height:6px"></div>`}
        <div class="plan-tabbody">${content}</div>
      </div>
      ${mode === "plan" ? `
      <div class="plan-rate"><b>Valora este plato</b><span id="pd-stars">${[1, 2, 3, 4, 5].map(n => `<button class="plan-star" data-n="${n}" aria-label="${n} estrellas">${n <= rating ? "★" : "☆"}</button>`).join("")}</span></div>` : ""}`;
    // Si este plato es una alternativa elegida (en cualquier comida), se puede volver al plato original del plan.
    const origId = mode === "plan" && !locked && t?.dateStr && r.altFor && recipeById(r.altFor) ? r.altFor : null;
    const footer = locked ? "" : `<button class="plan-cta" id="pd-swap">${ICON_SWAP}Intercambiar plato</button>${origId ? `<button class="plan-restore" id="pd-restore"><span>↺ Restaurar plato original</span><small>${escapeHtml(recipeById(origId).name)}</small></button>` : ""}`;
    const slotLabel = slot ? (PLAN_SLOTS.find(s => s.id === slot)?.label || "Plato") : "Plato";
    const again = extra => showDish({ id, slot, idx, mode, tab: curTab, from, t, ret, locked, ...extra });
    openScreen({
      title: mode === "plan" ? slotLabel : "Cambiar plato",
      body, footer,
      menu: true,
      onBack: mode === "plan" ? (ret || closeSheet) : () => (from?.view === "other" ? showOther(t, slot, idx, from, ret) : from?.view === "mine" ? showMine(t, slot, idx, from, ret) : showSwap(t, slot, idx, from, ret))
    });
    $$("#ovPS .plan-tabs button").forEach(b => b.addEventListener("click", () => again({ tab: b.dataset.tab })));
    $("#pd-photo").addEventListener("click", () => $("#pd-file").click());
    $("#pd-fav")?.addEventListener("click", e => { const on = toggleFav(id); if (on == null) return; e.currentTarget.classList.toggle("on", on); e.currentTarget.textContent = on ? "★ Favorito" : "☆ Favorito"; });
    $("#pd-portions")?.addEventListener("click", () => showPortions(() => showDish({ id, slot, idx, mode, tab: curTab, from, t, ret, locked })));
    $("#pd-file").addEventListener("change", async e => {
      const file = e.target.files[0]; if (!file) return;
      const btn = $("#pd-photo"); btn.disabled = true; btn.textContent = "Subiendo…";
      try { await saveImage(id, file); }
      catch (err) { ctx.openConfirm("No se pudo guardar la imagen", err.message || "Error desconocido.", "Entendido", () => again({})); return; }
      again({});
    });
    if (r.thumb && !imgCache.has(id)) loadFull(id, url => { const im = $("#pd-img"); if (im && im.dataset.id === id) im.src = url; });
    $$("#ovPS .plan-star").forEach(b => b.addEventListener("click", async () => {
      const n = Number(b.dataset.n);
      await setDoc(doc(db, "recipes", id), { rating: n === rating ? 0 : n }, { merge: true });
      again({});
    }));
    if (mode === "plan") {
      $("#pd-swap")?.addEventListener("click", () => showSwap(t, slot, idx, {}, ret));
      $("#pd-restore")?.addEventListener("click", async e => {
        e.currentTarget.disabled = true;
        await materialize([origId]);
        await putDish(t, slot, idx, origId);
        ret ? ret() : closeSheet();
      });
    } else {
      $("#pd-swap").addEventListener("click", async e => {
        e.currentTarget.disabled = true;
        await materialize([id]);
        await putDish(t, slot, idx, id);
        ret ? ret() : closeSheet();
      });
    }
    $("#ps-menu").addEventListener("click", e => {
      e.stopPropagation();
      if ($("#ps-pop")) return $("#ps-pop").remove();
      $("#ovPS").insertAdjacentHTML("beforeend", `
        <div class="plan-pop" id="ps-pop">
          <button id="pd-edit">✏️ Editar plato e ingredientes</button>
          ${r.thumb ? `<button id="pd-rmimg">🖼 Quitar imagen</button>` : ""}
          ${mode === "plan" ? `<button id="pd-shop">🛒 Añadir a la compra</button>${locked ? "" : `<button id="pd-del" class="danger">🗑 Quitar ${t.dateStr ? "de este día" : "del plan"}</button>`}` : ""}
        </div>`);
      $("#pd-edit").addEventListener("click", () => showEdit({ id, slot, idx, mode, from, t, ret, locked }));
      $("#pd-shop")?.addEventListener("click", () => openShopSheet([id]));
      $("#pd-rmimg")?.addEventListener("click", async () => { await removeImage(id); again({}); });
      $("#pd-del")?.addEventListener("click", async () => { await dropDish(t, slot, idx); ret ? ret() : closeSheet(); });
    });
    $("#ovPS").addEventListener("click", e => { if (!e.target.closest("#ps-pop, #ps-menu")) $("#ps-pop")?.remove(); });
  }
  // ---------- Editar plato / receta (ingredientes con cantidad + unidad, receta, tiempo) ----------
  // args.standalone = { recipe|null, onSaved } → se usa fuera del plan (receta nueva o de "Mis recetas").
  function showEdit(args) {
    const sa = args.standalone || null;
    const id0 = sa ? (sa.recipe?.id || null) : args.id;
    const r = sa ? (sa.recipe || {}) : recipeById(args.id);
    if (!r || (!sa && !id0)) return closeSheet();
    const creating = !id0;
    const products = ctx.getProducts().slice().sort((a, b) => a.name.localeCompare(b.name, "es"));
    const pById = pid => products.find(p => p.id === pid);
    const defQ = p => (p ? ({ kg: "g", l: "ml" }[p.unit] || p.unit) : "ud");
    const qtyOf = i => {
      if (i.qty != null && i.qty !== "" && i.qunit) return { qty: i.qty, qunit: i.qunit };
      if (i.grams != null) return { qty: i.grams, qunit: "g" };
      if (i.units != null) return { qty: i.units, qunit: "ud" };
      if (i.amount != null && !i.unmeasured) return { qty: i.amount, qunit: QMAP[i.unit] ? i.unit : "ud" };
      return { qty: "", qunit: null };
    };
    const rowOf = (i, link) => {
      const q = qtyOf(i), qunit = q.qunit || defQ(pById(link));
      return { name: i.name, qty: q.qty, qunit, link, measure: i.measure || "", units0: i.units ?? null, orig: i, origKey: `${q.qty}|${qunit}`, touched: !!q.qunit };
    };
    const rows = [
      ...(r.ingredients || []).map(i => rowOf(i, i.productId || "__later")),
      ...(r.pending || []).map(i => rowOf(i, "__later")),
      ...(r.extras || []).map(i => rowOf(i, "__ignore"))
    ];
    const meta = { name: r.name || "", minutes: r.minutes ?? "", steps: stepsOf(r).join("\n"), tip: r.tip || "", url: r.url || "" };
    const hintFor = x => {
      const p = pById(x.link);
      if (!p || x.qty === "" || x.qty == null || Number.isNaN(Number(x.qty))) return "";
      return toProductUnit(Number(x.qty), x.qunit, p) == null
        ? `⚠ ${QMAP[x.qunit]?.short || x.qunit} no equivale a ${unitOf(p).short} (unidad del producto): se guarda la cantidad, pero no se descontará del inventario.` : "";
    };
    const rowHtml = (x, n) => `
      <div class="plan-edit-row" data-i="${n}">
        <div class="plan-edit-top">
          <input type="text" class="pe-name" value="${escapeHtml(x.name)}" placeholder="Ingrediente">
          <button class="pe-del" aria-label="Quitar ingrediente">×</button>
        </div>
        <div class="plan-edit-bot">
          <input type="number" class="pe-g" inputmode="decimal" min="0" step="any" value="${x.qty === "" || x.qty == null ? "" : x.qty}" placeholder="0" aria-label="Cantidad">
          <select class="pe-unit" aria-label="Unidad">${QUNITS.map(u => `<option value="${u.id}" ${x.qunit === u.id ? "selected" : ""}>${u.short}</option>`).join("")}</select>
        </div>
        <select class="pe-link" aria-label="Producto del inventario">
          <option value="__later" ${x.link === "__later" ? "selected" : ""}>⏳ Sin producto aún</option>
          <option value="__ignore" ${x.link === "__ignore" ? "selected" : ""}>🚫 No medir</option>
          ${products.map(p => `<option value="${p.id}" ${x.link === p.id ? "selected" : ""}>${escapeHtml(p.name)} (${unitOf(p).short})</option>`).join("")}
        </select>
        <div class="plan-edit-hint">${escapeHtml(hintFor(x))}</div>
      </div>`;
    const canDelete = !creating && r.source !== "dieta";
    const hasUrl = !!sa || r.source !== "dieta" || !!r.url; // recetas propias: siempre se puede guardar el enlace
    const body = () => `
      <div class="plan-card2">
        <label class="plan-edit-lbl">Nombre del plato</label>
        <input type="text" id="pe-title" class="plan-edit-in" value="${escapeHtml(meta.name)}" placeholder="Nombre">
        <label class="plan-edit-lbl">Tiempo (minutos)</label>
        <input type="number" id="pe-min" class="plan-edit-in" inputmode="numeric" min="0" value="${meta.minutes}" placeholder="Opcional">
        <label class="plan-edit-lbl">Ingredientes <small>(ración base de 1 persona)</small></label>
        <div id="pe-rows">${rows.map(rowHtml).join("")}</div>
        <button class="btn btn-secondary" id="pe-add" style="margin:10px 0 4px;">+ Añadir ingrediente</button>
        <label class="plan-edit-lbl">Preparación <small>(un paso por línea)</small></label>
        <textarea id="pe-steps" class="plan-edit-in" rows="${creating ? 5 : 8}">${escapeHtml(meta.steps)}</textarea>
        <label class="plan-edit-lbl">Nota (opcional)</label>
        <textarea id="pe-tip" class="plan-edit-in" rows="2">${escapeHtml(meta.tip)}</textarea>
        ${hasUrl ? `<label class="plan-edit-lbl">Enlace a la receta (opcional)</label><input type="text" id="pe-url" class="plan-edit-in" value="${escapeHtml(meta.url)}" placeholder="https://…">` : ""}
        ${canDelete ? `<button class="btn btn-danger" id="pe-delete" style="margin-top:22px;width:100%;">Eliminar este plato</button>` : ""}
      </div>`;
    const back = sa ? (sa.onBack || closeSheet) : () => showDish({ ...args, id: id0 });
    const grab = () => { // vuelca los campos del DOM a los datos
      meta.name = $("#pe-title").value; meta.minutes = $("#pe-min").value; meta.steps = $("#pe-steps").value; meta.tip = $("#pe-tip").value;
      if ($("#pe-url")) meta.url = $("#pe-url").value;
      $$("#ovPS .plan-edit-row").forEach(el => {
        const x = rows[Number(el.dataset.i)]; if (!x) return;
        x.name = el.querySelector(".pe-name").value; x.qty = el.querySelector(".pe-g").value;
        x.qunit = el.querySelector(".pe-unit").value; x.link = el.querySelector(".pe-link").value;
      });
    };
    const clean = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
    const withTimeout = (p, ms = 2500) => Promise.race([p, new Promise(res => setTimeout(res, ms))]); // sin conexión no se queda colgado
    const paint = focusLast => {
      openScreen({ title: creating ? "Nueva receta" : "Editar plato", body: body(), footer: `<button class="plan-cta" id="pe-save">${creating ? "Guardar receta" : "Guardar cambios"}</button>`, onBack: back });
      $$("#ovPS .pe-del").forEach(b => b.addEventListener("click", () => { grab(); rows.splice(Number(b.closest(".plan-edit-row").dataset.i), 1); paint(); }));
      $("#pe-add").addEventListener("click", () => { grab(); rows.push({ name: "", qty: "", qunit: "ud", link: "__later", measure: "", units0: null, orig: null, origKey: null, touched: false, auto: true }); paint(true); });
      const refresh = el => { const x = rows[Number(el.dataset.i)]; grab(); el.querySelector(".plan-edit-hint").textContent = hintFor(x); return x; };
      // Al enlazar un producto, la unidad por defecto es la suya (no "g"), salvo que ya haya cantidad o hayas elegido otra.
      const adoptUnit = (el, x) => {
        const p = pById(x.link);
        if (p && !x.touched && (x.qty === "" || x.qty == null)) { x.qunit = defQ(p); el.querySelector(".pe-unit").value = x.qunit; }
      };
      $$("#ovPS .plan-edit-row").forEach(el => {
        el.querySelector(".pe-g").addEventListener("input", () => refresh(el));
        el.querySelector(".pe-unit").addEventListener("change", () => { const x = refresh(el); x.touched = true; });
        el.querySelector(".pe-link").addEventListener("change", () => { const x = refresh(el); adoptUnit(el, x); refresh(el); });
        el.querySelector(".pe-name").addEventListener("change", () => {
          const x = refresh(el);
          if (x.auto && x.name.trim()) {
            const m = matchIngredientToProduct(x.name, products)?.id;
            if (m) { el.querySelector(".pe-link").value = m; x.link = m; adoptUnit(el, x); refresh(el); }
          }
        });
      });
      if (focusLast) { const all = $$("#ovPS .pe-name"); all[all.length - 1]?.focus(); $("#ps-scroll").scrollTop = $("#ps-scroll").scrollHeight; }
      $("#pe-delete")?.addEventListener("click", () => ctx.openConfirm("Eliminar plato", `¿Eliminar "${r.name}"? Los días del menú que lo usan quedarán vacíos.`, "Eliminar", async () => {
        await withTimeout(Promise.all([ctx.deleteRecipe(id0), deleteDoc(doc(db, "images", id0))]));
        if (sa) { closeSheet(); sa.onSaved?.(null, null); } else if (args.ret) args.ret(); else closeSheet();
      }, true));
      $("#pe-save").addEventListener("click", async e => {
        grab();
        if (!meta.name.trim()) { $("#pe-title").focus(); return; }
        e.currentTarget.disabled = true;
        const ingredients = [], pending = [], extras = [], byP = {};
        for (const x of rows) {
          const name = x.name.trim(); if (!name) continue;
          const qty = x.qty === "" || x.qty == null || Number.isNaN(Number(x.qty)) ? null : Number(x.qty);
          const qu = QMAP[x.qunit];
          const same = x.origKey != null && x.origKey === `${x.qty}|${x.qunit}`; // cantidad y unidad sin tocar
          const measure = same ? (x.measure || null) : null; // la medida casera ("1 cucharada") describe la cantidad original
          const grams = qty != null && qu?.grp === "mass" ? Math.round(qty * qu.f * 1000) / 1000 : null;
          let units = qty != null && qu?.grp === "count" ? qty : null;
          if (units == null && same && x.units0 != null) units = x.units0;
          const q = qty != null ? { qty, qunit: x.qunit } : {};
          if (x.link === "__ignore") { extras.push(clean({ name, grams, measure, ...q })); continue; }
          if (x.link === "__later") { pending.push(clean({ name, grams, measure, units: units ?? undefined, ...q })); continue; }
          const p = pById(x.link); if (!p) { pending.push(clean({ name, grams, measure, ...q })); continue; }
          let amount = qty != null ? toProductUnit(qty, x.qunit, p) : null;
          if (qty == null && x.orig && x.orig.productId === p.id && x.orig.amount != null) amount = x.orig.amount; // sin cantidad nueva: conserva la anterior
          if (amount == null) { ingredients.push(clean({ productId: p.id, name, amount: null, unmeasured: true, grams, measure, units: units ?? undefined, ...q })); continue; }
          amount = Math.round(amount * 1000) / 1000;
          if (byP[p.id]) { // el mismo producto dos veces: se suman y se pierde la cantidad "tal cual" (queda en la unidad del producto)
            const b = byP[p.id]; b.amount = Math.round((b.amount + amount) * 1000) / 1000;
            b.grams = b.grams != null || grams != null ? (b.grams || 0) + (grams || 0) : null; delete b.qty; delete b.qunit; delete b.measure; continue;
          }
          const ent = clean({ productId: p.id, name, amount, unit: p.unit, grams, measure, units: units ?? undefined, ...q });
          byP[p.id] = ent; ingredients.push(ent);
        }
        const steps = meta.steps.split("\n").map(s => stripNum(s).trim()).filter(Boolean);
        const data = { name: meta.name.trim(), minutes: meta.minutes === "" ? null : Number(meta.minutes), notes: steps.join("\n"), tip: meta.tip.trim(), ingredients, pending, extras, updatedAt: Date.now() };
        if (hasUrl) { const u = meta.url.trim(); data.url = u && !/^https?:\/\//i.test(u) ? "https://" + u : u; }
        let newId = id0;
        if (creating) { newId = "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); Object.assign(data, { source: "propia" }); }
        await withTimeout(setDoc(doc(db, "recipes", newId), data, { merge: true }));
        await new Promise(res => setTimeout(res, 60));
        if (sa) { closeSheet(); sa.onSaved?.(newId, data.name); } else back();
      });
    };
    paint();
  }

  // ---------- Cambiar / añadir plato ----------
  // Alternativas que propone el plan para un plato (el plato base y sus alternativas), sin el propio plato.
  // Día del plan que corresponde a una fecha del menú (mismo cálculo que «Aplicar el plan»: el día 1 es el día de la semana elegido al aplicarlo).
  const planDayOf = dateStr => {
    const [y, m, d] = String(dateStr || "").split("-").map(Number);
    if (!y) return null;
    const i = (new Date(y, m - 1, d).getDay() + 6) % 7; // 0 = lunes
    const startDow = Number.isInteger(plan?.startDow) ? plan.startDow : 0;
    return ((i - startDow + 7) % 7) + 1;
  };
  const altsOf = (cur, t, slot, idx, withHidden = false) => {
    const ok = (x, i, a) => a.indexOf(x) === i && x !== cur && recipeById(x) && (withHidden || !recipeById(x).hidden);
    const base = baseOf(cur ? recipeById(cur) : null);
    if (base) return [base.id, ...(base.alternatives || [])].filter(ok);
    // El plato actual no es un plato del plan con alternativas (p. ej. ya lo cambiaste por una receta tuya):
    // se usan las alternativas del plato que ocupa ESA posición en la comida del plan (el principal con las suyas, el postre con las suyas),
    // sin mezclar las de otros platos de la misma comida.
    if (!t?.dateStr || !slot || idx == null) return [];
    const orig = (dayData(planDayOf(t.dateStr))?.slots?.[slot] || [])[idx];
    if (!orig || orig === cur) return [];
    const alts = recipeById(orig)?.alternatives || [];
    return alts.length ? [orig, ...alts].filter(ok) : [];
  };
  const TRASH = `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5"/></svg>`;
  const optRows = (list, { swipe = false } = {}) => list.map(r => (swipe && r.altFor ? `<div class="plan-swipe" data-id="${r.id}"><button class="plan-swipe-del" data-del="${r.id}" aria-label="Eliminar ${escapeHtml(r.name)}">${TRASH}</button>` : "") + `
    <button class="plan-opt" data-id="${r.id}">
      ${thumbHtml(r)}
      <span class="plan-dish-name">${escapeHtml(r.name)}<small>${[r.minutes ? r.minutes + " min" : "", ((r.ingredients || []).length || (r.pending || []).length) ? "" : "sin receta cargada"].filter(Boolean).join(" · ")}</small></span>
      ${favStar(r)}<span class="plan-chev">›</span>
    </button>` + (swipe && r.altFor ? "</div>" : "")).join("");

  // CAMBIAR PLATO: únicamente las alternativas que propone el plan para este plato.
  function showAlts(t, slot, idx, state = {}, ret) {
    const cur = idsOf(t, slot)[idx];
    let ids = altsOf(cur, t, slot, idx);
    const hiddenIds = () => altsOf(cur, t, slot, idx, true).filter(x => recipeById(x)?.hidden && removedIds.indexOf(x) < 0);
    if (!ids.length && !hiddenIds().length) return showOther(t, slot, idx, { ...state, noAlts: true }, ret); // sin alternativas propuestas: directo a "otro plato"
    let q = state.q || "", fav = !!state.fav;
    const list = () => ids.map(recipeById).filter(r => r && (!fav || r.fav) && (!q || norm(r.name).includes(norm(q)))).sort((a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" })); // orden alfabético
    const rows = () => optRows(list(), { swipe: true }) || `<div class="plan-none">${!ids.length ? "No quedan alternativas para este plato." : fav && !q ? "Aún no has marcado ninguna de estas alternativas como favorita. Toca ☆ en las que más os gusten." : "Sin coincidencias entre las alternativas."}</div>`;
    const ph = () => `Buscar entre las ${ids.length} alternativas`;
    // Pista para descubrir el gesto: solo las primeras veces.
    let showHint = false;
    try { const n = Number(localStorage.getItem("despensa_swipe_hint") || 0); if (n < 3 && list().some(r => r.altFor)) { showHint = true; localStorage.setItem("despensa_swipe_hint", String(n + 1)); } } catch (e) {}
    openScreen({
      title: "Cambiar plato",
      menu: hiddenIds().length > 0, // solo si quedan alternativas «quitadas» de la versión anterior
      body: `
        <input type="text" id="sw-q" class="plan-search" placeholder="${ph()}" value="${escapeHtml(q)}" autocomplete="off">
        ${topBar(t, fav, favCount(ids))}
        ${showHint ? `<div class="plan-cap" id="sw-hint">← Desliza una alternativa hacia la izquierda para eliminarla</div>` : ""}
        <div class="plan-list" id="sw-list">${rows()}</div>`,
      footer: `<div class="plan-undo" id="sw-undo" hidden></div><button class="plan-cta soft" id="sw-other">Elegir otro plato del plan</button>`,
      onBack: () => showDish({ id: cur, slot, idx, mode: "plan", t, ret })
    });
    let swipedAt = 0, openRow = null;
    const msg = (html, ms = 5000) => { const u = $("#sw-undo"); u.hidden = false; u.innerHTML = html; clearTimeout(msg.tm); msg.tm = setTimeout(() => { u.hidden = true; }, ms); };
    const bind = () => {
      $$("#sw-list .plan-opt").forEach(b => b.addEventListener("click", () => {
        if (Date.now() - swipedAt < 120) return;            // el soltar de un deslizamiento no abre la ficha
        if (openRow) { closeRow(openRow); return; }          // con la papelera abierta, tocar la fila solo la cierra
        const scroll = $("#ps-scroll")?.scrollTop || 0;
        showDish({ id: b.dataset.id, slot, idx, mode: "preview", from: { view: "alts", q, scroll, fav }, t, ret });
      }));
      $$("#sw-list .plan-swipe-del").forEach(b => b.addEventListener("click", () => askDelete(b.dataset.del)));
    };
    const W = 88; // ancho de la papelera abierta
    const setX = (row, x) => { row.querySelector(".plan-opt").style.transform = x ? `translateX(${x}px)` : ""; row.style.setProperty("--w", `${Math.abs(x)}px`); row.style.setProperty("--p", Math.min(1, Math.abs(x) / W)); row.classList.toggle("swiping", !!x); };
    const closeRow = row => { row.querySelector(".plan-opt").style.transition = ""; setX(row, 0); row.classList.remove("open"); if (openRow === row) openRow = null; };
    const askDelete = id => {
      const r = recipeById(id); if (!r) return;
      const used = usedOn(id);
      if (used.length) { // elegida en el menú: no se elimina para no dejarlo roto
        const [y, m, d] = used[0].split("-"); closeRow($(`#sw-list .plan-swipe[data-id="${id}"]`));
        return msg(`<span>«${escapeHtml(r.name)}» está elegida el ${d}/${m}${used.length > 1 ? ` y ${used.length - 1} día${used.length > 2 ? "s" : ""} más` : ""}. Cámbiala antes de eliminarla.</span>`, 7000);
      }
      deleteAlternative(id); ids = ids.filter(x => x !== id); openRow = null;
      const row = $(`#sw-list .plan-swipe[data-id="${id}"]`);
      row.style.maxHeight = `${row.offsetHeight}px`; row.getBoundingClientRect(); row.classList.add("removing");
      setTimeout(() => { row.remove(); if (!$("#sw-list .plan-opt")) $("#sw-list").innerHTML = rows(); }, 230);
      $("#sw-q").placeholder = ph(); favHook?.(); $("#sw-hint")?.remove();
      try { localStorage.setItem("despensa_swipe_hint", "3"); } catch (e) {}
      msg(`<span>Eliminada: ${escapeHtml(r.name)}</span>`, 3500);
    };
    // Gesto: deslizar a la izquierda -> aparece la papelera (crece con el dedo) -> pulsarla elimina.
    const listEl = $("#sw-list"); let g = null;
    listEl.addEventListener("pointerdown", e => {
      const row = e.target.closest(".plan-swipe"); if (!row || e.target.closest(".plan-swipe-del, .plan-fav")) return;
      if (openRow && openRow !== row) closeRow(openRow);
      g = { row, id: e.pointerId, x0: e.clientX, y0: e.clientY, base: row.classList.contains("open") ? -W : 0, lock: null };
    });
    listEl.addEventListener("pointermove", e => {
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
      if (!g.lock) {
        if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.4) { g.lock = "h"; try { g.row.setPointerCapture(g.id); } catch (err) {} g.row.querySelector(".plan-opt").style.transition = "none"; }
        else if (Math.abs(dy) > 8) { g = null; return; }
        else return;
      }
      setX(g.row, Math.max(-W * 1.7, Math.min(0, g.base + dx)));
    });
    const end = e => {
      if (!g || e.pointerId !== g.id) return;
      const row = g.row, was = g.lock; g = null; if (was !== "h") return;
      swipedAt = Date.now();
      const opt = row.querySelector(".plan-opt"); opt.style.transition = "";
      const x = Number((opt.style.transform.match(/-?[\d.]+/) || [0])[0]);
      if (x < -W * 0.5) { setX(row, -W); row.classList.add("open"); openRow = row; } else closeRow(row);
    };
    listEl.addEventListener("pointerup", end); listEl.addEventListener("pointercancel", end);
    $("#sw-q").addEventListener("input", e => { q = e.target.value; openRow = null; $("#sw-list").innerHTML = rows(); bind(); });
    bindPills(t, slot, idx, ret, { back: "alts" });
    favHook = () => { $("#sw-favn").textContent = favCount(ids); };
    $("#sw-fav").addEventListener("click", () => { fav = !fav; setFavChip(fav); openRow = null; $("#sw-list").innerHTML = rows(); bind(); });
    $("#sw-other").addEventListener("click", () => showOther(t, slot, idx, {}, ret));
    $("#ps-menu")?.addEventListener("click", e => {
      e.stopPropagation();
      if ($("#ps-pop")) return $("#ps-pop").remove();
      $("#ovPS").insertAdjacentHTML("beforeend", `<div class="plan-pop" id="ps-pop"><button id="al-hidden">👁 Quitadas (${hiddenIds().length})</button></div>`);
      $("#al-hidden").addEventListener("click", () => showHiddenAlts(t, slot, idx, { q, fav }, ret));
    });
    $("#ovPS").addEventListener("click", e => { if (!e.target.closest("#ps-pop, #ps-menu")) $("#ps-pop")?.remove(); });
    bind();
    if (state.scroll) $("#ps-scroll").scrollTop = state.scroll;
  }

  // Alternativas quitadas de este plato (de versiones anteriores): se pueden volver a incluir o eliminar para siempre.
  function showHiddenAlts(t, slot, idx, state = {}, ret) {
    const cur = idsOf(t, slot)[idx];
    const hid = () => altsOf(cur, t, slot, idx, true).map(recipeById).filter(r => r?.hidden).sort((a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" }));
    const rows = () => hid().map(r => `<div class="plan-opt plan-hid-row">${thumbHtml(r)}<span class="plan-dish-name">${escapeHtml(r.name)}</span><button class="plan-back-in" data-un="${r.id}">↺ Incluir</button><button class="plan-back-in plan-hid-del" data-rm="${r.id}" aria-label="Eliminar definitivamente">🗑</button></div>`).join("");
    openScreen({
      title: "Alternativas quitadas",
      body: `<div class="plan-cap">↺ la devuelve a la lista · 🗑 la elimina para siempre</div><div class="plan-list" id="sw-list">${rows()}</div>
             <button class="plan-cta soft plan-hid-all" id="hid-all" style="margin-top:12px;">🗑 Eliminar todas las quitadas</button>`,
      onBack: () => showAlts(t, slot, idx, state, ret)
    });
    const after = () => { if (!$("#sw-list .plan-opt")) showAlts(t, slot, idx, state, ret); };
    $$("#sw-list [data-un]").forEach(b => b.addEventListener("click", () => {
      setHidden(b.dataset.un, false);
      b.closest(".plan-opt").remove(); after();
    }));
    $$("#sw-list [data-rm]").forEach(b => b.addEventListener("click", () => {
      const id = b.dataset.rm;
      if (usedOn(id).length) { b.textContent = "En el menú"; return; } // elegida en el menú: no se borra para no dejarlo roto
      deleteAlternative(id); b.closest(".plan-opt").remove(); after();
    }));
    $("#hid-all")?.addEventListener("click", () => {
      const list = hid().filter(r => !usedOn(r.id).length);
      if (!list.length) return;
      openConfirm("Eliminar todas las quitadas", `Se eliminarán para siempre ${list.length} alternativa${list.length === 1 ? "" : "s"}. No se podrán recuperar.`, "Eliminar", () => { list.forEach(r => deleteAlternative(r.id)); closeSheet(); showAlts(t, slot, idx, state, ret); });
    });
  }

  function bindPills(t, slot, idx, ret, backState) {
    $$("#ovPS [data-more]").forEach(b => b.addEventListener("click", () => { closeSheet(); ctx.addFlow(b.dataset.more, t.dateStr, slot, idx); })); // sustituye este plato
    $("#sw-mine")?.addEventListener("click", () => showMine(t, slot, idx, { ...backState }, ret));
  }

  // MIS RECETAS (selector): tus recetas propias, para sustituir este plato.
  function showMine(t, slot, idx, state = {}, ret) {
    const cur = idsOf(t, slot)[idx];
    let q = state.q || "", fav = !!state.fav;
    const mineFavs = () => ctx.getRecipes().filter(r => r.source !== "dieta" && r.id !== cur && r.fav).length;
    const mine = () => ctx.getRecipes().filter(r => r.source !== "dieta" && r.id !== cur && (!fav || r.fav) && (!q || norm(r.name).includes(norm(q)))).sort((a, b) => a.name.localeCompare(b.name, "es"));
    const rows = () => optRows(mine()) || `<div class="plan-none">${q ? "Sin coincidencias." : "Aún no tienes recetas propias. Crea una con «Receta nueva»."}</div>`;
    openScreen({
      title: "Mis recetas",
      body: `
        <input type="text" id="sw-q" class="plan-search" placeholder="Buscar en mis recetas" value="${escapeHtml(q)}" autocomplete="off">
        ${topBar(t, fav, mineFavs(), false)}
        <div class="plan-list" id="sw-list">${rows()}</div>`,
      onBack: () => state.back === "other" ? showOther(t, slot, idx, { noAlts: state.noAlts }, ret) : showAlts(t, slot, idx, {}, ret)
    });
    const bind = () => $$("#sw-list .plan-opt").forEach(b => b.addEventListener("click", () => {
      const scroll = $("#ps-scroll")?.scrollTop || 0;
      showDish({ id: b.dataset.id, slot, idx, mode: "preview", from: { view: "mine", q, scroll, fav, back: state.back, noAlts: state.noAlts }, t, ret });
    }));
    $("#sw-q").addEventListener("input", e => { q = e.target.value; $("#sw-list").innerHTML = rows(); bind(); });
    favHook = () => { $("#sw-favn").textContent = mineFavs(); };
    $("#sw-fav").addEventListener("click", () => { fav = !fav; setFavChip(fav); $("#sw-list").innerHTML = rows(); bind(); });
    bind();
    if (state.scroll) $("#ps-scroll").scrollTop = state.scroll;
  }

  // ELEGIR OTRO PLATO: recetas guardadas y otros platos del plan que NO están entre las alternativas propuestas.
  function showOther(t, slot, idx, state = {}, ret) {
    const cur = idsOf(t, slot)[idx];
    const proposed = new Set(altsOf(cur, t, slot, idx)); if (cur) proposed.add(cur);
    let q = state.q || "", fav = !!state.fav;
    const slotLabel = PLAN_SLOTS.find(s => s.id === slot).label;
    const byName = (a, b) => a.name.localeCompare(b.name, "es");
    const sectionsFor = () => {
      const all = ctx.getRecipes().filter(r => r.source === "dieta" && !proposed.has(r.id) && !r.altFor && (!fav || r.fav));
      if (q) return [{ h: "", list: all.filter(r => norm(r.name).includes(norm(q))).sort(byName) }];
      const same = all.filter(r => (r.slots || []).includes(slot)).sort(byName);
      return [{ h: `Otros platos del plan · ${slotLabel.toLowerCase()}`, list: same.length ? same : all.sort(byName) }];
    };
    const rows = () => sectionsFor().map(sec => (sec.h ? `<div class="plan-sec-h">${escapeHtml(sec.h)}</div>` : "") + optRows(sec.list)).join("") || `<div class="plan-none">Sin coincidencias.</div>`;
    const otherFavs = () => ctx.getRecipes().filter(r => r.source === "dieta" && !proposed.has(r.id) && !r.altFor && r.fav).length;
    const back = state.noAlts ? () => showDish({ id: cur, slot, idx, mode: "plan", t, ret }) : () => showAlts(t, slot, idx, {}, ret);
    const note = state.noAlts ? "El plan no propone alternativas para este plato. Puedes usar una receta tuya o elegir otro plato del plan."
      : q ? "Resultados entre los platos del plan." : "Otros platos del plan que no están entre las alternativas propuestas.";
    openScreen({
      title: "Elegir otro plato",
      body: `
        <input type="text" id="sw-q" class="plan-search" placeholder="Buscar platos del plan" value="${escapeHtml(q)}" autocomplete="off">
        ${topBar(t, fav, otherFavs())}
        ${state.noAlts ? `<div class="plan-note" id="sw-note">${note}</div>` : `<div class="plan-cap" id="sw-note">${note}</div>`}
        <div class="plan-list" id="sw-list">${rows()}</div>`,
      onBack: back
    });
    const bind = () => $$("#sw-list .plan-opt").forEach(b => b.addEventListener("click", () => {
      const scroll = $("#ps-scroll")?.scrollTop || 0;
      showDish({ id: b.dataset.id, slot, idx, mode: "preview", from: { view: "other", q, scroll, fav, noAlts: state.noAlts }, t, ret });
    }));
    bindPills(t, slot, idx, ret, { back: "other", noAlts: state.noAlts });
    favHook = () => { $("#sw-favn").textContent = otherFavs(); };
    $("#sw-fav").addEventListener("click", () => { fav = !fav; setFavChip(fav); $("#sw-list").innerHTML = rows(); bind(); });
    $("#sw-q").addEventListener("input", e => {
      q = e.target.value; $("#sw-list").innerHTML = rows(); bind();
      $("#sw-note").textContent = q ? "Resultados entre los platos del plan." : note;
    });
    bind();
    if (state.scroll) $("#ps-scroll").scrollTop = state.scroll;
  }

  // ---------- Raciones: cuánto come cada uno respecto a la ración base de la receta ----------
  function showPortions(onDone) {
    $("#modalRoot").innerHTML = `
      <div class="overlay" id="ovPT"><div class="sheet plan-sheet">
        <h3 class="plan-title">Raciones</h3>
        <p class="plan-soft">1 = la ración base de la receta (en los platos de la nutricionista, la suya). Si Bea come, por ejemplo, un 80 %, pon 0,8. Con 0 esa persona no cuenta.</p>
        <div class="field-row">
          <div class="field"><label>Tomás ×</label><input type="number" id="pt-t" inputmode="decimal" min="0" step="0.05" value="${portions.tomas}"></div>
          <div class="field"><label>Bea ×</label><input type="number" id="pt-b" inputmode="decimal" min="0" step="0.05" value="${portions.bea}"></div>
        </div>
        <p class="plan-soft" id="pt-note">Se aplica a las cantidades que ves, a la compra y a lo que se descuenta del inventario.</p>
        <div class="sheet-actions" style="margin-top:12px;"><button class="btn btn-secondary" id="pt-cancel">Cancelar</button><button class="btn btn-primary" id="pt-ok">Guardar</button></div>
      </div></div>`;
    const done = () => { closeSheet(); onDone?.(); };
    $("#pt-cancel").addEventListener("click", done);
    $("#ovPT").addEventListener("click", e => { if (e.target.id === "ovPT") done(); });
    $("#pt-ok").addEventListener("click", async () => {
      const t = factor($("#pt-t").value), b = factor($("#pt-b").value);
      if (t + b <= 0) { $("#pt-note").textContent = "Al menos una de las dos raciones debe ser mayor que 0."; return; }
      portions = { tomas: t, bea: b };
      try { await Promise.race([setDoc(portionsRef, { tomas: t, bea: b }, { merge: true }), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 2500))]); } catch (e) { /* queda en la cola offline de Firestore */ }
      done();
    });
  }

  // ---------- Mis recetas: recetas propias (lo que encuentras fuera: Instagram, webs… con su enlace) ----------
  function showMyRecipes(state = {}) {
    let q = state.q || "";
    const own = () => ctx.getRecipes().filter(r => r.source !== "dieta");
    const mine = () => own().filter(r => !q || norm(r.name).includes(norm(q))).sort((a, b) => a.name.localeCompare(b.name, "es"));
    const rows = () => mine().map(r => `
      <button class="plan-opt" data-id="${r.id}">
        ${thumbHtml(r)}
        <span class="plan-dish-name">${escapeHtml(r.name)}<small>${[r.minutes ? r.minutes + " min" : "", r.url ? "🔗 con enlace" : "", ((r.ingredients || []).length || (r.pending || []).length) ? "" : "sin ingredientes"].filter(Boolean).join(" · ")}</small></span>
        ${favStar(r)}<span class="plan-chev">›</span>
      </button>`).join("") || `<div class="plan-none">${own().length ? "Sin coincidencias." : "Aún no tienes recetas propias. Cuando encuentres una (Instagram, una web…), añádela aquí con su enlace y sus ingredientes."}</div>`;
    openScreen({
      title: "Mis recetas",
      body: `
        ${own().length > 5 ? `<input type="text" id="mr-q" class="plan-search" placeholder="Buscar en mis recetas" value="${escapeHtml(q)}" autocomplete="off">` : ""}
        <div class="plan-note">Aquí van las recetas que no son de tu nutricionista. Puedes usarlas en cualquier día desde «Cambiar plato → Elegir otro plato» o «Añadir plato».</div>
        <div class="plan-list" id="mr-list">${rows()}</div>`,
      footer: `<button class="plan-cta" id="mr-new">+ Nueva receta</button>`,
      onBack: closeSheet
    });
    const bind = () => $$("#mr-list .plan-opt").forEach(b => b.addEventListener("click", () =>
      showDish({ id: b.dataset.id, mode: "plan", locked: true, ret: () => showMyRecipes({ q }) })));
    $("#mr-q")?.addEventListener("input", e => { q = e.target.value; $("#mr-list").innerHTML = rows(); bind(); });
    $("#mr-new").addEventListener("click", () => showEdit({ standalone: { recipe: null, onSaved: () => showMyRecipes({}), onBack: () => showMyRecipes({ q }) } }));
    bind();
  }

  // AÑADIR PLATO (hueco o plato extra): lista completa.
  function showSwap(t, slot, idx, state = {}, ret) {
    if (idx != null) return showAlts(t, slot, idx, state, ret);
    let q = state.q || "";
    const slotLabel = PLAN_SLOTS.find(s => s.id === slot).label;
    const cur = idx != null ? idsOf(t, slot)[idx] : null;
    const curR = cur ? recipeById(cur) : null;
    const base = baseOf(curR);
    const altIds = base ? [base.id, ...(base.alternatives || []).filter(x => x !== base.id)] : [];
    const hasAlts = altIds.length > 1;
    const byName = (a, b) => a.name.localeCompare(b.name, "es");
    const sectionsFor = () => {
      const all = ctx.getRecipes();
      const match = r => norm(r.name).includes(norm(q));
      let sections;
      if (q) sections = [{ h: "", list: all.filter(match).sort(byName) }];
      else if (hasAlts) sections = [{ h: "", list: altIds.map(recipeById).filter(Boolean) }];
      else {
        const mine = all.filter(r => r.source !== "dieta").sort(byName);
        const same = all.filter(r => r.source === "dieta" && (r.slots || []).includes(slot) && !r.altFor).sort(byName);
        sections = [{ h: "Mis recetas", list: mine }, { h: `Platos del plan · ${slotLabel.toLowerCase()}`, list: same.length ? same : all.filter(r => r.source === "dieta" && !r.altFor).sort(byName) }];
      }
      return sections.map(x => ({ ...x, list: x.list.filter(r => r.id !== cur) })).filter(x => x.list.length);
    };
    const rows = () => {
      const html = sectionsFor().map(sec => (sec.h ? `<div class="plan-sec-h">${escapeHtml(sec.h)}</div>` : "") + sec.list.map(r => `
        <button class="plan-opt" data-id="${r.id}">
          ${thumbHtml(r)}
          <span class="plan-dish-name">${escapeHtml(r.name)}<small>${[r.minutes ? r.minutes + " min" : "", ((r.ingredients || []).length || (r.pending || []).length) ? "" : "sin receta cargada"].filter(Boolean).join(" · ")}</small></span>
          <span class="plan-chev">›</span>
        </button>`).join("")).join("");
      return html || `<div class="plan-none">Sin coincidencias.</div>`;
    };
    const note = hasAlts && !q
      ? `Alternativas que propone tu nutricionista para este plato (${altIds.length - 1}). El resto de platos los encuentras con el buscador.`
      : q ? "Resultados de la búsqueda en todos tus platos." : `Platos de ${slotLabel.toLowerCase()}. Usa el buscador para encontrar otros.`;
    openScreen({
      title: idx != null ? "Cambiar plato" : "Añadir plato",
      body: `
        <h3 class="plan-h2">${idx != null ? "Selecciona el nuevo plato" : "Elige un plato"}</h3>
        <input type="text" id="sw-q" class="plan-search" placeholder="Buscar platos" value="${escapeHtml(q)}" autocomplete="off">
        ${t.dateStr && idx == null ? `<div class="plan-pills"><button class="plan-pill" data-more="new">✨ Receta nueva</button><button class="plan-pill" data-more="free">✏️ Apunte rápido</button></div>` : ""}
        <div class="plan-note" id="sw-note">${note}</div>
        <div class="plan-list" id="sw-list">${rows()}</div>`,
      onBack: idx != null ? () => showDish({ id: cur, slot, idx, mode: "plan", t, ret }) : (ret || closeSheet)
    });
    const bind = () => $$("#sw-list .plan-opt").forEach(b => b.addEventListener("click", () => {
      const scroll = $("#ps-scroll")?.scrollTop || 0;
      showDish({ id: b.dataset.id, slot, idx, mode: "preview", from: { q, scroll }, t, ret });
    }));
    $$("[data-more]").forEach(b => b.addEventListener("click", () => { closeSheet(); ctx.addFlow(b.dataset.more, t.dateStr, slot); }));
    $("#sw-q").addEventListener("input", e => {
      q = e.target.value;
      $("#sw-list").innerHTML = rows();
      $("#sw-note").textContent = q ? "Resultados de la búsqueda en todos tus platos." : note;
      bind();
    });
    bind();
    if (state.scroll) $("#ps-scroll").scrollTop = state.scroll;
  }

  // ---------- Aplicar el plan base a una semana del Menú ----------
  // dates: 7 fechas YYYY-MM-DD de lunes a domingo; weekLabel: "esta semana", "la próxima semana"…
  function openApply(dates, weekLabel) {
    if (!plan || !(plan.days || []).length) { openImportSheet(); return; }
    const NAMES = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
    const startDow = Number.isInteger(plan.startDow) ? plan.startDow : 0;
    $("#modalRoot").innerHTML = `
      <div class="overlay" id="ovAP"><div class="sheet plan-sheet">
        <h3 class="plan-title">Aplicar el plan a ${escapeHtml(weekLabel)}</h3>
        <div class="field"><label>El Día 1 del plan es el…</label>
          <select id="ap-dow">${NAMES.map((n, i) => `<option value="${i}" ${i === startDow ? "selected" : ""}>${n}</option>`).join("")}</select></div>
        <label class="plan-check"><input type="checkbox" id="ap-fill" checked> Solo rellenar huecos (no pisar lo que ya has cambiado)</label>
        <p class="plan-soft">Las comidas ya guardadas nunca se tocan.</p>
        <div class="sheet-actions"><button class="btn btn-secondary" id="ap-cancel">Cancelar</button><button class="btn btn-primary" id="ap-ok">Aplicar</button></div>
      </div></div>`;
    $("#ovAP").addEventListener("click", e => { if (e.target.id === "ovAP") closeSheet(); });
    $("#ap-cancel").addEventListener("click", closeSheet);
    $("#ap-ok").addEventListener("click", async e => {
      const btn = e.currentTarget; btn.disabled = true; btn.textContent = "Aplicando…";
      const dow = Number($("#ap-dow").value), fillOnly = $("#ap-fill").checked;
      const writes = [];
      if (dow !== startDow) writes.push(savePlan({ startDow: dow }));
      for (let i = 0; i < 7; i++) {
        const d = dayData(((i - dow + 7) % 7) + 1);
        if (!d) continue;
        for (const [slot, ids] of Object.entries(d.slots || {})) {
          if (!ids.length || ctx.getSlotData(dates[i], slot).cooked || ctx.getSlotData(dates[i], slot).skipped) continue;
          if (fillOnly && ctx.getDishes(dates[i], slot).length) continue;
          writes.push(ctx.saveDishes(dates[i], slot, ids.map(id => ({ recipeId: id, recipeName: recipeById(id)?.name || "" }))));
        }
      }
      await Promise.all(writes);
      closeSheet();
    });
  }

  // ---------- Cargar imágenes en bloque (por nombre de fichero) ----------
  function openImageBulk() {
    const rs = ctx.getRecipes();
    const keyOf = x => norm(x).replace(/[^a-z0-9]+/g, " ").trim();
    const find = base => {
      const k = keyOf(base.replace(/\.[a-zA-Z0-9]+$/, "").replace(/\s*\(\d+\)$/, ""));
      const exact = rs.filter(r => keyOf(r.name) === k || keyOf(r.id) === k);
      if (exact.length === 1) return exact[0];
      if (exact.length > 1) return null;
      if (k.length >= 10) {
        const part = rs.filter(r => { const n = keyOf(r.name); return n.startsWith(k) || k.startsWith(n); });
        if (part.length === 1) return part[0];
      }
      return null;
    };
    let pairs = [];
    $("#modalRoot").innerHTML = `
      <div class="overlay" id="ovIB"><div class="sheet plan-sheet">
        <h3 class="plan-title">Cargar imágenes de platos</h3>
        <p class="plan-soft">Elige varias imágenes a la vez. Cada una se asigna al plato cuyo nombre coincide con el del fichero (p. ej. «Bacalao con arroz basmati y setas.png»). Si el plato ya tenía imagen, se reemplaza.</p>
        <input type="file" id="ib-files" accept="image/*" multiple>
        <div id="ib-res"></div>
        <div class="sheet-actions"><button class="btn btn-secondary" id="ib-cancel">Cancelar</button><button class="btn btn-primary" id="ib-go" disabled>Subir</button></div>
      </div></div>`;
    $("#ovIB").addEventListener("click", e => { if (e.target.id === "ovIB") closeSheet(); });
    $("#ib-cancel").addEventListener("click", closeSheet);
    $("#ib-files").addEventListener("change", e => {
      const seen = new Set(), unmatched = [], dups = [];
      pairs = [];
      [...e.target.files].forEach(f => {
        const r = find(f.name);
        if (!r) unmatched.push(f.name);
        else if (seen.has(r.id)) dups.push(f.name);
        else { seen.add(r.id); pairs.push({ file: f, r }); }
      });
      $("#ib-res").innerHTML = `
        <div class="plan-note"><b>${pairs.length}</b> imagen(es) con su plato.</div>
        ${unmatched.length ? `<div class="plan-note" style="background:#FFF4E5;color:#8A5A00;"><b>${unmatched.length} sin plato con ese nombre</b> (se ignoran): ${unmatched.slice(0, 12).map(escapeHtml).join(" · ")}${unmatched.length > 12 ? " …" : ""}</div>` : ""}
        ${dups.length ? `<div class="plan-note" style="background:#FFF4E5;color:#8A5A00;">${dups.length} repetida(s) para el mismo plato (se usa la primera).</div>` : ""}`;
      const go = $("#ib-go"); go.disabled = !pairs.length; go.textContent = pairs.length ? `Subir ${pairs.length}` : "Subir";
    });
    $("#ib-go").addEventListener("click", async e => {
      const go = e.currentTarget; go.disabled = true; $("#ib-files").disabled = true;
      let done = 0; const errs = []; const queue = pairs.slice();
      const worker = async () => {
        while (queue.length) {
          const { file, r } = queue.shift();
          try { await saveImage(r.id, file); } catch (err) { errs.push(`${r.name}: ${err.message}`); }
          done++; go.textContent = `Subiendo ${done}/${pairs.length}…`;
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      ctx.openConfirm("Imágenes cargadas", `${pairs.length - errs.length} subida(s).${errs.length ? " Con error: " + errs.slice(0, 5).join(" · ") : ""}`, "Entendido", closeSheet);
    });
  }

  // ---------- Compra del plan ----------
  async function openShopSheet(onlyIds, title = "Compra del plan") {
    let days = new Set((plan?.days || []).map(d => d.day)); // sin plan cargado (solo recetas propias) no debe fallar
    let sel = null;
    await materialize(onlyIds || (plan?.days || []).flatMap(d => Object.values(d.slots || {}).flat()));
    const idsFor = () => onlyIds || [...days].flatMap(n => Object.values(dayData(n)?.slots || {}).flat());
    const draw = () => {
      const { need, loose } = needsFor(idsFor(), pTotal());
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
          <h3 class="plan-title">${escapeHtml(title)}</h3>
          ${onlyIds ? "" : `<div class="plan-chips small">${(plan?.days || []).map(d => `<button class="plan-chip ${days.has(d.day) ? "active" : ""}" data-d="${d.day}">Día ${d.day}</button>`).join("")}</div>`}
          <p class="plan-soft" style="margin:4px 0 10px;">Cantidades para Tomás (×${fmtNum(portions.tomas)}) y Bea (×${fmtNum(portions.bea)}). <a href="#" id="sh-port">Cambiar raciones</a></p>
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
      $("#sh-port").addEventListener("click", e => { e.preventDefault(); showPortions(() => { sel = null; draw(); }); });
      $$("#ovSH .plan-chips.small .plan-chip").forEach(b => b.addEventListener("click", () => { const n = Number(b.dataset.d); days.has(n) ? days.delete(n) : days.add(n); sel = null; draw(); }));
      $$("#ovSH .plan-shop-row input").forEach(c => c.addEventListener("change", () => { c.checked ? sel.add(c.dataset.pid) : sel.delete(c.dataset.pid); }));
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
          const gone = new Set(removedIds); // alternativas que eliminaste: no se vuelven a crear
          parsed.dishes = parsed.dishes.filter(d => !gone.has(d.id));
          parsed.dishes.forEach(d => { if (d.alternatives) d.alternatives = d.alternatives.filter(x => !gone.has(x)); });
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
        if (ex && (d.linkOnly || (!overwrite && !fill))) {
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
        writes.push(() => setDoc(doc(db, "recipes", d.id), { name: d.name, ingredients, extras, pending, notes: (d.steps || []).join("\n"), tip: d.tip || "", minutes: d.minutes ?? null, url: "", source: "dieta", slots: d.slots, alternatives: d.alternatives || (ex?.alternatives || []), altFor: d.altFor || null, rating: ex?.rating || 0, thumb: ex?.thumb || "", hasImage: !!ex?.hasImage, fav: !!ex?.fav, hidden: !!ex?.hidden }));
      }
      await runAll(writes, "Guardando recetas");
      if (overwrite || !plan) await setDoc(planRef, { version: data.version || 1, source: data.source || "", times: data.times || {}, days: data.days });
      const nDays = (data.days || []).length;
      closeSheet();
      setTimeout(() => openConfirm("Plan cargado", `Listo: ${data.dishes.length} platos y ${nDays} días. Para verlos en el Menú: ⋯ → «Aplicar plan a esta semana».${unconverted ? ` Además, ${unconverted} ingredientes están en un producto medido en unidades sin equivalencia en gramos: quedan como "no medido".` : ""}`, "Entendido", closeSheet), 200);
    };
    draw();
  }

  return {
    openBase, openApply, openImageBulk, openImport: openImportSheet, openShop: openShopSheet, materialize,
    openDish: (dateStr, slot, idx, locked) => showDish({ id: ctx.getDishes(dateStr, slot)[idx]?.recipeId, slot, idx, mode: "plan", t: { dateStr }, locked }),
    openAdd: (dateStr, slot) => showSwap({ dateStr }, slot, null, {}),
    openRecipeForm: (recipe, onSaved) => showEdit({ standalone: { recipe, onSaved } }),
    openMyRecipes: () => showMyRecipes(),
    openPortions: () => showPortions(),
    getPortions: () => ({ ...portions, total: pTotal() }),
    timeOf: slot => plan?.times?.[slot] || "",
    hasPlan: () => !!(plan && (plan.days || []).length)
  };
}
