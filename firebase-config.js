// ============================================================
//  FIREBASE CONFIGURATION
//  Sustituye los valores de firebaseConfig con los de tu
//  proyecto en https://console.firebase.google.com
// ============================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyABjugRKW_UB20oxNKkaomkZqae6vmXsYs",
  authDomain: "darkequip-941ec.firebaseapp.com",
  projectId: "darkequip-941ec",
  storageBucket: "darkequip-941ec.firebasestorage.app",
  messagingSenderId: "89661042316",
  appId: "1:89661042316:web:93ad7e5c6a16a66c5bd5a9"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
