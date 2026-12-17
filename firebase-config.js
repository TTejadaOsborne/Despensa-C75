// Configuración de Firebase — proyecto "despensa-c75"
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore,
  collection,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  query,
  orderBy,
  serverTimestamp,
  enableIndexedDbPersistence
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyDMaPb5_WOodXkFc8912xWv3R74Fb_OKB4",
  authDomain: "despensa-c75.firebaseapp.com",
  projectId: "despensa-c75",
  storageBucket: "despensa-c75.firebasestorage.app",
  messagingSenderId: "360091946716",
  appId: "1:360091946716:web:b703a73a4920031e836e19"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);

// --- Acceso con correo y contraseña ---
// Solo inicio de sesión (sin registro desde la app). Las cuentas se crean a mano en la consola de Firebase
// y las reglas de Firestore solo dejan pasar a esos usuarios.
function showLogin(errorMsg) {
  let ov = document.getElementById("loginOverlay");
  if (!ov) {
    ov = document.createElement("div");
    ov.id = "loginOverlay";
    ov.style.cssText = "position:fixed;inset:0;z-index:9999;background:#FBFAF6;display:flex;align-items:center;justify-content:center;padding:24px;font-family:-apple-system,system-ui,sans-serif;";
    ov.innerHTML = `
      <form id="loginForm" style="width:100%;max-width:340px;display:flex;flex-direction:column;gap:12px;">
        <h1 style="margin:0 0 4px;color:#2F5233;font-size:28px;">Despensa</h1>
        <input id="loginEmail" type="email" autocomplete="username" placeholder="Correo" required
          style="font-size:16px;padding:12px;border:1px solid #ccc;border-radius:10px;">
        <input id="loginPass" type="password" autocomplete="current-password" placeholder="Contraseña" required
          style="font-size:16px;padding:12px;border:1px solid #ccc;border-radius:10px;">
        <div id="loginError" style="color:#b3261e;font-size:14px;min-height:18px;"></div>
        <button type="submit" style="font-size:16px;padding:12px;border:0;border-radius:10px;background:#2F5233;color:#fff;">Entrar</button>
      </form>`;
    document.body.appendChild(ov);
    ov.querySelector("#loginForm").addEventListener("submit", async e => {
      e.preventDefault();
      const err = ov.querySelector("#loginError");
      err.textContent = "";
      try {
        await signInWithEmailAndPassword(auth, ov.querySelector("#loginEmail").value.trim(), ov.querySelector("#loginPass").value);
      } catch (ex) {
        err.textContent = "Correo o contraseña incorrectos.";
      }
    });
  }
  if (errorMsg) ov.querySelector("#loginError").textContent = errorMsg;
}

// Login solo bajo demanda: la despensa funciona sin sesión; las secciones con datos sensibles
// (plan de dieta) llaman a ensureLogin() y solo entonces se pide correo y contraseña.
export function ensureLogin() {
  return new Promise(resolve => {
    const off = onAuthStateChanged(auth, user => {
      const ov = document.getElementById("loginOverlay");
      if (user) { if (ov) ov.remove(); off(); resolve(user); }
      else showLogin();
    });
  });
}

export function logout() { return signOut(auth).then(() => location.reload()); }

// Cache local para que la app funcione offline y sincronice al recuperar conexión
try {
  enableIndexedDbPersistence(db).catch(() => {
    // Falla si hay varias pestañas abiertas a la vez; no es crítico, seguimos sin persistencia offline
  });
} catch (e) {}

export {
  collection,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  query,
  orderBy,
  serverTimestamp
};
