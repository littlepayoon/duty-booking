// ระบบจองวันปฏิบัติงานนอกเวลาทำการ — หน้าเว็บ
// ทุกการแก้ไขเรียกฟังก์ชันในฐานข้อมูล (rpc) ซึ่งเป็นคนตรวจกติกาจริง หน้าเว็บแค่ช่วยซ่อนปุ่มที่กดไม่ได้

const TH_M = ["มกราคม","กุมภาพันธ์","มีนาคม","เมษายน","พฤษภาคม","มิถุนายน","กรกฎาคม","สิงหาคม","กันยายน","ตุลาคม","พฤศจิกายน","ธันวาคม"];
const TH_D = ["อาทิตย์","จันทร์","อังคาร","พุธ","พฤหัสบดี","ศุกร์","เสาร์"];
const TH_DS = ["อา","จ","อ","พ","พฤ","ศ","ส"];
const pad = n => String(n).padStart(2, "0");
const keyOf = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const thMonth = (y, m) => `${TH_M[m]} ${y + 543}`;
function thDate(k) { const [y, m, d] = k.split("-").map(Number); return `${d} ${TH_M[m - 1]} ${y + 543}`; }
function thDay(k) { const [y, m, d] = k.split("-").map(Number); return `วัน${TH_D[new Date(y, m - 1, d).getDay()]}ที่ ${thDate(k)}`; }
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const cfg = window.APP_CONFIG || {};
const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

const ui = { tab: "board", y: 0, m: 0, sel: null, busy: false };
const D = {
  me: null, today: null, profiles: [], quota: 5,
  holidays: {}, bookings: {}, unavail: {}, notes: {}, opensOn: null
};

// ---------- ข้อมูล ----------
const prof = id => D.profiles.find(p => p.id === id);
const nameOf = id => (prof(id) || { name: "?" }).name;
const activeStaff = () => D.profiles.filter(p => p.active);
const isAdmin = () => !!(D.me && D.me.is_admin);
const monthKey = () => `${ui.y}-${pad(ui.m + 1)}`;
const todayMonthIdx = () => { const [y, m] = D.today.split("-").map(Number); return y * 12 + (m - 1); };
const locked = () => ui.y * 12 + ui.m < todayMonthIdx();
const isOpen = () => !!D.opensOn && D.today >= D.opensOn;
const canBook = () => !locked() && isOpen();
const atMin = () => ui.y * 12 + ui.m <= todayMonthIdx() - 12;
const isDuty = (k, wd) => wd === 0 || wd === 6 || !!D.holidays[k];
function dutyDays() {
  const out = [], last = new Date(ui.y, ui.m + 1, 0).getDate();
  for (let d = 1; d <= last; d++) {
    const wd = new Date(ui.y, ui.m, d).getDay(), k = keyOf(ui.y, ui.m, d);
    if (isDuty(k, wd)) out.push({ k, d, wd, pub: D.holidays[k] || null });
  }
  return out;
}
const slotsOf = k => D.bookings[k] || [null, null];
function countFor(id) { let c = 0; for (const k in D.bookings) for (const v of D.bookings[k]) if (v === id) c++; return c; }

async function q(promise) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}

async function loadMonth() {
  const from = keyOf(ui.y, ui.m, 1), to = keyOf(ui.y, ui.m, new Date(ui.y, ui.m + 1, 0).getDate());
  const [profiles, settings, hol, bk, un, nt, opens] = await Promise.all([
    q(sb.from("profiles").select("id,name,sort_order,is_admin,active").order("sort_order")),
    q(sb.from("settings").select("quota").eq("id", 1).single()),
    q(sb.from("holidays").select("day,name").gte("day", from).lte("day", to)),
    q(sb.from("bookings").select("day,slot,user_id").gte("day", from).lte("day", to)),
    q(sb.from("unavailability").select("day,user_id").gte("day", from).lte("day", to)),
    q(sb.from("notes").select("id,day,user_id,body,created_at").gte("day", from).lte("day", to).order("created_at")),
    q(sb.rpc("month_opens_on", { d: from }))
  ]);
  D.profiles = profiles;
  D.me = profiles.find(p => p.id === D.me?.id) || D.me;
  D.quota = settings.quota;
  D.holidays = Object.fromEntries(hol.map(h => [h.day, h.name]));
  D.bookings = {};
  for (const b of bk) (D.bookings[b.day] ||= [null, null])[b.slot - 1] = b.user_id;
  D.unavail = {};
  for (const u of un) (D.unavail[u.day] ||= []).push(u.user_id);
  D.notes = {};
  for (const n of nt) (D.notes[n.day] ||= []).push(n);
  D.opensOn = opens;
}

