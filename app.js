// =====================================================================
//  Digitalna bilježnica – preglednik listova s poljima za odgovore
//  Vlasnik (prijavljen) dodaje stranice, postavlja polja i rješava.
//  Svi ostali vide samo stranice i odgovore (bez gumba).
// =====================================================================

import { TEMPLATES } from "./predlosci.js";

// ---------- 1. POSTAVKE: ovo mijenjaš ti ----------
const CONFIG = {
  // Iz Firebase konzole: Project settings → Your apps → Web app → config
  firebase: {
    apiKey: "AIzaSyDLUQaSuYu1LqCGBvCu7QgrYkOjSkt2ItI",
    authDomain: "biljeznica-vito.firebaseapp.com",
    projectId: "biljeznica-vito",
    appId: "1:201408771250:web:b71e9a1cbbb6ad4bfc45ab",
  },
  // UID tvog računa iz Firebase → Authentication → Users (isti kao u firestore.rules)
  ownerUid: "4eUnHBG7GYNzPGoR639DGCbY1aw2",
  title: "Građa računala – radna bilježnica",
  subtitle: "Vito Želimorski, 1.B",
};

// ---------- 2. POZADINA (baza) ----------
// Sve što aplikacija radi s bazom ide kroz objekt B.
// Tako se ista aplikacija može probati i bez Firebasea (?demo u adresi).
const DEMO = new URLSearchParams(location.search).has("demo");
let B;

if (DEMO) {
  // Demo: podaci žive samo u memoriji ove kartice (nestanu nakon osvježavanja)
  const mem = new Map();
  let watcher = () => {};
  const emit = () => watcher([...mem.entries()].map(([id, d]) => ({ id, ...d })));
  B = {
    watch(cb) { watcher = cb; emit(); },
    async save(id, data) { mem.set(id, { ...(mem.get(id) || {}), ...data }); },
    async add(id, data) { mem.set(id, data); emit(); },
    async remove(id) { mem.delete(id); emit(); },
    onAuth(cb) { cb({ uid: CONFIG.ownerUid }); },
    async login() {}, async logout() { location.search = ""; },
  };
} else {
  const v = "10.12.2"; // verzija Firebase biblioteke
  const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${v}/firebase-app.js`);
  const fs = await import(`https://www.gstatic.com/firebasejs/${v}/firebase-firestore.js`);
  const au = await import(`https://www.gstatic.com/firebasejs/${v}/firebase-auth.js`);
  const app = initializeApp(CONFIG.firebase);
  const db = fs.getFirestore(app);
  const auth = au.getAuth(app);
  const col = fs.collection(db, "pages");
  B = {
    watch(cb, onErr) {
      fs.onSnapshot(col, s => cb(s.docs.map(d => ({ id: d.id, ...d.data() }))), onErr);
    },
    save: (id, data) => fs.setDoc(fs.doc(db, "pages", id), data, { merge: true }),
    add: (id, data) => fs.setDoc(fs.doc(db, "pages", id), data),
    remove: id => fs.deleteDoc(fs.doc(db, "pages", id)),
    onAuth: cb => au.onAuthStateChanged(auth, cb),
    login: (e, p) => au.signInWithEmailAndPassword(auth, e, p),
    logout: () => au.signOut(auth),
  };
}

// ---------- 3. STANJE ----------
const $ = id => document.getElementById(id);
let pages = [];          // [{id, n, img, fields:[...], answers:{...}}]
let admin = false;       // je li prijavljen vlasnik
let mode = "view";       // "view" | "layout" | "solve"
let tool = "text";       // koje polje dodajemo klikom
let sel = null;          // {pid, fid} – odabrano polje u postavljanju
const timers = {};       // odgođeno spremanje po stranici

$("title").textContent = CONFIG.title;
$("sub").textContent = CONFIG.subtitle;
document.title = CONFIG.title;

// ---------- 4. PRIKAZ ----------
const byId = id => pages.find(p => p.id === id);
const sorted = () => [...pages].sort((a, b) => a.n - b.n);

