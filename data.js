import {
  db, collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, addDoc,
  query, orderBy, serverTimestamp
} from "./firebase-config.js";

// Orden real del recorrido en Mercadona Las Tablas
export const ZONES = [
  "Platos preparados",
  "Bebidas",
  "Frutas y verduras",
  "Patatas fritas y verdura congelada",
  "Chocolate, helados y congelados",
  "Pescadería",
  "Huevos, arroz y pasta",
  "Carnes",
  "Embutidos y quesos",
  "Baño",
  "Leche y yogures",
  "Pan y desayuno",
  "Café y zumos",
  "Limpieza",
  "Otros"
];

export const LOCATIONS = ["Nevera", "Despensa", "Congelador", "Lavadero", "Baño 1", "Baño 2", "Otros"];

// Unidad de medida por producto, con el incremento (+/-) que tiene sentido para cada una
export const UNITS = [
  { id: "ud",      label: "unidades",     short: "uds",    step: 0.5 },
  { id: "bolsa",   label: "bolsas",       short: "bolsas", step: 0.5 },
  { id: "bote",    label: "botes/tarros", short: "botes",  step: 0.5 },
  { id: "paquete", label: "paquetes",     short: "paq.",   step: 0.5 },
  { id: "g",       label: "gramos (g)",   short: "g",      step: 100 },
  { id: "kg",      label: "kilos (kg)",   short: "kg",     step: 0.5 },
  { id: "ml",      label: "mililitros (ml)", short: "ml",  step: 100 },
  { id: "l",       label: "litros (l)",   short: "l",      step: 0.5 }
];
export const UNIT_MAP = Object.fromEntries(UNITS.map(u => [u.id, u]));

export const MEAL_SLOTS = [
  { id: "desayuno", label: "Desayuno", color: "#E8A33D" },
  { id: "media", label: "Media mañana", color: "#C9A227", optional: true },
  { id: "comida", label: "Comida", color: "#2F5233" },
  { id: "merienda", label: "Merienda", color: "#B5651D", optional: true },
  { id: "cena", label: "Cena", color: "#4A5C8A" }
];

const productsCol = collection(db, "products");
const recipesCol = collection(db, "recipes");
const menuCol = collection(db, "menu");
const historyCol = collection(db, "history");
const inspirationsCol = collection(db, "inspirations");

// --- Productos ---
export function listenProducts(cb) {
  return onSnapshot(productsCol, snap => {
    const items = [];
    snap.forEach(d => items.push({ id: d.id, ...d.data() }));
    items.sort((a, b) => ZONES.indexOf(a.zone) - ZONES.indexOf(b.zone) || a.name.localeCompare(b.name, "es"));
    cb(items);
  });
}

export async function addProduct(p) {
  return addDoc(productsCol, {
    name: p.name,
    zone: p.zone || "Otros",
    location: p.location || "Despensa",
    stock: Number(p.stock) || 0,
    needsBuy: !!p.needsBuy,
    unit: p.unit || "ud",
    note: p.note || "",
    customStep: p.customStep != null ? Number(p.customStep) : null,
    updatedAt: serverTimestamp()
  });
}

export async function updateProduct(id, patch) {
  return updateDoc(doc(db, "products", id), { ...patch, updatedAt: serverTimestamp() });
}

export async function deleteProduct(id) {
  return deleteDoc(doc(db, "products", id));
}

export async function adjustStock(id, delta) {
  // Lectura optimista: el llamador pasa el valor ya calculado
  return updateDoc(doc(db, "products", id), { stock: delta, updatedAt: serverTimestamp() });
}

// --- Recetas ---
export function listenRecipes(cb) {
  return onSnapshot(recipesCol, snap => {
    const items = [];
    snap.forEach(d => items.push({ id: d.id, ...d.data() }));
    items.sort((a, b) => a.name.localeCompare(b.name, "es"));
    cb(items);
  });
}

export async function addRecipe(r) {
  return addDoc(recipesCol, {
    name: r.name,
    ingredients: r.ingredients || [], // [{productId, name, qty}]
    notes: r.notes || "",
    url: r.url || "",
    minutes: r.minutes ?? null,
    updatedAt: serverTimestamp()
  });
}

export async function updateRecipe(id, patch) {
  return updateDoc(doc(db, "recipes", id), { ...patch, updatedAt: serverTimestamp() });
}

export async function deleteRecipe(id) {
  return deleteDoc(doc(db, "recipes", id));
}

// --- Menú semanal (doc id = YYYY-MM-DD) ---
export function listenMenu(cb) {
  return onSnapshot(menuCol, snap => {
    const byDate = {};
    snap.forEach(d => { byDate[d.id] = d.data(); });
    cb(byDate);
  });
}

export async function setMealSlot(dateStr, slot, value) {
  // value: { recipeId, recipeName, freeText }
  return setDoc(doc(db, "menu", dateStr), { [slot]: value }, { merge: true });
}

export async function clearMealSlot(dateStr, slot) {
  return setDoc(doc(db, "menu", dateStr), { [slot]: null }, { merge: true });
}

// --- Histórico de compras ---
export function listenHistory(cb) {
  const q = query(historyCol, orderBy("createdAt", "desc"));
  return onSnapshot(q, snap => {
    const items = [];
    snap.forEach(d => items.push({ id: d.id, ...d.data() }));
    cb(items);
  });
}

export async function addHistoryEntry(entry) {
  // entry: { items: [...], type: 'purchase' | 'ticket' | 'cooked', photo?: base64 string }
  return addDoc(historyCol, { ...entry, createdAt: serverTimestamp() });
}

export async function deleteHistoryEntry(id) {
  return deleteDoc(doc(db, "history", id));
}

export async function updateHistoryEntry(id, patch) {
  return updateDoc(doc(db, "history", id), patch);
}

// --- Ideas de inspiración (enlaces externos: web, Instagram, TikTok, YouTube...) ---
export function listenInspirations(cb) {
  const q = query(inspirationsCol, orderBy("createdAt", "desc"));
  return onSnapshot(q, snap => {
    const items = [];
    snap.forEach(d => items.push({ id: d.id, ...d.data() }));
    cb(items);
  });
}

export async function addInspiration(insp) {
  return addDoc(inspirationsCol, {
    title: insp.title || "",
    url: insp.url,
    tags: insp.tags || [],
    source: insp.source || "web",
    extractedIngredients: insp.extractedIngredients || [],
    createdAt: serverTimestamp()
  });
}

export async function deleteInspiration(id) {
  return deleteDoc(doc(db, "inspirations", id));
}