// ---------- แจ้งเตือน ----------
let toastT;
function toast(msg, bad) {
  let t = document.querySelector(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.textContent = msg; t.classList.toggle("bad", !!bad); t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 3500);
}
function errMsg(e) {
  const m = e?.message || String(e);
  if (/Invalid login credentials/i.test(m)) return "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง";
  if (/Failed to fetch|NetworkError/i.test(m)) return "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง";
  if (/JWT expired|session/i.test(m)) return "หมดเวลาเข้าระบบ กรุณาเข้าสู่ระบบใหม่";
  if (/Password should be at least/i.test(m)) return "รหัสผ่านใหม่ต้องยาวอย่างน้อย 6 ตัว";
  return m;
}

// ทำงานหนึ่งอย่าง แล้วโหลดข้อมูลใหม่ทั้งเดือน
async function act(fn, okMsg) {
  if (ui.busy) return;
  ui.busy = true; document.body.classList.add("busy");
  try { await fn(); if (okMsg) toast(okMsg); }
  catch (e) { toast(errMsg(e), true); }
  try { await loadMonth(); } catch (e) { toast(errMsg(e), true); }
  ui.busy = false; document.body.classList.remove("busy");
  render();
}
const rpc = (name, args) => q(sb.rpc(name, args));

// ---------- หน้าจอ ----------
function loginView() {
  return `<form class="card login" id="loginForm">
    <h2>เข้าสู่ระบบ</h2>
    <label for="lu">ชื่อผู้ใช้<input type="text" id="lu" autocomplete="username" placeholder="เช่น สุดใจ" required></label>
    <label for="lp">รหัสผ่าน<input type="password" id="lp" autocomplete="current-password" required></label>
    <p class="err" id="lerr" hidden></p>
    <button class="primary" type="submit">เข้าสู่ระบบ</button>
    <p class="hint" style="margin:0">ลืมรหัสผ่าน? แจ้งผู้ดูแลระบบให้ตั้งรหัสใหม่ให้</p>
  </form>`;
}

function banner() {
  const days = dutyDays();
  const empty = days.reduce((a, d) => a + slotsOf(d.k).filter(x => !x).length, 0);
  let pill;
  if (locked()) pill = `<span class="pill p-locked">เดือนที่ผ่านไปแล้ว ปิดแก้ไขทั้งหมด ดูได้อย่างเดียว</span>`;
  else if (isOpen()) pill = `<span class="pill p-open">เปิดจองอยู่</span>`;
  else pill = `<span class="pill p-draft">ยังไม่เปิดจอง</span><span class="hint">เปิดจอง ${D.opensOn ? thDate(D.opensOn) : ""}</span>`;
  return `<div class="banner">
    <div class="monthnav"><button id="prev" aria-label="เดือนก่อน" ${atMin() ? "disabled title='ดูย้อนหลังได้ 12 เดือน'" : ""}>‹</button><strong>${thMonth(ui.y, ui.m)}</strong><button id="next" aria-label="เดือนถัดไป">›</button></div>
    <div class="row">${pill}<span class="hint">· ช่องว่าง ${empty} จาก ${days.length * 2}</span></div>
  </div>`;
}

function statusPanel() {
  return `<div class="card"><h3>ใครจองไปกี่วันแล้ว</h3>
   <p class="hint" style="margin:0 0 6px">โควตา ${D.quota} วัน/คน/เดือน</p>
   <ul class="plist">${activeStaff().map(p => { const c = countFor(p.id), me = p.id === D.me.id;
     return `<li class="${me ? "me" : ""}"><span>${esc(p.name)}${me ? " (คุณ)" : ""}</span>
     <span class="meter ${c >= D.quota ? "full" : ""}" aria-hidden="true">${Array.from({ length: D.quota }, (_, i) => `<i class="${i < c ? "on" : ""}"></i>`).join("")}</span>
     <span class="c">${c >= D.quota ? `<span class="pill p-locked">ครบแล้ว</span>` : `${c}/${D.quota}`}</span></li>`; }).join("")}</ul></div>`;
}