function render() {
  const box = $("pages");
  document.body.className = admin ? mode : "view";
  if (!pages.length) {
    box.innerHTML = `<p class="empty">${admin ? "Još nema stranica. Klikni „+ Dodaj novu stranicu”." : "Još nema stranica."}</p>`;
    toolbar(); pager();
    return;
  }
  box.innerHTML = "";
  sorted().forEach((p, i) => box.append(pageEl(p, i)));
  toolbar();
  pager();
  fitAll(box);
}

// ---------- 4a. TEKST UVIJEK STANE U KUĆICU ----------
// Mijenja se samo veličina slova na ekranu, nikad sam odgovor.
// Kućica za jedan red: tekst ostaje u jednom redu i slova se smanje dok ne stane.
// Velika kućica (tablica): tekst se lomi u redove i smanji ako ga je previše.
function fit(box) {
  const el = box.querySelector("textarea") || box;
  if (!el.value && !el.textContent) { el.style.fontSize = ""; return; }
  if (!box.clientWidth) return;                       // skrivena stranica – izmjerit će se kad se prikaže
  // Najveća veličina slova (faktor k) pri kojoj tekst stane, u jednom redu ili prelomljen
  const tryMode = wrap => {
    el.style.whiteSpace = wrap ? "pre-wrap" : "pre";
    if (el.tagName === "TEXTAREA") el.wrap = wrap ? "soft" : "off";
    let k = 1;
    for (let i = 0; i < 14; i++) {
      el.style.fontSize = `calc(var(--fs) * ${k.toFixed(3)} * 1cqw)`;
      if (el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1) return k;
      k *= 0.9;
    }
    return 0;
  };
  const kLine = tryMode(false), kWrap = tryMode(true);
  const k = Math.max(kLine, kWrap, 0.25);
  // jedan red ima prednost ako je skoro jednako čitljiv (crte u bilježnici)
  const wrap = kWrap > kLine * 1.15;
  el.style.whiteSpace = wrap ? "pre-wrap" : "pre";
  if (el.tagName === "TEXTAREA") el.wrap = wrap ? "soft" : "off";
  el.style.fontSize = `calc(var(--fs) * ${(wrap ? kWrap : kLine || k).toFixed(3)} * 1cqw)`;
  el.scrollTop = 0;
  if (document.activeElement !== el) el.scrollLeft = 0;
}
const fitAll = root => root.querySelectorAll(".f.text").forEach(fit);

