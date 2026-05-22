// ============================================================
//  app.js — [ORO] Cazadores De Oro — DarkOrbit Classic 2008
// ============================================================
import { db } from "./firebase-config.js";
import {
  doc, getDoc, setDoc, getDocs, deleteDoc, collection,
  query, orderBy, onSnapshot, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// ── Scoring ───────────────────────────────────────────────
// Full build: Goliath(5) + 8 Iris(16) + 31 LF-3(31) + 16 SG3N-B02(16) = 68 pts
const SHIP_POINTS = { Goliath: 5, Vengeance: 3, Leonov: 2, BigBoy: 1 };
const SHIP_IMGS   = { Goliath: 'goliath.png', Vengeance: 'vengance.png', Leonov: 'leonov.png', BigBoy: 'bigboy.png' };

function setShipPreview(ship) {
  const preview = document.getElementById('ship-preview');
  const img = document.getElementById('ship-preview-img');
  if (!preview || !img) return;
  const src = SHIP_IMGS[ship];
  if (src) { img.src = src; img.alt = ship; preview.classList.remove('hidden'); }
  else { preview.classList.add('hidden'); }
}
const MAX_FULL = 68;

function calcScore(d) {
  const ship = SHIP_POINTS[d.ship] || 0;
  const mp1  = Math.max(0, d.lasers?.mp1  || 0);  // 0.3 pts each
  const lf2  = Math.max(0, d.lasers?.lf2  || 0);  // 0.5 pts each
  const lf3  = Math.max(0, d.lasers?.lf3  || 0);  // 1.0 pts each
  const b01  = Math.max(0, d.shields?.b01 || 0);  // 0.5 pts each
  const b02  = Math.max(0, d.shields?.b02 || 0);  // 1.0 pts each
  const flax = Math.max(0, d.drones?.flax || 0);  // 1.0 pts each
  const iris = Math.max(0, d.drones?.iris || 0);  // 2.0 pts each
  return ship + (mp1 * 0.3) + (lf2 * 0.5) + (lf3 * 1) + (b01 * 0.5) + (b02 * 1) + (flax * 1) + (iris * 2);
}

function fullPct(d) {
  return Math.min(100, +(calcScore(d) / MAX_FULL * 100).toFixed(1));
}

// ── Rank PNG map (1 = lowest, 20 = General) ───────────────
const RANK_MAP = {
  "Basic Space Pilot": 1,  "Space Pilot": 2,       "Chief Space Pilot": 3,
  "Basic Sergeant": 4,     "Sergeant": 5,          "Chief Sergeant": 6,
  "Basic Lieutenant": 7,   "Lieutenant": 8,        "Chief Lieutenant": 9,
  "Basic Captain": 10,     "Captain": 11,          "Chief Captain": 12,
  "Basic Major": 13,       "Major": 14,            "Chief Major": 15,
  "Basic Colonel": 16,     "Colonel": 17,          "Chief Colonel": 18,
  "Basic General": 19,     "General": 20,
};

function rankImg(rank, size) {
  const n = RANK_MAP[rank];
  if (!n) return `<span style="display:inline-block;width:${size}px;height:${size}px;border-radius:50%;background:rgba(56,189,248,.12);border:1px solid rgba(56,189,248,.2)"></span>`;
  return `<img src="${n}.png" alt="${rank}" width="${size}" height="${size}" style="image-rendering:pixelated;vertical-align:middle" />`;
}

// ── State ─────────────────────────────────────────────────
let currentNick = null;
let dashboardUnsubscribe = null;
let membersCache = {};

// ── DOM helpers ───────────────────────────────────────────
const $ = (id) => document.getElementById(id);
const show = (el) => el.classList.remove("hidden");
const hide = (el) => el.classList.add("hidden");

// ── Toast ─────────────────────────────────────────────────
let toastTimer = null;
function toast(message, isError = false) {
  const el = $("toast");
  el.textContent = message;
  el.style.color = isError ? "#f87171" : "#fbbf24";
  el.classList.remove("hidden");
  el.style.opacity = "1";
  el.style.transform = "translateY(0)";
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.add("hidden"); }, 3500);
}