function dayPanel() {
  const k = ui.sel;
  if (!k || !k.startsWith(monthKey())) return `<div class="card hint">กดตัวเลขวันที่ในปฏิทินเพื่อดูรายละเอียด หรือแจ้งว่าไม่ว่างวันนั้น</div>`;
  const b = slotsOf(k), u = D.unavail[k] || [], ro = locked();
  let who;
  if (isAdmin() && !ro) who = [0, 1].map(i => `<label class="row">คนที่ ${i + 1}<select data-assign="${k}|${i + 1}"><option value="">— ว่าง —</option>${activeStaff().map(p => `<option value="${p.id}" ${p.id === b[i] ? "selected" : ""}>${esc(p.name)} · ${countFor(p.id)}/${D.quota}${u.includes(p.id) ? " · แจ้งไม่ว่าง" : ""}</option>`).join("")}</select></label>`).join("");
  else who = `<div>ผู้ดูแล: ${b.map(x => x ? `<b>${esc(nameOf(x))}</b>` : `<span class="hint">ว่าง</span>`).join(" , ")}</div>`;
  const hol = isAdmin() && !ro && D.holidays[k] ? `<div class="row"><label for="hrn">ชื่อวันหยุด</label><input type="text" id="hrn" value="${esc(D.holidays[k])}" style="flex:1;min-width:8em"><button data-renhol="${k}">บันทึกชื่อ</button><button class="ghost" data-unhol="${k}">ยกเลิกวันหยุด</button></div>` : "";
  return `<div class="card"><h3>${thDay(k)}${D.holidays[k] ? ` · <span style="color:var(--holiday)">${esc(D.holidays[k])}</span>` : ""}</h3>
    <div class="kv">${who}${hol}
    <div>ไม่ว่างวันนี้: ${u.length ? u.map(x => `<span class="chip">${esc(nameOf(x))}</span>`).join("") : "—"} ${!ro ? `<button class="link" data-unavail="${k}">${u.includes(D.me.id) ? "ยกเลิกแจ้งไม่ว่าง" : "ฉันไม่ว่างวันนี้"}</button>` : ""}</div>
    </div></div>`;
}

function notesTable() {
  const ro = locked();
  return `<div class="card" style="padding:0"><div style="padding:12px 16px 4px"><h2 style="margin:0">งานสำคัญวันนี้</h2><p class="hint" style="margin:2px 0 0">ทุกคนพิมพ์เพิ่มได้ ระบบบอกชื่อคนที่ลงข้อมูลให้เอง ลบได้เฉพาะรายการของตัวเอง</p></div>
  <div class="tbl"><table class="notes"><thead><tr><th>วันที่</th><th>ผู้ดูแล</th><th>งานสำคัญ</th>${ro ? "" : "<th>เพิ่มงาน</th>"}</tr></thead><tbody>
  ${dutyDays().map(d => { const b = slotsOf(d.k), ns = D.notes[d.k] || [];
    return `<tr class="${d.pub ? "pubrow" : ""}"><td style="white-space:nowrap"><b>${d.d}</b> <span class="hint">${TH_DS[d.wd]}.</span>${d.pub ? `<div class="hname">${esc(d.pub)}</div>` : ""}</td>
    <td style="white-space:nowrap">${b.map(x => x ? esc(nameOf(x)) : `<span class="hint">ว่าง</span>`).join("<br>")}</td>
    <td>${ns.length ? `<ul class="nl">${ns.map(n => `<li>${esc(n.body)} <span class="by">— ลงโดย ${esc(nameOf(n.user_id))}</span>${!ro && (n.user_id === D.me.id || isAdmin()) ? ` <button class="ghost tiny" data-delnote="${n.id}" aria-label="ลบงานนี้">ลบ</button>` : ""}</li>`).join("")}</ul>` : `<span class="hint">—</span>`}</td>
    ${ro ? "" : `<td><div class="row" style="flex-wrap:nowrap"><input type="text" id="nt-${d.k}" data-ntk="${d.k}" maxlength="500" placeholder="เช่น ช่างเข้าซ่อมแอร์" aria-label="งานสำคัญวันที่ ${d.d}" style="min-width:0;width:12em"><button data-addnote="${d.k}">เพิ่ม</button></div></td>`}</tr>`; }).join("")}
  </tbody></table></div></div>`;
}