// ---------- 4b. LISTANJE (pregled kao u e-bilježnici) ----------
// U pregledu se vidi jedna stranica, a listaš gumbima ili strelicama na tipkovnici.
let cur = 0, zoom = 1;
const paging = () => !admin || mode === "view";
function pager() {
  const on = paging() && pages.length > 0;
  $("pager").hidden = !on;
  document.body.classList.toggle("paged", on);
  if (!on) return;
  const list = [...document.querySelectorAll(".pg")];
  cur = Math.max(0, Math.min(cur, list.length - 1));
  list.forEach((s, i) => (s.hidden = i !== cur));
  if (list[cur]) fitAll(list[cur]);
  $("pc").value = cur + 1;
  $("pt").textContent = "/ " + list.length;
  $("prev").disabled = $("sidePrev").disabled = cur === 0;
  $("next").disabled = $("sideNext").disabled = cur === list.length - 1;
  $("zr").textContent = Math.round(zoom * 100) + "%";
  document.documentElement.style.setProperty("--z", zoom);
  document.body.classList.toggle("zoomed", zoom > 1);
}
// Promjena stranice s animacijom okretanja (kao u e-bilježnici)
const go = i => {
  const n = document.querySelectorAll(".pg").length;
  if (i < 0 || i >= n || i === cur) return;
  const dir = i > cur ? "in-next" : "in-prev";
  cur = i;
  pager();
  const s = document.querySelectorAll(".pg")[cur];
  s.classList.remove("in-next", "in-prev");
  void s.offsetWidth;            // ponovno pokreni animaciju
  s.classList.add(dir);
  scrollTo(0, 0);
};
// Povlačenje prstom lijevo/desno na mobitelu ili tabletu
let tx = null, ty = null;
$("pages").addEventListener("touchstart", e => { if (paging()) { tx = e.touches[0].clientX; ty = e.touches[0].clientY; } }, { passive: true });
$("pages").addEventListener("touchend", e => {
  if (tx === null || zoom > 1) { tx = null; return; }
  const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? cur + 1 : cur - 1);
  tx = null;
});
$("sidePrev").onclick = () => go(cur - 1);
$("sideNext").onclick = () => go(cur + 1);
$("prev").onclick = () => go(cur - 1);
$("next").onclick = () => go(cur + 1);
$("pc").onchange = e => go((parseInt(e.target.value, 10) || 1) - 1);
// Povećanje iz sredine onoga što se trenutno vidi
function setZoom(z) {
  const s = document.querySelectorAll(".pg")[cur];
  const fx = s && s.scrollWidth ? (s.scrollLeft + s.clientWidth / 2) / s.scrollWidth : 0.5;
  const fy = s && s.scrollHeight ? (s.scrollTop + s.clientHeight / 2) / s.scrollHeight : 0.5;
  zoom = Math.round(Math.min(3, Math.max(1, z)) * 100) / 100;
  pager();
  if (s && zoom > 1) {
    s.scrollLeft = fx * s.scrollWidth - s.clientWidth / 2;
    s.scrollTop = fy * s.scrollHeight - s.clientHeight / 2;
  }
}
$("zm").onclick = () => setZoom(zoom - 0.25);
$("zp").onclick = () => setZoom(zoom + 0.25);
$("zr").onclick = () => setZoom(1);

// Povlačenje povećane stranice mišem (uhvati i povuci)
let drag = null;
$("pages").addEventListener("mousedown", e => {
  if (!paging() || zoom <= 1 || e.button !== 0) return;
  const s = e.target.closest(".pg");
  if (!s) return;
  e.preventDefault();
  drag = { s, x: e.clientX, y: e.clientY, l: s.scrollLeft, t: s.scrollTop };
  s.classList.add("drag");
});
addEventListener("mousemove", e => {
  if (!drag) return;
  drag.s.scrollLeft = drag.l - (e.clientX - drag.x);
  drag.s.scrollTop = drag.t - (e.clientY - drag.y);
});
addEventListener("mouseup", () => { if (drag) { drag.s.classList.remove("drag"); drag = null; } });
document.addEventListener("keydown", e => {
  if (!paging() || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === "ArrowRight" || e.key === "PageDown") go(cur + 1);
  if (e.key === "ArrowLeft" || e.key === "PageUp") go(cur - 1);
});

function pageEl(p, i) {
  const s = document.createElement("section");
  s.className = "pg";
  s.dataset.id = p.id;
  // Gumbi za stranicu samo u "Postavljanju polja", da se dok rješavaš ništa ne obriše slučajno
  if (admin && mode === "layout") {
    s.innerHTML = `<div class="pgbar"><b>Stranica ${i + 1}</b>
      <button type="button" data-a="up">↑</button><button type="button" data-a="down">↓</button>
      <button type="button" data-a="replace">Zamijeni sliku</button>
      <button type="button" data-a="delpage">Obriši stranicu</button></div>`;
  }
  const sh = document.createElement("div");
  sh.className = "sheet";
  const img = new Image();
  img.src = p.img;            // slika je data: URL iz baze
  img.alt = `Stranica ${i + 1}`;
  const ov = document.createElement("div");
  ov.className = "ov";
  (p.fields || []).forEach(f => ov.append(fieldEl(p, f)));
  sh.append(img, ov);
  s.append(sh);
  return s;
}