// ── Tab navigation ────────────────────────────────────────
const tabBtns = document.querySelectorAll(".tab-btn");
const tabPanels = document.querySelectorAll(".tab-panel");

function switchTab(name) {
  tabBtns.forEach((btn) => {
    const active = btn.dataset.tab === name;
    btn.classList.toggle("active", active);
    btn.classList.toggle("text-slate-500", !active);
  });
  tabPanels.forEach((panel) => {
    panel.classList.toggle("hidden", panel.id !== `tab-${name}`);
  });
  if (name === "dashboard") loadDashboard();
  if (name === "admin") {
    const su = localStorage.getItem('do_admin_u');
    const sp = localStorage.getItem('do_admin_p');
    if (!adminAuthed && su && sp && _chkAdmin(su, sp)) {
      adminAuthed = true;
    }
    if (adminAuthed) { show($('admin-panel')); hide($('admin-login')); loadAdminPanel(); }
    else { if (su) $('admin-user').value = su; show($('admin-login')); hide($('admin-panel')); }
  }
}

tabBtns.forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));

// ── Sanitize ──────────────────────────────────────────────
function sanitizeNick(raw) {
  return raw.trim().replace(/[<>"'`\\]/g, "").slice(0, 40);
}

// ── AUTH ──────────────────────────────────────────────────
$("auth-btn").addEventListener("click", handleAuth);
$("nick-input").addEventListener("keydown", (e) => { if (e.key === "Enter") handleAuth(); });

async function handleAuth() {
  const nick = sanitizeNick($("nick-input").value);
  const errorEl = $("nick-error");
  hide(errorEl);
  if (!nick || nick.length < 2) {
    errorEl.textContent = "El Nick debe tener al menos 2 caracteres.";
    show(errorEl);
    return;
  }
  show($("auth-loading"));
  $("auth-btn").disabled = true;
  try {
    const docRef = doc(db, "members", nick);
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      await setDoc(docRef, {
        ship: "", level: null, rank: "",
        lasers: { mp1: 0, lf1: 0, lf2: 0, lf3: 0 },
        shields: { a01: 0, a02: 0, a03: 0, b01: 0, b02: 0 },
        drones: { flax: 0, iris: 0 },
        updatedAt: serverTimestamp(),
      });
      toast(`¡Bienvenido, ${nick}! Tu perfil ha sido creado.`);
    } else {
      toast(`¡Bienvenido de vuelta, ${nick}!`);
    }
    currentNick = nick;
    $('active-nick').textContent = nick;
    show($('user-status'));
    $('nick-input').value = '';
    localStorage.setItem('do_nick', nick);
    await loadProfile(nick);
    switchTab("profile");
  } catch (err) {
    console.error(err);
    toast("Error al conectar con la base de datos. Revisa tu configuración de Firebase.", true);
  } finally {
    hide($("auth-loading"));
    $("auth-btn").disabled = false;
  }
}

// ── LOGOUT ────────────────────────────────────────────────
$('logout-btn').addEventListener('click', () => {
  currentNick = null;
  localStorage.removeItem('do_nick');
  hide($('user-status'));
  if (dashboardUnsubscribe) dashboardUnsubscribe();
  switchTab('auth');
  toast('Sesión cerrada.');
});

// ── LOAD PROFILE ──────────────────────────────────────────
async function loadProfile(nick) {
  const snap = await getDoc(doc(db, "members", nick));
  if (!snap.exists()) return;
  const d = snap.data();
  setValue("ship", d.ship || "");
  setShipPreview(d.ship || "");
  setValue("level", d.level ?? "");
  setValue("rank", d.rank || "");
  setValue("laser-mp1", d.lasers?.mp1 ?? 0);
  setValue("laser-lf1", d.lasers?.lf1 ?? 0);
  setValue("laser-lf2", d.lasers?.lf2 ?? 0);
  setValue("laser-lf3", d.lasers?.lf3 ?? 0);
  setValue("shield-a01", d.shields?.a01 ?? 0);
  setValue("shield-a02", d.shields?.a02 ?? 0);
  setValue("shield-a03", d.shields?.a03 ?? 0);
  setValue("shield-b01", d.shields?.b01 ?? 0);
  setValue("shield-b02", d.shields?.b02 ?? 0);
  setValue("drone-flax", d.drones?.flax ?? 0);
  setValue("drone-iris", d.drones?.iris ?? 0);
  updateLaserCount();
  updateShieldCount();
  updateDroneCount();
  updateProfileScore();
  if (d.updatedAt) {
    const ts = d.updatedAt.toDate ? d.updatedAt.toDate() : new Date(d.updatedAt);
    $("last-updated-text").textContent = formatDate(ts);
    show($("last-updated-badge"));
  }
}

function setValue(id, val) {
  const el = $(id);
  if (el) el.value = val;
}

// ── LASER VALIDATION ──────────────────────────────────────
function updateLaserCount() {
  const mp1 = parseInt($("laser-mp1").value) || 0;
  const lf1 = parseInt($("laser-lf1").value) || 0;
  const lf2 = parseInt($("laser-lf2").value) || 0;
  const lf3 = parseInt($("laser-lf3").value) || 0;
  const total = mp1 + lf1 + lf2 + lf3;
  $("laser-count").textContent = `Total: ${total} / 31`;
  const errEl = $("laser-error");
  if (total > 31) {
    errEl.textContent = `La suma de lásers (${total}) supera el máximo de 31.`;
    show(errEl);
  } else {
    hide(errEl);
  }
  updateProfileScore();
}

["laser-mp1", "laser-lf1", "laser-lf2", "laser-lf3"].forEach((id) =>
  $(id).addEventListener("input", updateLaserCount)
);

$("ship").addEventListener("change", (e) => setShipPreview(e.target.value));

// ── SHIELD VALIDATION ─────────────────────────────────────
function updateShieldCount() {
  const a01 = parseInt($("shield-a01").value) || 0;
  const a02 = parseInt($("shield-a02").value) || 0;
  const a03 = parseInt($("shield-a03").value) || 0;
  const b01 = parseInt($("shield-b01").value) || 0;
  const b02 = parseInt($("shield-b02").value) || 0;
  const total = a01 + a02 + a03 + b01 + b02;
  $("shield-count").textContent = `Total: ${total} / 16`;
  const errEl = $("shield-error");
  if (total > 16) {
    errEl.textContent = `La suma de escudos (${total}) supera el máximo de 16.`;
    show(errEl);
  } else {
    hide(errEl);
  }
  updateProfileScore();
}

["shield-a01", "shield-a02", "shield-a03", "shield-b01", "shield-b02"].forEach((id) =>
  $(id).addEventListener("input", updateShieldCount)
);

// ── DRONE VALIDATION ──────────────────────────────────────
function updateDroneCount() {
  const flax = parseInt($("drone-flax").value) || 0;
  const iris  = parseInt($("drone-iris").value) || 0;
  const total = flax + iris;
  $("drone-count").textContent = `Total: ${total} / 8`;
  const errEl = $("drone-error");
  if (total > 8) {
    errEl.textContent = `La suma de Flax (${flax}) + Iris (${iris}) = ${total} supera el máximo de 8 drones.`;
    show(errEl);
  } else {
    hide(errEl);
  }
  updateProfileScore();
}

$("drone-flax").addEventListener("input", updateDroneCount);
$("drone-iris").addEventListener("input", updateDroneCount);
$("ship").addEventListener("change", updateProfileScore);

// ── PROFILE SCORE (live bar) ───────────────────────────────
function updateProfileScore() {
  const d = {
    ship: $("ship").value,
    lasers: {
      mp1: parseInt($("laser-mp1").value) || 0,
      lf1: parseInt($("laser-lf1").value) || 0,
      lf2: parseInt($("laser-lf2").value) || 0,
      lf3: parseInt($("laser-lf3").value) || 0,
    },
    shields: {
      a01: parseInt($("shield-a01").value) || 0,
      a02: parseInt($("shield-a02").value) || 0,
      a03: parseInt($("shield-a03").value) || 0,
      b01: parseInt($("shield-b01").value) || 0,
      b02: parseInt($("shield-b02").value) || 0,
    },
    drones: {
      flax: parseInt($("drone-flax").value) || 0,
      iris: parseInt($("drone-iris").value) || 0,
    },
  };
  const score = calcScore(d);
  const pct   = fullPct(d);
  const scoreEl = $("profile-score");
  const barEl   = $("profile-score-bar");
  const pctEl   = $("profile-score-pct");
  if (scoreEl) scoreEl.textContent = `${score.toFixed(1)} / ${MAX_FULL} pts`;
  if (pctEl)   pctEl.textContent   = `${pct}% Full`;
  if (barEl)   barEl.style.width   = pct + "%";
  if (pctEl) {
    pctEl.style.color = pct >= 80 ? "#fbbf24" : pct >= 50 ? "#f59e0b" : "#94a3b8";
  }
}

// ── SAVE PROFILE ──────────────────────────────────────────
$("profile-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentNick) return;

  const flax = Math.max(0, parseInt($("drone-flax").value) || 0);
  const iris  = Math.max(0, parseInt($("drone-iris").value) || 0);
  if (flax + iris > 8) { toast("La suma de drones no puede superar 8.", true); return; }

  const mp1 = Math.max(0, parseInt($("laser-mp1").value) || 0);
  const lf1 = Math.max(0, parseInt($("laser-lf1").value) || 0);
  const lf2 = Math.max(0, parseInt($("laser-lf2").value) || 0);
  const lf3 = Math.max(0, parseInt($("laser-lf3").value) || 0);
  if (mp1 + lf1 + lf2 + lf3 > 31) { toast("La suma de lásers no puede superar 31.", true); return; }

  const a01 = Math.max(0, parseInt($("shield-a01").value) || 0);
  const a02 = Math.max(0, parseInt($("shield-a02").value) || 0);
  const a03 = Math.max(0, parseInt($("shield-a03").value) || 0);
  const b01 = Math.max(0, parseInt($("shield-b01").value) || 0);
  const b02 = Math.max(0, parseInt($("shield-b02").value) || 0);
  if (a01 + a02 + a03 + b01 + b02 > 16) { toast("La suma de escudos no puede superar 16.", true); return; }

  const level = parseInt($("level").value);
  if ($("level").value !== "" && (isNaN(level) || level < 1 || level > 24)) {
    toast("El nivel debe ser un número entre 1 y 24.", true); return;
  }

  show($("save-loading"));
  $("save-btn").disabled = true;

  const payload = {
    ship: $("ship").value,
    level: $("level").value !== "" ? level : null,
    rank: $("rank").value,
    lasers:  { mp1, lf1, lf2, lf3 },
    shields: { a01, a02, a03, b01, b02 },
    drones:  { flax, iris },
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, "members", currentNick), payload);
    $("last-updated-text").textContent = formatDate(new Date());
    show($("last-updated-badge"));
    toast("¡Equipamiento guardado correctamente!");
  } catch (err) {
    console.error(err);
    toast("Error al guardar. Inténtalo de nuevo.", true);
  } finally {
    hide($("save-loading"));
    $("save-btn").disabled = false;
  }
});