function boardView() {
  const first = new Date(ui.y, ui.m, 1).getDay(), last = new Date(ui.y, ui.m + 1, 0).getDate(), ro = locked();
  let g = TH_DS.map((d, i) => `<div class="hd ${i === 0 || i === 6 ? "we" : ""}">${d}</div>`).join("");
  for (let i = 0; i < first; i++) g += `<div class="cell blank"></div>`;
  for (let d = 1; d <= last; d++) {
    const k = keyOf(ui.y, ui.m, d), wd = new Date(ui.y, ui.m, d).getDay();
    if (!isDuty(k, wd)) {
      g += `<div class="cell off"><div class="top"><span class="dn">${d}</span></div>${isAdmin() && !ro ? `<button class="link tiny" data-mkhol="${k}">+ เปิดเป็นวันหยุด</button>` : ""}</div>`;
      continue;
    }
    const b = slotsOf(k), u = D.unavail[k] || [], pub = D.holidays[k], past = k < D.today;
    const iOut = u.includes(D.me.id), mineDay = b.includes(D.me.id);
    const slots = [0, 1].map(i => {
      const v = b[i];
      if (v) { const mine = v === D.me.id, can = mine && canBook() && !past;
        return `<button class="sl ${mine ? "mine" : "taken"}" ${can ? `data-cancel="${k}" title="กดเพื่อยกเลิก"` : "tabindex='-1'"}>${esc(nameOf(v))}</button>`; }
      if (iOut && !ro) return `<button class="sl blocked" disabled>คุณแจ้งไม่ว่าง</button>`;
      const can = canBook() && !past && !mineDay;
      return `<button class="sl empty" data-book="${k}" ${can ? "" : "disabled"} aria-label="จองวันที่ ${d}">${ro || past ? "ว่าง" : "+ ว่าง"}</button>`;
    }).join("");
    g += `<div class="cell duty ${pub ? "pub" : ""} ${ui.sel === k ? "sel" : ""}">
      <div class="top"><button class="dn" data-sel="${k}" aria-label="ดูรายละเอียดวันที่ ${d}">${d}</button><span class="flags">${(D.notes[k] || []).length ? "📌" : ""}${u.length ? ` ไม่ว่าง ${u.length}` : ""}</span></div>
      ${pub ? `<span class="hname">${esc(pub)}</span>` : ""}${slots}</div>`;
  }
  const tail = (7 - ((first + last) % 7)) % 7; for (let i = 0; i < tail; i++) g += `<div class="cell blank"></div>`;
  return `${banner()}
  <div class="legend"><span class="lg-pub">วันหยุดราชการ</span><span class="lg-mine">ช่องที่คุณจอง (กดเพื่อยกเลิก)</span><span class="lg-off">วันทำงานปกติ</span></div>
  <div class="layout"><div style="display:grid;gap:12px;min-width:0"><div class="calwrap"><div class="cal">${g}</div></div>${dayPanel()}</div><aside class="side">${statusPanel()}</aside></div>
  ${notesTable()}`;
}