function fieldEl(p, f) {
  const d = document.createElement("div");
  d.className = `f ${f.type}`;
  d.dataset.fid = f.id;
  // položaj i veličina spremaju se u postocima stranice → izgleda isto na svakom ekranu
  Object.assign(d.style, { left: f.x + "%", top: f.y + "%", width: f.w + "%", height: f.h + "%" });
  d.style.setProperty("--fs", f.fs || 1.6);
  const val = (p.answers || {})[f.id];

  if (f.type === "text") {
    if (admin && mode === "solve") {
      const t = document.createElement("textarea");
      t.value = val || "";
      t.setAttribute("aria-label", "Odgovor");
      t.addEventListener("input", () => { answers(p)[f.id] = t.value; queue(p.id); fit(d); });
      d.append(t);
    } else if (mode !== "layout" || !admin) {
      d.textContent = val || "";   // textContent: odgovor je uvijek običan tekst
    }
  } else if (val) d.classList.add("yes");

  if (admin && mode === "layout") {
    if (sel && sel.fid === f.id) d.classList.add("sel");
    const rz = document.createElement("div");
    rz.className = "rz";
    d.append(rz);
  }
  return d;
}

const answers = p => (p.answers ||= {});

function toolbar() {
  $("mLayout").classList.toggle("on", mode === "layout");
  $("mSolve").classList.toggle("on", mode === "solve");
  $("mView").classList.toggle("on", mode === "view");
  $("tl").classList.toggle("hide", mode !== "layout");
  $("sl").classList.toggle("hide", mode !== "layout" || !sel);
  document.querySelectorAll("#tl [data-t]").forEach(b => b.classList.toggle("on", b.dataset.t === tool));
}

// ---------- 5. SPREMANJE ----------
const status = t => ($("st").textContent = t);
function queue(pid) {
  status("Sprema se…");
  clearTimeout(timers[pid]);
  timers[pid] = setTimeout(async () => {
    const p = byId(pid);
    if (!p) return;
    try {
      await B.save(pid, { fields: p.fields || [], answers: p.answers || {}, n: p.n });
      status("Spremljeno " + new Date().toLocaleTimeString("hr-HR", { hour: "2-digit", minute: "2-digit" }));
    } catch (e) {
      status("Greška pri spremanju – provjeri internet/prijavu");
      console.error(e);
    }
  }, 600);
}

// ---------- 6. DODAVANJE STRANICE ----------
// Slika se smanji i sažme jer jedan Firestore dokument smije imati najviše ~1 MB.
async function compress(file) {
  const bmp = await createImageBitmap(file);
  let w = Math.min(1800, bmp.width), q = 0.85, out = "";
  for (let i = 0; i < 12; i++) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = Math.round(bmp.height * w / bmp.width);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    out = c.toDataURL("image/webp", q);
    if (!out.startsWith("data:image/webp")) out = c.toDataURL("image/jpeg", q); // Safari
    if (out.length < 900000) return out;
    if (q > 0.5) q -= 0.1; else w = Math.round(w * 0.85);
  }
  throw new Error("Slika je prevelika");
}

$("add").onclick = () => $("file").click();
$("file").onchange = async e => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  status("Učitavam sliku…");
  try {
    const img = await compress(file);
    const id = String(Date.now());
    // str07.png ide na 7. mjesto; ostale slike na kraj
    const num = /^str(\d+)/i.exec(file.name);
    const n = num ? +num[1] : (pages.length ? Math.max(...pages.map(p => p.n)) + 1 : 1);
    // Ako se slika zove kao neki predložak (str01.png …), polja se postave sama
    const tpl = TEMPLATES[file.name.toLowerCase()];
    const fields = tpl ? tpl.map(f => ({ ...f, id: f.id + "-" + id })) : [];
    await B.add(id, { n, img, fields, answers: {} });
    mode = "layout";
    render();
    status("Stranica dodana – klikni na sliku da dodaš polja");
  } catch (err) {
    status("Nije uspjelo: " + err.message);
  }
};