// ── PODIUMS ─────────────────────────────────────────────
function makePodiumHTML(top3, valueFn, avatarFn) {
  if (!top3.length) return '<div class="podium-no-data">Sin datos aún</div>';
  return [1, 2, 3].map(pos => {
    const m = top3[pos - 1];
    const label = ['1ST', '2ND', '3RD'][pos - 1];
    if (!m) {
      return `<div class="podium-place place-${pos}" style="visibility:hidden"><div class="podium-card"><div class="podium-avatar">?</div><div class="podium-nick">—</div><div class="podium-value">—</div></div><div class="podium-step"><span class="podium-step-num">${label}</span></div></div>`;
    }
    const avatarInner = avatarFn ? avatarFn(m) : (m.id || '?')[0].toUpperCase();
    return `
      <div class="podium-place place-${pos}">
        <div class="podium-card">
          ${pos === 1 ? '<span class="podium-crown">★</span>' : ''}
          <div class="podium-avatar">${avatarInner}</div>
          <div class="podium-nick" title="${escapeHtml(m.id)}">${escapeHtml(m.id)}</div>
          <div class="podium-value">${valueFn(m)}</div>
        </div>
        <div class="podium-step"><span class="podium-step-num">${label}</span></div>
      </div>`;
  }).join('');
}