function summaryView() {
  const days = dutyDays();
  const empty = days.filter(d => slotsOf(d.k).some(x => !x));
  return `${banner()}<div class="card"><h2>สรุป ${thMonth(ui.y, ui.m)}</h2>
   <div class="tbl"><table><thead><tr><th>รายชื่อ</th><th style="text-align:right">จำนวนวัน</th><th>สถานะ</th><th>วันที่ลง</th></tr></thead><tbody>
   ${activeStaff().map(p => { const ds = days.filter(d => slotsOf(d.k).includes(p.id)).map(d => d.d), c = ds.length;
     return `<tr><td>${esc(p.name)}</td><td class="num">${c}</td><td>${c >= D.quota ? `<span class="pill p-locked">ครบแล้ว</span>` : `<span class="pill p-open">ยังเพิ่มได้อีก ${D.quota - c}</span>`}</td><td class="hint">${ds.join(", ") || "—"}</td></tr>`; }).join("")}
   </tbody></table></div></div>
   <div class="card"><h3>วันที่ยังขาดคน (${empty.length} วัน)</h3>
   <p class="hint">${empty.length ? empty.map(d => `${d.d} ${TH_M[ui.m]} ขาด ${slotsOf(d.k).filter(x => !x).length}`).join(" · ") : "ครบทุกช่องแล้ว"}</p></div>`;
}

function adminView() {
  const ro = locked();
  const hol = Object.entries(D.holidays).sort();
  return `${banner()}
  <div class="grid2">
  <div class="card"><h2>วันเปิดจองเดือนนี้</h2>
    ${ro ? `<p class="hint">เดือนที่ผ่านไปแล้ว แก้ไขไม่ได้</p>` : `
    <div class="row"><label for="opens">เปิดจอง</label><input type="date" id="opens" value="${D.opensOn || ""}"><button id="saveOpens">บันทึก</button><button class="ghost" id="resetOpens">กลับเป็นวันที่ 25</button></div>
    <p class="hint">ปกติระบบเปิดให้จองเดือนถัดไปเองทุกวันที่ 25 ของเดือนก่อน เปลี่ยนวันได้ถ้ามีเหตุพิเศษ เปิดแล้วไม่มีปิดจอง</p>`}
  </div>
  <div class="card"><h2>โควตา</h2>
    <div class="row"><label for="quota">ลงเวรได้สูงสุด</label><input type="number" id="quota" min="1" max="31" value="${D.quota}" style="width:5em"><span>วัน/คน/เดือน</span><button id="saveQuota">บันทึก</button></div>
  </div>
  <div class="card"><h2>วันหยุดราชการเดือนนี้</h2>
    <p class="hint">เสาร์-อาทิตย์ระบบใส่ให้เอง ที่นี่ใช้เพิ่มวันหยุดนักขัตฤกษ์ วันชดเชย หรือวันหยุดพิเศษ (หรือกด "+ เปิดเป็นวันหยุด" ในปฏิทินก็ได้)</p>
    <table><tbody>${hol.map(([k, n]) => `<tr><td>${thDate(k)}</td><td>${esc(n)}</td><td>${ro ? "" : `<button class="ghost" data-unhol="${k}">ลบ</button>`}</td></tr>`).join("") || `<tr><td class="hint">ยังไม่มี</td></tr>`}</tbody></table>
    ${ro ? "" : `<div class="row" style="margin-top:8px"><input type="date" id="hd" aria-label="วันที่"><input type="text" id="hn" placeholder="ชื่อวันหยุด" aria-label="ชื่อวันหยุด" style="flex:1;min-width:8em"><button class="primary" id="addhol">เพิ่ม</button></div>`}
  </div>
  <div class="card"><h2>รายชื่อผู้ลงเวร (${activeStaff().length})</h2>
    <p class="hint">เรียงตามลำดับอาวุโส คนที่ลืมรหัสผ่าน พิมพ์รหัสใหม่ในช่องข้างชื่อแล้วกด "ตั้งรหัส" แล้วบอกรหัสใหม่กับเจ้าตัว</p>
    <div class="tbl"><table><tbody>${activeStaff().map((p, i) => `<tr><td class="num" style="width:2em">${i + 1}</td><td>${esc(p.name)}${p.is_admin ? ` <span class="pill p-locked">ผู้ดูแล</span>` : ""}</td>
      <td style="text-align:right;white-space:nowrap"><input type="text" id="np-${p.id}" placeholder="รหัสใหม่" aria-label="รหัสใหม่ของ ${esc(p.name)}" autocomplete="off" style="width:7em"> <button data-setpw="${p.id}">ตั้งรหัส</button>${p.is_admin ? "" : ` <button class="ghost" data-deact="${p.id}">เอาออก</button>`}</td></tr>`).join("")}</tbody></table></div>
    <div class="row" style="margin-top:8px"><input type="text" id="sn" placeholder="ชื่อ" aria-label="ชื่อคนใหม่" style="flex:1;min-width:6em"><input type="text" id="sp" placeholder="รหัสผ่านเริ่มต้น" aria-label="รหัสผ่านเริ่มต้น" style="width:9em"><button class="primary" id="addstaff">เพิ่มคน</button></div>
    <div id="deactConfirm"></div>
  </div></div>`;
}