$("rep").onchange = async e => {
  const file = e.target.files[0], p = byId(e.target.dataset.pid);
  e.target.value = "";
  if (!file || !p) return;
  status("Mijenjam sliku…");
  try {
    p.img = await compress(file);
    await B.save(p.id, { img: p.img });
    render();
    status("Slika zamijenjena");
  } catch (err) { status("Nije uspjelo: " + err.message); }
};

// ---------- 7. NAČINI I ALATI ----------
const setMode = m => { mode = m; sel = null; render(); };
$("mLayout").onclick = () => setMode("layout");
$("mSolve").onclick = () => setMode("solve");
$("mView").onclick = () => setMode("view");
document.querySelectorAll("#tl [data-t]").forEach(b => (b.onclick = () => { tool = b.dataset.t; toolbar(); }));

const selField = () => sel && byId(sel.pid)?.fields.find(f => f.id === sel.fid);
$("fsm").onclick = () => { const f = selField(); if (f) { f.fs = Math.max(0.6, (f.fs || 1.6) - 0.2); render(); queue(sel.pid); } };
$("fsp").onclick = () => { const f = selField(); if (f) { f.fs = Math.min(6, (f.fs || 1.6) + 0.2); render(); queue(sel.pid); } };
$("del").onclick = delField;
function delField() {
  const p = sel && byId(sel.pid);
  if (!p) return;
  p.fields = p.fields.filter(f => f.id !== sel.fid);
  delete answers(p)[sel.fid];
  const pid = sel.pid;
  sel = null;
  render();
  queue(pid);
}
document.addEventListener("keydown", e => {
  if (mode === "layout" && sel && (e.key === "Delete" || e.key === "Backspace") && e.target === document.body) delField();
});

// ---------- 8. KLIKOVI NA STRANICI ----------
const DEF = { text: [20, 3.5], circle: [6, 3], check: [3.5, 2.6] }; // zadana širina/visina u %
const pct = (e, sheet) => {
  const r = sheet.getBoundingClientRect();
  return [(e.clientX - r.left) / r.width * 100, (e.clientY - r.top) / r.height * 100];
};

$("pages").addEventListener("click", async e => {
  if (!admin) return;
  const sec = e.target.closest(".pg");
  if (!sec) return;
  const p = byId(sec.dataset.id);

  // gumbi iznad stranice
  const a = e.target.closest("[data-a]")?.dataset.a;
  if (a === "up" || a === "down") {
    const list = sorted(), i = list.indexOf(p), j = a === "up" ? i - 1 : i + 1;
    if (j < 0 || j >= list.length) return;
    [p.n, list[j].n] = [list[j].n, p.n];
    render(); queue(p.id); queue(list[j].id);
    return;
  }
  if (a === "replace") {
    // nova (oštrija) slika na istu stranicu – polja i odgovori ostaju
    const inp = $("rep");
    inp.dataset.pid = p.id;
    inp.click();
    return;
  }
  if (a === "delpage") {
    const b = e.target;
    if (b.dataset.sure) { await B.remove(p.id); status("Stranica obrisana"); }
    else { b.dataset.sure = 1; b.textContent = "Sigurno? Klikni opet"; setTimeout(() => { b.textContent = "Obriši stranicu"; delete b.dataset.sure; }, 3000); }
    return;
  }

  // rješavanje: klik na kružić/kvačicu
  if (mode === "solve") {
    const fe = e.target.closest(".f.circle,.f.check");
    if (!fe) return;
    const id = fe.dataset.fid;
    const on = !answers(p)[id];
    const g = p.fields.find(f => f.id === id)?.g;
    if (on && g) {   // u grupi (npr. T/N) može biti odabran samo jedan
      for (const o of p.fields) if (o.g === g && o.id !== id) {
        answers(p)[o.id] = false;
        fe.parentElement.querySelector(`[data-fid="${o.id}"]`)?.classList.remove("yes");
      }
    }
    answers(p)[id] = on;
    fe.classList.toggle("yes", on);
    queue(p.id);
    return;
  }

  // postavljanje: klik na prazno mjesto doda novo polje
  if (mode === "layout" && e.target.classList.contains("ov")) {
    const [x, y] = pct(e, e.target);
    const [w, h] = DEF[tool];
    const f = { id: "f" + Date.now().toString(36), type: tool, x: x - w / 2, y: y - h / 2, w, h, fs: 1.6 };
    (p.fields ||= []).push(f);
    sel = { pid: p.id, fid: f.id };
    render(); queue(p.id);
  }
});