function populatePodiums(members) {
  const el1 = document.getElementById('podium-full');
  const el2 = document.getElementById('podium-rank');
  const el3 = document.getElementById('podium-level');
  if (!el1 && !el2 && !el3) return;

  const byFull = [...members].sort((a, b) => fullPct(b) - fullPct(a)).slice(0, 3);
  if (el1) el1.innerHTML = makePodiumHTML(byFull, m => `${fullPct(m)}%`);

  const byRank = [...members].filter(m => RANK_MAP[m.rank])
    .sort((a, b) => (RANK_MAP[b.rank] || 0) - (RANK_MAP[a.rank] || 0)).slice(0, 3);
  if (el2) el2.innerHTML = makePodiumHTML(
    byRank,
    m => escapeHtml(m.rank || '—'),
    m => rankImg(m.rank, 26)
  );

  const byLevel = [...members].filter(m => m.level != null)
    .sort((a, b) => (b.level || 0) - (a.level || 0)).slice(0, 3);
  if (el3) el3.innerHTML = makePodiumHTML(byLevel, m => `Nv. ${m.level}`);
}

// ── DASHBOARD SORT STATE ──────────────────────────────────
let sortCol = 'updatedAt';
let sortDir = 'desc';
let membersLatest = [];

function sortMembers(list) {
  return [...list].sort((a, b) => {
    let av, bv;
    switch (sortCol) {
      case 'nick':
        av = (a.id || '').toLowerCase();
        bv = (b.id || '').toLowerCase();
        break;
      case 'ship':
        av = SHIP_POINTS[a.ship] || 0;
        bv = SHIP_POINTS[b.ship] || 0;
        break;
      case 'rank':
        av = RANK_MAP[a.rank] || 0;
        bv = RANK_MAP[b.rank] || 0;
        break;
      case 'level':
        av = a.level ?? -1;
        bv = b.level ?? -1;
        break;
      case 'full':
        av = fullPct(a);
        bv = fullPct(b);
        break;
      case 'updatedAt': {
        const at = a.updatedAt ? (a.updatedAt.toDate ? a.updatedAt.toDate() : new Date(a.updatedAt)) : new Date(0);
        const bt = b.updatedAt ? (b.updatedAt.toDate ? b.updatedAt.toDate() : new Date(b.updatedAt)) : new Date(0);
        av = at.getTime();
        bv = bt.getTime();
        break;
      }
      default: return 0;
    }
    if (av < bv) return sortDir === 'asc' ? -1 : 1;
    if (av > bv) return sortDir === 'asc' ? 1 : -1;
    return 0;
  });
}

