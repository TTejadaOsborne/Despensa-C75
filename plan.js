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
    const g = Number(ing.grams);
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
    $$(".plan-add").forEach(b => b.addEventListener("click", () => openSwapSheet(b.dataset.slot, null)));
    $("#plan-apply").addEventListener("click", () => openApplySheet());
    $("#plan-shop").addEventListener("click", () => openShopSheet());
    $("#plan-reimport").addEventListener("click", () => openImportSheet());
  }

  // ---------- Ficha de plato ----------
  function openDishSheet(slot, idx) {
    const id = dayData(planDay)?.slots?.[slot]?.[idx];
    const r = recipeById(id);
    if (!r) return;
    const products = ctx.getProducts();
    const ingRows = (r.ingredients || []).map(i => {
      const p = i.productId ? products.find(x => x.id === i.productId) : null;
      let stock = "";
      if (p && i.amount != null && !i.unmeasured) {
        const have = Number(p.stock) || 0;
        stock = have >= i.amount ? `<span class="plan-ok">✓ tienes ${fmtNum(have)} ${unitOf(p).short}</span>` : `<span class="plan-low">te faltan ${fmtNum(Math.round((i.amount - have) * 100) / 100)} ${unitOf(p).short}</span>`;
      } else if (i.unmeasured) stock = `<span class="plan-soft">no se mide</span>`;
      return `<div class="plan-ing"><div><b>${escapeHtml(i.name)}</b> <span class="plan-soft">${fmtNum(i.grams)} g${i.measure ? " · " + escapeHtml(i.measure) : ""}</span></div><div>${stock}</div></div>`;
    }).join("") + (r.extras || []).map(i => `<div class="plan-ing"><div><b>${escapeHtml(i.name)}</b> <span class="plan-soft">${fmtNum(i.grams)} g${i.measure ? " · " + escapeHtml(i.measure) : ""}</span></div><div><span class="plan-soft">no se mide</span></div></div>`).join("");
    const steps = (r.notes || "").split("\n").filter(Boolean).map(s => `<p>${escapeHtml(s)}</p>`).join("");
    $("#modalRoot").innerHTML = `
      <div class="overlay" id="ovPD"><div class="sheet plan-sheet">
        <h3 class="plan-title">${escapeHtml(r.name)}</h3>
        <div class="plan-sec">Ingredientes (1 persona)</div>${ingRows}
        ${steps ? `<div class="plan-sec">Receta</div><div class="plan-steps">${steps}</div>` : ""}
        <div class="sheet-actions" style="margin-top:16px;flex-wrap:wrap;">
          <button class="btn btn-secondary" id="pd-swap">Cambiar plato</button>
          <button class="btn btn-secondary" id="pd-edit">Editar receta</button>
        </div>
        <div class="sheet-actions">
          <button class="btn btn-secondary" id="pd-del" style="color:var(--danger);">Quitar</button>
          <button class="btn btn-primary" id="pd-shop">Añadir a la compra</button>
        </div>
      </div></div>`;
    $("#ovPD").addEventListener("click", e => { if (e.target.id === "ovPD") closeSheet(); });
    $("#pd-swap").addEventListener("click", () => openSwapSheet(slot, idx));
    $("#pd-edit").addEventListener("click", () => { closeSheet(); ctx.openRecipeEditor(r); });
    $("#pd-del").addEventListener("click", () => { removeFromPlan(slot, idx); closeSheet(); });
    $("#pd-shop").addEventListener("click", () => openShopSheet([id]));
  }

  function setSlot(slot, mutate) {
    const days = JSON.parse(JSON.stringify(plan.days));
    const d = days.find(x => x.day === planDay);
    d.slots[slot] = d.slots[slot] || [];
    mutate(d.slots[slot]);
    return savePlan({ days });
  }
  const removeFromPlan = (slot, idx) => setSlot(slot, arr => arr.splice(idx, 1));

  // ---------- Cambiar / añadir plato ----------
  function openSwapSheet(slot, idx) {
    let q = "";
    const slotLabel = PLAN_SLOTS.find(s => s.id === slot).label;
    const draw = () => {
      const all = ctx.getRecipes();
      const cur = idx != null ? dayData(planDay)?.slots?.[slot]?.[idx] : null;
      const curAlt = cur ? recipeById(cur)?.altGroup : null;
      const match = r => norm(r.name).includes(norm(q));
      let list;
      if (q) list = all.filter(match);
      else {
        const same = all.filter(r => (curAlt ? r.altGroup === curAlt : (r.slots || []).includes(slot)));
        list = same.length ? same : all;
      }
      list = list.filter(r => r.id !== cur).sort((a, b) => a.name.localeCompare(b.name, "es"));
      $("#modalRoot").innerHTML = `
        <div class="overlay" id="ovSW"><div class="sheet plan-sheet">
          <h3 class="plan-title">${idx != null ? "Cambiar plato" : "Añadir plato"} · ${slotLabel}</h3>
          <input type="text" id="sw-q" class="plan-search" placeholder="Buscar platos" value="${escapeHtml(q)}">
          <div class="plan-sec">${q ? "Resultados" : (curAlt ? "Alternativas" : "Platos de " + slotLabel.toLowerCase())}</div>
          ${list.map(r => `<button class="plan-opt" data-id="${r.id}">${escapeHtml(r.name)}</button>`).join("") || `<div class="plan-none">Sin coincidencias.</div>`}
          <div class="sheet-actions" style="margin-top:12px;"><button class="btn btn-secondary btn-block" id="sw-cancel">Cancelar</button></div>
        </div></div>`;
      $("#ovSW").addEventListener("click", e => { if (e.target.id === "ovSW") closeSheet(); });
      $("#sw-cancel").addEventListener("click", closeSheet);
      const inp = $("#sw-q");
      inp.addEventListener("input", e => { q = e.target.value; draw(); const n = $("#sw-q"); n.focus(); n.selectionStart = n.selectionEnd = n.value.length; });
      $$(".plan-opt").forEach(b => b.addEventListener("click", () => {
        setSlot(slot, arr => { if (idx != null) arr[idx] = b.dataset.id; else arr.push(b.dataset.id); });
        closeSheet();
      }));
    };
    draw();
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
  function openShopSheet(onlyIds) {
    let persons = 1;
    let days = new Set(plan.days.map(d => d.day));
    let sel = null;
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
    if (has("bacalao", "merluza", "dorada", "salmon", "gamba", "lubina")) return "Pescadería";
    if (has("jamon", "queso", "chorizo")) return "Embutidos y quesos";
    if (has("leche", "yogur", "kefir", "bebida de")) return "Leche y yogures";
    if (has("huevo", "arroz", "macarron", "espagueti", "fideo", "lenteja", "garbanzo", "pasta")) return "Huevos, arroz y pasta";
    if (has("pan ", "pan integral", "avena", "fajita", "tortita")) return "Pan y desayuno";
    if (has("cafe")) return "Café y zumos";
    if (has("pera", "platano", "kiwi", "arandano", "aguacate", "tomate", "zanahoria", "cebolla", "lechuga", "calabac", "calabaza", "puerro", "pimiento", "judia", "espinaca", "champi", "seta", "perejil", "ajo", "patata", "cilantro", "cebolleta")) return "Frutas y verduras";
    return "Otros";
  }
  const guessUnit = name => (/^(leche|bebida|caldo|cafe|salsa|zumo|kefir)/.test(norm(name)) ? "ml" : "g");
  const guessLocation = zone => (["Carnes", "Pescadería", "Embutidos y quesos", "Leche y yogures"].includes(zone) ? "Nevera" : "Despensa");

  function openImportSheet() {
    let data = null, status = "", choice = {};
    const draw = () => {
      const products = ctx.getProducts();
      let body;
      if (!data) {
        body = `<div class="field"><label>Fichero del plan (.json)</label><input type="file" id="im-file" accept="application/json,.json"></div>
                ${status ? `<div class="tip">${escapeHtml(status)}</div>` : ""}`;
      } else {
        const names = [...new Set(data.dishes.flatMap(d => d.ingredients.map(i => i.name)))].sort((a, b) => a.localeCompare(b, "es"));
        const count = v => names.filter(n => choice[n] === v).length;
        const opts = products.slice().sort((a, b) => a.name.localeCompare(b.name, "es"));
        body = `
          <p class="plan-soft">${data.dishes.length} platos · ${names.length} ingredientes. Revisa con qué producto de tu inventario se enlaza cada uno. Si hay "Crear", se añadirán a Inventario con stock 0.</p>
          <p class="plan-soft"><b>${names.filter(n => products.some(p => p.id === choice[n])).length}</b> enlazados · <b>${count("__new")}</b> nuevos · <b>${count("__ignore")}</b> sin medir</p>
          <div class="plan-map">${names.map(n => `
            <div class="plan-map-row"><span>${escapeHtml(n)}</span>
              <select data-n="${escapeHtml(n)}">
                <option value="__new" ${choice[n] === "__new" ? "selected" : ""}>➕ Crear producto</option>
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
            else choice[i.name] = matchIngredientToProduct(i.name, prods)?.id || "__new";
          }));
        } catch (err) { status = "No he podido leer el fichero: " + err.message; }
        draw();
      });
      $$(".plan-map select").forEach(s => s.addEventListener("change", () => { choice[s.dataset.n] = s.value; draw2(); }));
      $("#im-ok")?.addEventListener("click", () => openConfirm(
        "Cargar plan",
        "Se crearán los productos nuevos y se guardarán los platos como recetas. Si ya cargaste este plan antes, se sobrescriben esas recetas (tus cambios en ellas se pierden).",
        "Cargar", doImport));
    };
    // actualizar solo los contadores sin perder el scroll del listado
    const draw2 = () => {
      const sc = $(".plan-sheet")?.scrollTop || 0;
      draw();
      const sh = $(".plan-sheet"); if (sh) sh.scrollTop = sc;
    };
    const doImport = async () => {
      const created = {};
      for (const [name, v] of Object.entries(choice)) {
        if (v !== "__new") continue;
        const zone = guessZone(name);
        const clean = name.split("/")[0].trim();
        const ref = await ctx.addProduct({ name: clean.charAt(0).toUpperCase() + clean.slice(1), zone, location: guessLocation(zone), stock: 0, unit: guessUnit(name), needsBuy: false });
        created[name] = ref.id;
      }
      const products = ctx.getProducts();
      const unitOfNew = name => guessUnit(name);
      let unconverted = 0;
      for (const d of data.dishes) {
        const byProduct = {};
        const ingredients = [];
        const extras = [];
        d.ingredients.forEach(i => {
          const v = choice[i.name];
          if (v === "__ignore") { extras.push({ name: i.name, grams: i.grams, measure: i.measure }); return; }
          const pid = v === "__new" ? created[i.name] : v;
          const prod = v === "__new" ? { unit: unitOfNew(i.name) } : products.find(p => p.id === pid);
          const amount = prod ? convert(i, prod) : null;
          if (amount == null) { unconverted++; ingredients.push({ productId: pid, name: i.name, amount: null, unmeasured: true, grams: i.grams, measure: i.measure }); return; }
          if (byProduct[pid]) { byProduct[pid].amount = Math.round((byProduct[pid].amount + amount) * 1000) / 1000; byProduct[pid].grams += i.grams; return; }
          byProduct[pid] = { productId: pid, name: i.name, amount: Math.round(amount * 1000) / 1000, unit: prod.unit, grams: i.grams, measure: i.measure };
          ingredients.push(byProduct[pid]);
        });
        await setDoc(doc(db, "recipes", d.id), { name: d.name, ingredients, extras, notes: (d.steps || []).join("\n"), url: "", source: "dieta", slots: d.slots, altGroup: d.altGroup || null });
      }
      await setDoc(planRef, { version: data.version || 1, source: data.source || "", times: data.times || {}, days: data.days });
      closeSheet();
      if (unconverted) setTimeout(() => openConfirm("Plan cargado", `${unconverted} ingredientes están en un producto medido en unidades y el plan no da su equivalencia. Quedan como "no medido"; cambia la unidad del producto a gramos si quieres que cuenten.`, "Entendido", () => {}), 200);
    };
    draw();
  }

  return { render };
}
