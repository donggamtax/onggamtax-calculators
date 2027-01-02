// 동감 세무회계 식당리스트 서버 (구글 Apps Script)
// ── 식당리스트 (taxdg.com/staff/) ─────────────────────────────────────────────
// 직원 전용 페이지(taxdg.com/staff/)의 '식당리스트' 메뉴가 쓴다. 직원 전용 로그인에서 받은 접속 토큰을 여기서도 확인하므로 로그인한 직원만 보고 적을 수 있다.
// 확인은 기존 직원 전용 스크립트에 토큰을 보내 물어보는 방식이라, 비밀 값을 옮겨 적을 필요가 없다.
//  - 삭제는 시트에서 지우지 않고 '삭제' 칸에 표시만 한다. 그 칸을 비우면 되살아난다.
//  - 바꾼 내용은 '식당기록' 탭에 이전 값과 함께 남는다.
//  - 한 시간에 바꿀 수 있는 횟수와 하루에 올릴 수 있는 사진 수에 한도가 있다.
// 직원 전용 페이지의 기존 스크립트·시트와는 따로 쓴다. 새 구글 시트에 붙여 넣는 독립 스크립트이며 설치 방법은 README.md.
// 직원 명단은 이 시트의 '직원' 탭 A열에 적는다(한 칸에 한 명, 적은 순서대로 보인다). 명단에서 빠진 직원의 별점은 시트에는 남고 화면과 평균에서는 빠진다.
const EAT_SHEET = "식당", EAT_HEAD = ["id", "식당", "음식종류", "가격대", "사진ID", "거래처", "등록일시", "수정일시", "삭제"];
const EAT_RSHEET = "식당별점", EAT_RHEAD = ["식당id", "직원", "별점", "평", "수정일시"];
const EAT_LSHEET = "식당기록", EAT_LHEAD = ["일시", "내용", "직원", "식당", "이전 값", "새 값"];
const EAT_KINDS = ["한식", "고기", "중식", "일식", "양식", "분식", "아시안", "카페", "기타"];
const EAT_PSHEET = "직원", EAT_PHEAD = ["이름"];
const TZ = "Asia/Seoul";
const EAT_MAX = 500, EAT_HOUR = 200, EAT_PHOTO_DAY = 40;

// 처음 한 번: 편집기에서 이 함수를 골라 실행하면 권한 승인 창이 뜨고 탭이 만들어진다
function eatSetup() {
  eatSheet(EAT_PSHEET, EAT_PHEAD); eatSheet(EAT_SHEET, EAT_HEAD); eatSheet(EAT_RSHEET, EAT_RHEAD); eatSheet(EAT_LSHEET, EAT_LHEAD);
  eatFolder();
  Logger.log("준비 완료. '직원' 탭에 적힌 사람: " + eatPeople().length + "명");
}

function doGet() { return eatOut({ ok: true }); }
function doPost(e) {
  let req = {};
  try { req = JSON.parse((e && e.postData && e.postData.contents) || "{}") || {}; } catch (err) {}
  try { return eatOut(eatRoute(String(req.action || ""), req)); }
  catch (err) {
    if (!err.publicMessage) console.error(String(req.action || "") + ": " + (err && err.stack || err)); // 실행 로그에 원인을 남긴다
    return eatOut({ error: err.publicMessage || "처리 중 오류가 났습니다. 잠시 후 다시 시도하세요.", status: err.status || 500 });
  }
}
function eatOut(data) { return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON); }
function fail(msg, status) { const e = new Error(msg); e.publicMessage = msg; e.status = status || 400; return e; }
function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return fn(); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}
function eatSheet(name, head) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw fail("이 스크립트는 구글 시트의 확장 프로그램 → Apps Script에서 만들어야 합니다.", 503);
  let sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(head); sh.setFrozenRows(1); }
  return sh;
}

// 직원 전용 웹 앱 주소(staff/config.js의 STAFF_API와 같은 값)
const STAFF_URL = "https://script.google.com/macros/s/AKfycbwdn6FikYvbfJa82OQpGl18Q3dFzsw9qo96qkyzip37mnlLD3JqGsE40_mhygP9eHfjJw/exec";
// 토큰 모양은 만료시각.직원이름(URL 인코딩).서명. 서명은 기존 스크립트만 확인할 수 있으므로 그쪽이 받아 준 토큰의 이름만 믿는다.
// 한 번 확인한 토큰은 10분 동안 다시 묻지 않는다(퇴사자로 빠진 사람도 늦어도 10분 안에 막힌다).
function eatWho(token) {
  const a = String(token || "").split(".");
  if (a.length !== 3 || a.join(".").length > 400 || !(Number(a[0]) > Date.now())) return "";
  let name = "";
  try { name = decodeURIComponent(a[1]); } catch (e) { return ""; }
  const c = CacheService.getScriptCache(), key = "eat_t_" + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, a.join("."), Utilities.Charset.UTF_8));
  if (c.get(key) === "1") return name;
  let r = null;
  try {
    r = JSON.parse(UrlFetchApp.fetch(STAFF_URL, { method: "post", contentType: "text/plain;charset=utf-8", payload: JSON.stringify({ action: "config", token: a.join(".") }), muteHttpExceptions: true }).getContentText());
  } catch (e) { console.error("login check: " + e); throw fail("로그인을 확인하지 못했습니다. 잠시 후 다시 해 주세요.", 503); }
  if (r && r.status === 401) return "";
  if (!r || r.error || !Array.isArray(r.people)) throw fail("로그인을 확인하지 못했습니다. 잠시 후 다시 해 주세요.", 503);
  c.put(key, "1", 600);
  return name;
}