function updateSortIndicators() {
  document.querySelectorAll('th[data-col]').forEach(th => {
    const arrow = th.querySelector('.sort-indicator');
    if (!arrow) return;
    if (th.dataset.col === sortCol) {
      arrow.textContent = sortDir === 'asc' ? '▲' : '▼';
      th.style.color = '#fbbf24';
    } else {
      arrow.textContent = '';
      th.style.color = '';
    }
  });
}

function renderMembersRows(members) {
  const tbody = $("dashboard-body");
  tbody.innerHTML = "";
  const sorted = sortMembers(members);
  sorted.forEach((m) => {
    membersCache[m.id] = m;
    const ts = m.updatedAt
      ? (m.updatedAt.toDate ? m.updatedAt.toDate() : new Date(m.updatedAt))
      : null;
    const dateStr = ts ? formatDate(ts) : "—";
    const isCurrentUser = m.id === currentNick;
    const pct = fullPct(m);
    const pctColor = pct >= 80 ? "#fbbf24" : pct >= 50 ? "#f59e0b" : "#94a3b8";
    const tr = document.createElement("tr");
    tr.style.cursor = "pointer";
    tr.dataset.nick = m.id;
    tr.innerHTML = `
      <td class="px-4 py-3 font-semibold ${isCurrentUser ? "text-sky-400" : "text-slate-200"}">
        ${escapeHtml(m.id)}${isCurrentUser ? ' <span class="badge ml-1">Tú</span>' : ""}
      </td>
      <td class="px-4 py-3 text-slate-300">${escapeHtml(m.ship || "—")}</td>
      <td class="px-4 py-3 text-slate-300 text-xs">
        <div class="flex items-center gap-2">
          <span class="flex-shrink-0">${rankImg(m.rank || "", 24)}</span>
          <span>${escapeHtml(m.rank || "—")}</span>
        </div>
      </td>
      <td class="px-4 py-3 text-slate-400">${m.level ?? "—"}</td>
      <td class="px-4 py-3 font-mono font-bold text-sm" style="color:${pctColor}">${pct}%</td>
      <td class="px-4 py-3 text-slate-500 font-mono text-xs">${escapeHtml(dateStr)}</td>
    `;
    tr.addEventListener("mouseenter", (e) => showEquipModal(m.id, e));
    tr.addEventListener("mouseleave", hideEquipModal);
    tr.addEventListener("mousemove", positionModal);
    tbody.appendChild(tr);
  });
}