function profileView() {
  return `<form class="card login" id="profileForm" style="margin:8px auto">
    <h2>แก้ไขชื่อและรหัสผ่าน</h2>
    <label for="pn">ชื่อ (ใช้เป็นชื่อผู้ใช้ตอนเข้าระบบด้วย)<input type="text" id="pn" value="${esc(D.me.name)}" required></label>
    <label for="po">รหัสผ่านปัจจุบัน<input type="password" id="po" autocomplete="current-password" required></label>
    <label for="p1">รหัสผ่านใหม่ (อย่างน้อย 6 ตัว เว้นว่างถ้าไม่เปลี่ยน)<input type="password" id="p1" autocomplete="new-password"></label>
    <label for="p2">ยืนยันรหัสผ่านใหม่<input type="password" id="p2" autocomplete="new-password"></label>
    <p class="err" id="perr" hidden></p>
    <div class="row"><button class="primary" type="submit">บันทึก</button><button type="button" data-tab="board">กลับไปปฏิทิน</button></div>
    <p class="hint" style="margin:0">ลืมรหัสผ่านปัจจุบัน? แจ้งผู้ดูแลระบบ</p>
  </form>`;
}

function render() {
  const ub = document.getElementById("userbox"), nav = document.getElementById("tabs"), main = document.getElementById("main");
  if (!D.me) { ub.innerHTML = ""; nav.hidden = true; main.innerHTML = loginView(); return; }
  nav.hidden = false;
  ub.innerHTML = `<span class="avatar" aria-hidden="true">${esc(D.me.name.charAt(0))}</span><span class="nm">${esc(D.me.name)}<span class="rl">${isAdmin() ? "ผู้ดูแลระบบ" : "เจ้าหน้าที่"} · จองแล้ว ${countFor(D.me.id)}/${D.quota} วัน</span></span><button id="profile">แก้ไขชื่อ/รหัสผ่าน</button><button class="ghost" id="logout">ออกจากระบบ</button>`;
  document.getElementById("tabAdmin").hidden = !isAdmin();
  if (!isAdmin() && ui.tab === "admin") ui.tab = "board";
  document.querySelectorAll("#tabs button").forEach(b => b.setAttribute("aria-selected", b.dataset.tab === ui.tab));
  main.innerHTML = { board: boardView, summary: summaryView, admin: adminView, profile: profileView }[ui.tab]();
}

// ---------- เริ่มต้น / ล็อกอิน ----------
async function enter(session) {
  const uid = session.user.id;
  D.today = await rpc("today_bkk");
  const [y, m] = D.today.split("-").map(Number);
  ui.y = y; ui.m = m - 1; ui.tab = "board"; ui.sel = null;
  D.me = { id: uid };
  await loadMonth();
  if (!D.me.name || !D.me.active) { await sb.auth.signOut(); D.me = null; throw new Error("บัญชีนี้ใช้งานไม่ได้ ติดต่อผู้ดูแลระบบ"); }
  render();
}

async function boot() {
  const main = document.getElementById("main");
  if (!cfg.SUPABASE_URL || /xxxx/.test(cfg.SUPABASE_URL)) {
    main.innerHTML = `<div class="card login"><h2>ยังไม่ได้ตั้งค่า</h2><p>แก้ไฟล์ <code>config.js</code> ใส่ SUPABASE_URL และ SUPABASE_ANON_KEY ก่อน (ดูคู่มือขั้นตอนที่ 4)</p></div>`;
    return;
  }
  main.innerHTML = `<p class="hint">กำลังโหลด…</p>`;
  try {
    const { data } = await sb.auth.getSession();
    if (data.session) await enter(data.session); else render();
  } catch (e) { D.me = null; render(); toast(errMsg(e), true); }
}