function eatRoute(action, req) {
  const who = eatWho(req.token);
  if (!who) throw fail("다시 로그인해 주세요.", 401);
  if (eatPeople().indexOf(who) < 0) throw fail("식당리스트 시트의 '직원' 탭에 " + who + " 이름이 없습니다. 탭에 이름을 적은 뒤 새로고침해 주세요.", 403);
  switch (action) {
    case "eat.list": return eatList(who);
    case "eat.rate": return eatRate(req, who);
    case "eat.save": return eatSave(req, who);
    case "eat.delete": return eatDelete(req, who);
  }
  throw fail("없는 요청입니다.", 404);
}

function eatPeople() {
  return eatRows(EAT_PSHEET, EAT_PHEAD).map(r => eatText(r[0]).trim()).filter((n, i, a) => n && a.indexOf(n) === i);
}
function eatCell(v) { return /^[=+\-@']/.test(v) ? "'" + v : v; }
function eatText(v) { return String(v == null ? "" : v).replace(/^'(?=[=+\-@'])/, ""); }
function eatIn(v, n) { return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n); }
function eatRows(name, head) {
  const sh = eatSheet(name, head), last = sh.getLastRow();
  return last < 2 ? [] : sh.getRange(2, 1, last - 1, head.length).getValues();
}
// "1/2" 같은 글자가 날짜로 바뀌지 않게 글자 서식으로 적는다
function eatPut(name, head, row, vals) {
  const sh = eatSheet(name, head);
  sh.getRange(row || sh.getLastRow() + 1, 1, 1, head.length).setNumberFormat("@").setValues([vals.map(v => eatCell(String(v)))]);
}
function eatLog(what, who, shop, before, after) {
  eatPut(EAT_LSHEET, EAT_LHEAD, 0, [Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd HH:mm:ss"), what, who, shop, before, after]);
}
function eatLimit(key, max, sec, msg) {
  const c = CacheService.getScriptCache(), n = Number(c.get(key) || 0);
  if (n >= max) throw fail(msg, 429);
  c.put(key, String(n + 1), sec);
}
function eatCount() {
  eatLimit("eat_h_" + Utilities.formatDate(new Date(), TZ, "yyyyMMddHH"), EAT_HOUR, 3700, "잠시 저장이 너무 많습니다. 조금 뒤에 다시 해 주세요.");
}

function eatList(who) {
  const people = eatPeople(), rates = {};
  eatRows(EAT_RSHEET, EAT_RHEAD).forEach(r => {
    const id = String(r[0]), who = eatText(r[1]), s = Number(r[2]);
    if (people.indexOf(who) >= 0 && s >= 0.5 && s <= 5) (rates[id] = rates[id] || {})[who] = { s: s, t: eatText(r[3]) };
  });
  return {
    people: people, me: who,
    items: eatRows(EAT_SHEET, EAT_HEAD).filter(r => r[0] && !String(r[8])).map(r => ({
      id: String(r[0]), name: eatText(r[1]), kind: String(r[2]), price: eatPrice(r[3]),
      photo: String(r[4] || ""), client: !!String(r[5]), rates: rates[String(r[0])] || {},
    })),
  };
}
// 가격대는 만원 단위 숫자(1.1 = 11,000원). 비었거나 숫자가 아니면 null
function eatPrice(v) {
  const s = String(v == null ? "" : v).trim(), n = Number(s);
  return s && n > 0 && n <= 100 ? Math.round(n * 100) / 100 : null;
}
function eatFind(id) {
  const rows = eatRows(EAT_SHEET, EAT_HEAD);
  for (let i = 0; i < rows.length; i++) if (String(rows[i][0]) === String(id || "") && !String(rows[i][8])) return { row: i + 2, v: rows[i] };
  throw fail("이미 지워진 식당입니다. 새로고침해 주세요.", 404);
}

// s가 0이면 그 사람의 별점과 평을 지운다
function eatRate(req, who) {
  const s = Number(req.s), t = eatIn(req.t, 60);
  if (!(s >= 0 && s <= 5 && s * 2 === Math.floor(s * 2))) throw fail("별점이 올바르지 않습니다.");
  return withLock(() => {
    const shop = eatFind(req.id), rows = eatRows(EAT_RSHEET, EAT_RHEAD);
    eatCount();
    let at = 0, before = "";
    rows.forEach((r, i) => { if (String(r[0]) === String(req.id) && eatText(r[1]) === who) { at = i + 2; before = Number(r[2]) ? r[2] + " " + eatText(r[3]) : ""; } });
    if (s || at) {
      eatPut(EAT_RSHEET, EAT_RHEAD, at, [String(req.id), who, s || "", s ? t : "", new Date().toISOString()]);
      eatLog(s ? "별점" : "별점 지움", who, eatText(shop.v[1]), before, s ? s + " " + t : "");
    }
    return eatList(who);
  });
}

// photo: 보내지 않으면 그대로, ""이면 빼기, data:image/jpeg;base64,… 이면 새 사진
function eatSave(req, who) {
  const name = eatIn(req.name, 40), kind = String(req.kind || ""), price = eatPrice(req.price);
  if (!name) throw fail("식당 이름을 적어 주세요.");
  if (kind && EAT_KINDS.indexOf(kind) < 0) throw fail("음식 종류가 올바르지 않습니다.");
  if (price === null && String(req.price == null ? "" : req.price).trim()) throw fail("가격은 1.1처럼 만원 단위 숫자로 적어 주세요.");
  const key = s => s.replace(/\s/g, "");
  return withLock(() => {
    const cur = req.id ? eatFind(req.id) : null, live = eatRows(EAT_SHEET, EAT_HEAD).filter(r => r[0] && !String(r[8]));
    if (live.some(r => (!cur || String(r[0]) !== String(req.id)) && key(eatText(r[1])) === key(name))) throw fail("이미 목록에 있는 식당입니다.");
    if (!cur && live.length >= EAT_MAX) throw fail("식당이 너무 많습니다.");
    eatCount();
    const photo = req.photo === undefined ? (cur ? String(cur.v[4] || "") : "") : req.photo ? eatPhoto(req.photo) : "";
    const client = (req.client === undefined ? cur && String(cur.v[5]) : req.client) ? "O" : "";
    const now = new Date().toISOString(), id = cur ? String(req.id) : "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    eatPut(EAT_SHEET, EAT_HEAD, cur ? cur.row : 0, [id, name, kind, price === null ? "" : price, photo, client, cur ? String(cur.v[6]) : now, cur ? now : "", ""]);
    eatLog(cur ? "식당 고침" : "식당 추가", who, name, cur ? cur.v.slice(1, 6).map(eatText).join(" / ") : "", [name, kind, price === null ? "" : price, photo, client].join(" / "));
    return eatList(who);
  });
}
function eatDelete(req, who) {
  return withLock(() => {
    const cur = eatFind(req.id);
    eatCount();
    eatSheet(EAT_SHEET, EAT_HEAD).getRange(cur.row, 9).setValue("삭제 " + Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd HH:mm"));
    eatLog("식당 삭제", who, eatText(cur.v[1]), "", "되살리려면 '식당' 탭의 삭제 칸을 비우세요");
    return eatList(who);
  });
}

// 사진은 드라이브의 '동감_식당사진' 폴더에 링크 공유로 저장한다(화면에서 바로 보이도록). 빼거나 바꿔도 폴더에는 남는다.
function eatPhoto(data) {
  const m = String(data).match(/^data:image\/jpeg;base64,([A-Za-z0-9+\/=]+)$/);
  if (!m || m[1].length > 1400000) throw fail("사진을 저장할 수 없습니다. 다른 사진으로 해 주세요.");
  const bytes = Utilities.base64Decode(m[1]);
  if ((bytes[0] & 255) !== 255 || (bytes[1] & 255) !== 216) throw fail("사진 파일이 올바르지 않습니다.");
  eatLimit("eat_p_" + Utilities.formatDate(new Date(), TZ, "yyyyMMdd"), EAT_PHOTO_DAY, 21600, "오늘은 사진을 더 올릴 수 없습니다. 사진 없이 저장해 주세요.");
  const file = eatFolder().createFile(Utilities.newBlob(bytes, "image/jpeg", "eat-" + Date.now() + ".jpg"));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file.getId();
}
function eatFolder() {
  const sp = PropertiesService.getScriptProperties(), id = sp.getProperty("EAT_FOLDER");
  let f = null;
  if (id) { try { f = DriveApp.getFolderById(id); } catch (e) {} }
  if (!f) { f = DriveApp.createFolder("동감_식당사진"); sp.setProperty("EAT_FOLDER", f.getId()); }
  return f;
}