function setupDashboardSort() {
  document.querySelectorAll('th[data-col]').forEach(th => {
    th.addEventListener('click', () => {
      const col = th.dataset.col;
      if (sortCol === col) {
        sortDir = sortDir === 'desc' ? 'asc' : 'desc';
      } else {
        sortCol = col;
        sortDir = 'desc';
      }
      updateSortIndicators();
      if (membersLatest.length > 0) renderMembersRows(membersLatest);
    });
  });
  updateSortIndicators();
}

// ── DASHBOARD ─────────────────────────────────────────────
function loadDashboard() {
  if (dashboardUnsubscribe) return;
  show($("dashboard-loading"));
  hide($("dashboard-table-wrapper"));

  const q = query(collection(db, "members"), orderBy("updatedAt", "desc"));

  dashboardUnsubscribe = onSnapshot(
    q,
    (snapshot) => {
      hide($("dashboard-loading"));
      show($("dashboard-table-wrapper"));

      const members = [];
      snapshot.forEach((docSnap) => {
        members.push({ id: docSnap.id, ...docSnap.data() });
      });

      $("member-count").textContent = members.length;

      if (members.length === 0) { show($("dashboard-empty")); return; }
      hide($("dashboard-empty"));

      membersLatest = members;
      renderMembersRows(membersLatest);
      populatePodiums(members);
    },
    (err) => {
      console.error(err);
      hide($("dashboard-loading"));
      toast("Error al cargar el Dashboard.", true);
    }
  );
}

// ── Equipment Modal ───────────────────────────────────────
const equipModal = document.getElementById("equip-modal");
let modalVisible = false;