document.addEventListener("submit", async e => {
  e.preventDefault();
  if (e.target.id === "loginForm") {
    const name = document.getElementById("lu").value.trim(), pw = document.getElementById("lp").value, er = document.getElementById("lerr");
    const fail = m => { er.textContent = m; er.hidden = false; };
    try {
      const email = await rpc("login_email", { p_name: name });
      if (!email) return fail("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง");
      const { data, error } = await sb.auth.signInWithPassword({ email, password: pw });
      if (error) return fail(errMsg(error));
      await enter(data.session);
    } catch (err) { fail(errMsg(err)); }
  }
  if (e.target.id === "profileForm") {
    const er = document.getElementById("perr"), fail = m => { er.textContent = m; er.hidden = false; };
    const n = document.getElementById("pn").value.trim(), po = document.getElementById("po").value,
          p1 = document.getElementById("p1").value, p2 = document.getElementById("p2").value;
    if (p1 || p2) { if (p1 !== p2) return fail("รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน"); if (p1.length < 6) return fail("รหัสผ่านใหม่ต้องยาวอย่างน้อย 6 ตัว"); }
    try {
      const email = await rpc("login_email", { p_name: D.me.name });
      const chk = await sb.auth.signInWithPassword({ email, password: po });
      if (chk.error) return fail("รหัสผ่านปัจจุบันไม่ถูกต้อง");
      if (n !== D.me.name) await rpc("update_my_name", { p_name: n });
      if (p1) { const { error } = await sb.auth.updateUser({ password: p1 }); if (error) throw error; }
      ui.tab = "board"; await act(async () => {}, "บันทึกแล้ว");
    } catch (err) { fail(errMsg(err)); }
  }
});