// povlačenje (pomicanje) i promjena veličine polja
$("pages").addEventListener("pointerdown", e => {
  if (!admin || mode !== "layout") return;
  const fe = e.target.closest(".f");
  if (!fe) return;
  e.preventDefault();
  const sheet = fe.closest(".sheet"), pid = fe.closest(".pg").dataset.id, p = byId(pid);
  const f = p.fields.find(x => x.id === fe.dataset.fid);
  const resize = e.target.classList.contains("rz");
  if (!sel || sel.fid !== f.id) {
    sel = { pid, fid: f.id };
    document.querySelectorAll(".f.sel").forEach(x => x.classList.remove("sel"));
    fe.classList.add("sel");
    toolbar();
  }
  const [sx, sy] = pct(e, sheet), start = { ...f };
  fe.setPointerCapture(e.pointerId);
  const move = ev => {
    const [cx, cy] = pct(ev, sheet), dx = cx - sx, dy = cy - sy;
    if (resize) { f.w = Math.max(1, start.w + dx); f.h = Math.max(1, start.h + dy); }
    else { f.x = start.x + dx; f.y = start.y + dy; }
    Object.assign(fe.style, { left: f.x + "%", top: f.y + "%", width: f.w + "%", height: f.h + "%" });
  };
  const up = () => { fe.removeEventListener("pointermove", move); fe.removeEventListener("pointerup", up); queue(pid); };
  fe.addEventListener("pointermove", move);
  fe.addEventListener("pointerup", up);
});

// ---------- 9. PRIJAVA ----------
// Upravljačka ploča se ne prikazuje profesoru. Ti otvaraš link s #admin na kraju.
$("login").onsubmit = async e => {
  e.preventDefault();
  $("err").textContent = "";
  try { await B.login($("em").value, $("pw").value); }
  catch { $("err").textContent = "Pogrešna e-adresa ili lozinka."; }
};
$("out").onclick = () => B.logout();

let first = true;
B.onAuth(user => {
  admin = !!user && user.uid === CONFIG.ownerUid;
  $("tools").hidden = !admin;
  $("login").hidden = admin || location.hash !== "#admin";
  if (admin && first) mode = "solve";
  if (!admin) mode = "view";
  first = false;
  render();
});

// ---------- 10. UČITAVANJE STRANICA ----------
B.watch(list => {
  // Dok vlasnik uređuje, njegova lokalna verzija ima prednost (da ne skače kursor).
  const local = new Map(pages.map(p => [p.id, p]));
  pages = list.map(d => (admin && local.has(d.id) ? { ...d, ...pick(local.get(d.id)) } : d));
  const typing = admin && mode === "solve" && document.activeElement?.tagName === "TEXTAREA";
  if (!typing) render();
}, err => {
  $("pages").innerHTML = `<p class="empty">Stranice se ne mogu učitati. Provjeri postavke Firebasea.</p>`;
  console.error(err);
});
const pick = p => ({ fields: p.fields, answers: p.answers, n: p.n });

if (!DEMO && CONFIG.firebase.apiKey.startsWith("TVOJ")) {
  $("pages").innerHTML = `<p class="empty">Aplikacija još nije povezana s Firebaseom. Upiši svoje podatke u CONFIG na vrhu app.js (ili otvori s ?demo za probu).</p>`;
}