function showEquipModal(nick, e) {
  const m = membersCache[nick];
  if (!m) return;

  document.getElementById("modal-nick").textContent = nick;
  document.getElementById("modal-rank").textContent = m.rank || "Sin rango";
  document.getElementById("modal-ship").textContent = m.ship || "—";

  // Ship image in modal
  const shipImgEl = document.getElementById("modal-ship-img");
  if (shipImgEl) {
    const ssrc = SHIP_IMGS[m.ship];
    if (ssrc) { shipImgEl.src = ssrc; shipImgEl.alt = m.ship; shipImgEl.style.display = ""; }
    else shipImgEl.style.display = "none";
  }

  // Rank PNG
  const n = RANK_MAP[m.rank];
  const imgEl = document.getElementById("modal-rank-img");
  if (imgEl) {
    if (n) { imgEl.src = n + ".png"; imgEl.alt = m.rank || ""; imgEl.style.display = ""; }
    else imgEl.style.display = "none";
  }

  // Score
  const pct = fullPct(m);
  const scoreEl = document.getElementById("modal-score");
  if (scoreEl) {
    scoreEl.textContent = `${pct}% Full — ${calcScore(m).toFixed(1)} / ${MAX_FULL} pts`;
    scoreEl.style.color = pct >= 80 ? "#fbbf24" : pct >= 50 ? "#f59e0b" : "#94a3b8";
  }

  document.getElementById("m-mp1").textContent  = m.lasers?.mp1  ?? 0;
  document.getElementById("m-lf1").textContent  = m.lasers?.lf1  ?? 0;
  document.getElementById("m-lf2").textContent  = m.lasers?.lf2  ?? 0;
  document.getElementById("m-lf3").textContent  = m.lasers?.lf3  ?? 0;
  document.getElementById("m-a01").textContent  = m.shields?.a01 ?? 0;
  document.getElementById("m-a02").textContent  = m.shields?.a02 ?? 0;
  document.getElementById("m-a03").textContent  = m.shields?.a03 ?? 0;
  document.getElementById("m-b01").textContent  = m.shields?.b01 ?? 0;
  document.getElementById("m-b02").textContent  = m.shields?.b02 ?? 0;
  document.getElementById("m-flax").textContent = m.drones?.flax ?? 0;
  document.getElementById("m-iris").textContent = m.drones?.iris ?? 0;

  positionModal(e);
  equipModal.classList.add("visible");
  modalVisible = true;
}

function hideEquipModal() {
  equipModal.classList.remove("visible");
  modalVisible = false;
}

function positionModal(e) {
  if (!modalVisible && !equipModal.classList.contains("visible")) return;
  const margin = 16;
  const mw = 320;
  const mh = equipModal.offsetHeight || 360;
  let x = e.clientX + margin;
  let y = e.clientY + margin;
  if (x + mw > window.innerWidth  - margin) x = e.clientX - mw - margin;
  if (y + mh > window.innerHeight - margin) y = e.clientY - mh - margin;
  equipModal.style.left = x + "px";
  equipModal.style.top  = y + "px";
}

// ── Utilities ─────────────────────────────────────────────
function formatDate(date) {
  return new Intl.DateTimeFormat("es-ES", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).format(date);
}

function escapeHtml(str) {
  if (typeof str !== "string") return String(str ?? "");
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// ── ADMIN ─────────────────────────────────────────────────
let adminAuthed = false;

function _chkAdmin(u, p) {
  const eu = [66,69,83,84,67,76,65,78,79,82,79].map(c => String.fromCharCode(c)).join('');
  const ep = [79,82,79,57,57,70,79,82,69,86,69,82].map(c => String.fromCharCode(c)).join('');
  return u === eu && p === ep;
}

$('admin-login-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const u = $('admin-user').value.trim();
  const p = $('admin-pass').value;
  if (_chkAdmin(u, p)) {
    adminAuthed = true;
    localStorage.setItem('do_admin_u', u);
    localStorage.setItem('do_admin_p', p);
    hide($('admin-login'));
    show($('admin-panel'));
    $('admin-pass').value = '';
    hide($('admin-error'));
    loadAdminPanel();
  } else {
    $('admin-error').textContent = 'Credenciales incorrectas.';
    show($('admin-error'));
    $('admin-pass').value = '';
  }
});

$('admin-logout-btn').addEventListener('click', () => {
  adminAuthed = false;
  localStorage.removeItem('do_admin_u');
  localStorage.removeItem('do_admin_p');
  hide($('admin-panel'));
  show($('admin-login'));
  $('admin-user').value = '';
  $('admin-pass').value = '';
});