document.addEventListener("click", e => {
  const t = e.target.closest("button"); if (!t || ui.busy) return; const ds = t.dataset;
  if (t.id === "logout") { sb.auth.signOut().finally(() => { D.me = null; render(); }); }
  else if (t.id === "profile") { ui.tab = "profile"; render(); }
  else if (ds.tab) { ui.tab = ds.tab; render(); }
  else if (t.id === "prev") { if (atMin()) return; ui.m--; if (ui.m < 0) { ui.m = 11; ui.y--; } ui.sel = null; act(async () => {}); }
  else if (t.id === "next") { ui.m++; if (ui.m > 11) { ui.m = 0; ui.y++; } ui.sel = null; act(async () => {}); }
  else if (ds.sel) { ui.sel = ds.sel; render(); }
  else if (ds.book) { ui.sel = ds.book; act(() => rpc("book_day", { p_day: ds.book }), `จอง ${thDate(ds.book)} แล้ว`); }
  else if (ds.cancel) act(() => rpc("cancel_day", { p_day: ds.cancel }), `ยกเลิก ${thDate(ds.cancel)} แล้ว`);
  else if (ds.unavail) act(async () => { const on = await rpc("toggle_unavailable", { p_day: ds.unavail }); toast(on ? "แจ้งว่าไม่ว่างวันนี้แล้ว" : "ยกเลิกการแจ้งไม่ว่างแล้ว"); });
  else if (ds.addnote) addNote(ds.addnote);
  else if (ds.delnote) act(() => rpc("delete_note", { p_id: Number(ds.delnote) }), "ลบแล้ว");
  else if (ds.mkhol) { ui.sel = ds.mkhol; act(() => rpc("admin_set_holiday", { p_day: ds.mkhol, p_name: "วันหยุดพิเศษ" }), `เปิด ${thDate(ds.mkhol)} เป็นวันหยุดแล้ว ตั้งชื่อได้ด้านล่างปฏิทิน`); }
  else if (ds.renhol) act(() => rpc("admin_set_holiday", { p_day: ds.renhol, p_name: document.getElementById("hrn").value }), "บันทึกชื่อวันหยุดแล้ว");
  else if (ds.unhol) { const k = ds.unhol; ui.sel = null; act(async () => { const n = await rpc("admin_remove_holiday", { p_day: k }); toast(n ? `ยกเลิกวันหยุดแล้ว การจอง ${n} ช่องของวันนั้นถูกลบด้วย` : "ยกเลิกวันหยุดแล้ว"); }); }
  else if (t.id === "addhol") { const d = document.getElementById("hd").value, n = document.getElementById("hn").value.trim(); if (!d || !n) return toast("ใส่ทั้งวันที่และชื่อวันหยุด", true); act(() => rpc("admin_set_holiday", { p_day: d, p_name: n }), "เพิ่มวันหยุดแล้ว"); }
  else if (t.id === "saveOpens") { const v = document.getElementById("opens").value; if (!v) return; act(() => rpc("admin_set_open_date", { p_month: keyOf(ui.y, ui.m, 1), p_opens: v }), "บันทึกวันเปิดจองแล้ว"); }
  else if (t.id === "resetOpens") act(() => rpc("admin_set_open_date", { p_month: keyOf(ui.y, ui.m, 1), p_opens: null }), "กลับเป็นวันที่ 25 แล้ว");
  else if (t.id === "saveQuota") { const v = Number(document.getElementById("quota").value); act(() => rpc("admin_set_quota", { p_quota: v }), "บันทึกโควตาแล้ว"); }
  else if (ds.setpw) { const inp = document.getElementById("np-" + ds.setpw), v = inp.value.trim(); if (v.length < 4) return toast("รหัสผ่านต้องยาวอย่างน้อย 4 ตัว", true);
    act(() => rpc("admin_set_password", { p_user: ds.setpw, p_password: v }), `ตั้งรหัสใหม่ของ ${nameOf(ds.setpw)} แล้ว`); }
  else if (t.id === "addstaff") { const n = document.getElementById("sn").value.trim(), p = document.getElementById("sp").value.trim(); if (!n || p.length < 4) return toast("ใส่ชื่อ และรหัสผ่านอย่างน้อย 4 ตัว", true);
    act(() => rpc("admin_add_staff", { p_name: n, p_password: p }), `เพิ่ม ${n} แล้ว`); }
  else if (ds.deact) { document.getElementById("deactConfirm").innerHTML = `<div class="confirm">เอา <b>${esc(nameOf(ds.deact))}</b> ออกจากระบบ? เวรที่จองไว้ตั้งแต่วันนี้จะถูกยกเลิก ประวัติเดือนก่อนยังอยู่ <button class="primary" data-deactok="${ds.deact}">ยืนยัน</button> <button data-deactno="1">ไม่ใช่</button></div>`; }
  else if (ds.deactok) act(() => rpc("admin_deactivate_staff", { p_user: ds.deactok }), "เอาออกแล้ว");
  else if (ds.deactno) document.getElementById("deactConfirm").innerHTML = "";
});

document.addEventListener("change", e => {
  const t = e.target;
  if (t.dataset.assign) { const [k, s] = t.dataset.assign.split("|"); act(() => rpc("admin_assign", { p_day: k, p_slot: Number(s), p_user: t.value || null }), "บันทึกแล้ว"); }
});
function addNote(k) { const inp = document.getElementById("nt-" + k), v = inp.value.trim(); if (!v) return toast("พิมพ์งานสำคัญก่อนกดเพิ่ม", true); act(() => rpc("add_note", { p_day: k, p_body: v }), "เพิ่มงานสำคัญแล้ว"); }
document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.dataset && e.target.dataset.ntk) addNote(e.target.dataset.ntk); });

// ดึงข้อมูลใหม่ทุก 1 นาที และเมื่อกลับมาที่หน้าเว็บ (ไม่ทำตอนกำลังพิมพ์)
async function refresh() {
  if (!D.me || ui.busy || ui.tab === "profile") return;
  const a = document.activeElement; if (a && (a.tagName === "INPUT" || a.tagName === "SELECT")) return;
  try { await loadMonth(); render(); } catch (e) { /* เงียบไว้ รอบหน้าลองใหม่ */ }
}
setInterval(refresh, 60000);
window.addEventListener("focus", refresh);
sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT" && D.me) { D.me = null; render(); } });

boot();