$('admin-refresh-btn').addEventListener('click', loadAdminPanel);

async function loadAdminPanel() {
  if (!adminAuthed) return;
  const listEl = $('admin-member-list');
  listEl.innerHTML = '<p style="color:#64748b;font-size:.8rem;padding:1rem 0" class="animate-pulse">Cargando pilotos...</p>';
  try {
    const snap = await getDocs(collection(db, 'members'));
    if (snap.empty) {
      listEl.innerHTML = '<p style="color:#64748b;font-size:.8rem;padding:1rem 0">No hay pilotos registrados.</p>';
      return;
    }
    listEl.innerHTML = '';
    snap.forEach((docSnap) => {
      const nick = docSnap.id;
      const d = docSnap.data();
      const pct = fullPct(d);
      const row = document.createElement('div');
      row.id = 'admin-row-' + CSS.escape(nick);
      row.style.cssText = 'display:flex;align-items:center;gap:1rem;padding:.65rem 1rem;border-bottom:1px solid rgba(239,68,68,.1);border-radius:.5rem;transition:background .15s';
      row.onmouseenter = () => row.style.background = 'rgba(239,68,68,.04)';
      row.onmouseleave = () => row.style.background = '';
      row.innerHTML =
        '<span style="flex:1;font-weight:600;color:#e2e8f0;font-size:.85rem">' + escapeHtml(nick) + '</span>' +
        '<span style="font-size:.75rem;color:#94a3b8;min-width:80px">' + escapeHtml(d.ship || '—') + '</span>' +
        '<span style="font-size:.75rem;color:#94a3b8;min-width:60px">Lv. ' + (d.level ?? '—') + '</span>' +
        '<span style="font-size:.75rem;font-weight:700;min-width:55px;color:' + (pct >= 80 ? '#fbbf24' : pct >= 50 ? '#f59e0b' : '#64748b') + '">' + pct + '%</span>' +
        '<button data-nick="' + escapeHtml(nick) + '" class="admin-del-btn" ' +
          'style="padding:.3rem .9rem;border-radius:.5rem;font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.08em;' +
          'background:rgba(239,68,68,.12);color:#f87171;border:1px solid rgba(239,68,68,.3);cursor:pointer;transition:all .15s"' +
          ' onmouseover="this.style.background=\'rgba(239,68,68,.25)\';this.style.borderColor=\'rgba(239,68,68,.6)\'"' +
          ' onmouseout="this.style.background=\'rgba(239,68,68,.12)\';this.style.borderColor=\'rgba(239,68,68,.3)\'">' +
          'Eliminar</button>';
      listEl.appendChild(row);
    });
    listEl.querySelectorAll('.admin-del-btn').forEach(btn => {
      btn.addEventListener('click', () => deleteMember(btn.dataset.nick));
    });
  } catch (err) {
    console.error(err);
    listEl.innerHTML = '<p style="color:#f87171;font-size:.8rem">Error al cargar los pilotos.</p>';
  }
}

async function deleteMember(nick) {
  if (!adminAuthed) return;
  if (!confirm(`¿Eliminar el perfil de "${nick}"?\nEsta acción es irreversible.`)) return;
  try {
    await deleteDoc(doc(db, 'members', nick));
    const row = document.getElementById('admin-row-' + CSS.escape(nick));
    if (row) {
      row.style.transition = 'opacity .3s';
      row.style.opacity = '0';
      setTimeout(() => row.remove(), 320);
    }
    // Also refresh dashboard cache
    delete membersCache[nick];
    toast(`Piloto "${nick}" eliminado.`);
  } catch (err) {
    console.error(err);
    toast('Error al eliminar. Inténtalo de nuevo.', true);
  }
}

// ── AUTO-LOGIN FROM CACHE ──────────────────────────────────
setupDashboardSort();

(async () => {
  const savedNick = localStorage.getItem('do_nick');
  if (savedNick) {
    $('nick-input').value = savedNick;
    await handleAuth();
  }
})();
