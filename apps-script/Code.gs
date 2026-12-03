// 동감 세무회계 직원 전용 서버 (구글 Apps Script, 무료)
// - 직원 이름 + 비밀번호 확인 후 12시간짜리 접속 토큰 발급 (토큰에 이름이 들어 있어 저장 기록에 남는다)
// - 업체별 기장 자료는 이 스크립트가 붙어 있는 구글 시트의 "업체", "업체자료", "수정이력" 탭에 저장
// - 안내문 템플릿·공지는 같은 시트의 탭에 저장 (BOARDS). 휴가 신청은 기존 구글 폼으로 연결 (LEAVE_FORM_URL)
//
// 스크립트 속성(프로젝트 설정 → 스크립트 속성)에 넣을 값:
//   SESSION_SECRET  아무 긴 문자열(30자 이상)
//   STAFF_PASSWORD  모두가 같이 쓰는 비밀번호 (STAFF_USERS가 없을 때만 쓰임)
//   STAFF_USERS     직원별 비밀번호. 한 줄에 "이름:비밀번호" (예: 홍길동:abc123). 직원마다 서로 다른 비밀번호여야 한다.
//                  로그인 화면에는 이름 칸이 없다: 비밀번호만 입력하면 그 비밀번호의 주인으로 들어간다.
// 이 파일에는 비밀 값을 적지 마세요.

const TOKEN_HOURS = 12;
// 직원 이름은 이 파일(공개 저장소)에 적지 않는다. 스크립트 속성 STAFF_USERS의 이름들이 곧 직원 명단이며, 요청마다 route()에서 채운다.
let PEOPLE = [];
const TZ = "Asia/Seoul";

// ── 입구 ─────────────────────────────────────────────────────

function doGet() {
  return out({ ok: true }); // 직원 수 등 내부 정보는 알려주지 않는다
}

// 화면은 모든 요청을 text/plain POST 한 번으로 보낸다 (브라우저 사전 확인 요청을 피하려고)
function doPost(e) {
  let req = {};
  try { req = JSON.parse((e && e.postData && e.postData.contents) || "{}"); } catch (err) {}
  try {
    return out(route(req));
  } catch (err) {
    if (!err.publicMessage) { try { console.error(String(req.action || "") + ": " + (err && err.stack || err)); } catch (e2) {} } // 실행 로그에 원인을 남긴다
    return out({ error: err.publicMessage || "처리 중 오류가 났습니다. 잠시 후 다시 시도하세요.", status: err.status || 500 });
  }
}

// "이름:비밀번호" 줄 → { 이름: 비밀번호 }
function parseUsers(text) {
  const users = {};
  String(text || "").split(/\r?\n|,/).forEach(line => {
    const i = line.indexOf(":");
    if (i > 0) { const n = line.slice(0, i).trim(), pw = line.slice(i + 1).trim(); if (n && pw) users[n] = pw; }
  });
  return users;
}

function route(req) {
  const p = props();
  PEOPLE = Object.keys(parseUsers(p.STAFF_USERS));
  const action = String(req.action || "");
  if (action === "login") {
    if (!p.SESSION_SECRET) throw fail("서버 비밀번호가 아직 설정되지 않았습니다.", 503);
    const pw = typeof req.password === "string" ? req.password : "";
    const found = pw ? pwMatches(pw, p) : [];
    if (found.length !== 1) {
      loginDelay();
      if (found.length > 1) throw fail("같은 비밀번호를 쓰는 직원이 있어 구분할 수 없습니다. 관리자에게 문의하세요.", 409);
      throw fail("비밀번호가 맞지 않습니다.", 401);
    }
    const who = found[0];
    return { token: signToken(p.SESSION_SECRET, who), hours: TOKEN_HOURS, user: who, people: PEOPLE };
  }
  if (action === "guide.list") return guideList(req, p); // 고객용 비밀 링크: 로그인 없이 키만 맞으면 공개 글만 내려준다
  const session = checkToken(req.token, p.SESSION_SECRET);
  if (!session) throw fail("다시 로그인해 주세요.", 401);
  const who = session.user;

  switch (action) {
    case "config": return staffConfig(p);
    case "password.change": return passwordChange(req, who, p);
    case "board.list": return boardList(req);
    case "board.save": return boardSave(req, who);
    case "board.delete": return boardDelete(req);
    case "guide.upload": return guideUpload(req, who);
    case "attach.put": return attachPut(req, who);
    case "attach.get": return attachGet(req);
    case "attach.del": return attachDel(req);
    case "progress.lists": return progressLists(who);
    case "progress.listSave": return progressListSave(req);
    case "progress.cols": return progressCols(req);
    case "progress.notes": return progressNotes(req);
    case "progress.listDelete": return progressListDelete(req, who);
    case "progress.get": return progressGet(req, who);
    case "progress.save": return progressSave(req, who);
    case "progress.add": return progressAdd(req);
    case "progress.remove": return progressRemove(req);
    case "progress.import": return progressImport(req, who);
    case "progress.sync": return progressSync(req, who);
    case "wh.months": return whMonths(who);
    case "wh.get": return whGet(req);
    case "wh.create": return whCreate(req);
    case "wh.bulk": return whBulk(req, who);
    case "wh.remove": return whRemove(req);
    case "wh.cols": return whCols(req);
    case "wh.notes": return whNotes(req);
    case "wh.delete": return whDelete(req, who);
    case "leave.status": return leaveStatus(p);
    case "clients.load": return clientsLoad(req, who);
    case "template.save": return templateSave(req, who);
    case "clients.get": return clientsGet(req);
    case "clients.getMany": return clientsGetMany(req);
    case "clients.save": return clientsSave(req, who);
    case "clients.add": return clientsAdd(req, who);
    case "clients.import": return clientsImport(req, who);
    case "clients.setRep": return clientsSetRep(req, who);
    case "clients.setName": return clientsSetName(req, who);
    case "clients.delete": return clientsDelete(req, who);
    case "auto.load": return autoLoad(who);
    case "auto.ruleSave": return autoRuleSave(req, who);
    case "auto.ruleDelete": return autoRuleDelete(req, who);
    case "auto.coSave": return autoCoSave(req, who);
    case "auto.history": return autoHistory(req);
    case "auto.jobAdd": return autoJobAdd(req, who);
    case "auto.jobRemove": return autoJobRemove(req, who);
    case "auto.jobNext": return autoJobNext(req, who);
    case "auto.jobGet": return autoJobGet(req);
    case "auto.jobDone": return autoJobDone(req, who);
    case "auto.import": return autoImport(req, who);
  }
  throw fail("없는 요청입니다.", 404);
}

function out(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
function props() { return PropertiesService.getScriptProperties().getProperties(); }
function fail(msg, status) { const e = new Error(msg); e.publicMessage = msg; e.status = status || 400; return e; }
function iso(v) { return v instanceof Date ? v.toISOString() : String(v || ""); }

// ── 시트 공통 ────────────────────────────────────────────────

function findRow(sh, id) {
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) return i + 2;
  return 0;
}
function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return fn(); } finally { lock.releaseLock(); }
}


// ── 게시판: 자주 묻는 질문·안내문 템플릿·공지·휴가 신청 (구글 시트 탭) ──────────

const BOARDS = {
  tpl: { sheet: "안내문템플릿", fields: [["category", "분류", 40], ["title", "제목", 200], ["body", "내용", 8000], ["author", "작성자", 20]] },
  guide: { sheet: "고객안내", fields: [["category", "분류", 20], ["title", "제목", 200], ["body", "내용", 20000], ["pub", "공개", 5], ["order", "순서", 6], ["pinned", "필독", 5], ["author", "작성자", 20]] },
  notice: { sheet: "공지매뉴얼", fields: [["type", "종류", 10], ["title", "제목", 200], ["body", "내용", 20000], ["pinned", "상단고정", 5], ["author", "작성자", 20]] },
};
// 로그인한 직원에게만 주는 설정. 휴가 신청 폼 주소는 공개 저장소에 두지 않고 스크립트 속성(LEAVE_FORM_URL)에 둔다.
function leaveSheetId(p) {
  const raw = String(p.LEAVE_SHEET_ID || "").trim(), m = raw.match(/\/d\/([A-Za-z0-9_-]+)/), id = m ? m[1] : raw;
  return /^[A-Za-z0-9_-]{20,}$/.test(id) ? id : "";
}
function staffConfig(p) {
  const u = String(p.LEAVE_FORM_URL || "").trim(), sid = leaveSheetId(p);
  return {
    guideKey: guideKeyOf(p), // 고객용 링크 주소 끝에 붙는 비밀 키(스크립트 속성 GUIDE_KEY)
    people: PEOPLE, // 직원 명단은 로그인한 사람에게만 알려준다(공개 소스에는 없음)
    leaveFormUrl: /^https:\/\/(docs\.google\.com\/forms\/|forms\.gle\/)/.test(u) ? u : "",
    leaveSheetUrl: sid ? "https://docs.google.com/spreadsheets/d/" + sid + "/edit" : "", // 휴가대장 엑셀(구글 시트) 열기
  };
}
// 휴가 현황: 휴가대장 스프레드시트(스크립트 속성 LEAVE_SHEET_ID)의 '연차현황' 탭을 읽어 보여준다. 읽기만 한다.
function leaveStatus(p) {
  const id = leaveSheetId(p);
  if (!id) return { configured: false };
  let ss;
  try { ss = SpreadsheetApp.openById(id); } catch (e) { throw fail("휴가대장 시트를 열지 못했습니다. 스크립트 소유자 계정에 그 시트의 접근 권한이 있는지 확인하세요.", 502); }
  const sh = ss.getSheetByName("연차현황");
  if (!sh) throw fail("휴가대장 시트에 '연차현황' 탭이 없습니다.", 502);
  const vals = sh.getDataRange().getDisplayValues();
  let hi = -1, asof = "";
  vals.forEach((r, i) => { if (r[0] === "기준일" && !asof) asof = String(r[1] || ""); if (hi < 0 && r[0] === "이름") hi = i; });
  if (hi < 0) throw fail("'연차현황' 탭에서 '이름' 머리글 줄을 찾지 못했습니다.", 502);
  const head = vals[hi].map(String), rows = [];
  for (let i = hi + 1; i < vals.length && String(vals[i][0]).trim() !== ""; i++) rows.push(vals[i].map(String));
  return { configured: true, asof: asof, head: head, rows: rows };
}
// ── 진도체크: 신고 종류별 신고리스트(예: 2026년 2기 예정 부가세)와 업체별 진행 기록 ──────────
// 시트 '진도목록' = 신고리스트 정의, 시트 '진도체크' = (리스트ID, 업체ID, 진행 기록 JSON). 업체명·구분·담당자는 업체 시트에서 화면이 실시간으로 가져온다.
const PL_SHEET = "진도목록", PR_SHEET = "진도체크";
const PR_FIELDS = { xn: 1, xt: 1, xo: 1, done: 1, prio: 1, diff: 1, work: 1, file: 1, appr: 1, deliv: 1, note: 1, mail: 1, fee: 1, paid: 1, tinv: 1, cnt: 1, zip: 1, addr: 1, pack: 1, ship: 1, rem: 1, ntx: 1 };
const PR_DATES = { work: 1, file: 1, appr: 1, deliv: 1, mail: 1, paid: 1, tinv: 1, ship: 1 };
function progSheet(name, head) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw fail("이 스크립트는 구글 시트의 확장 프로그램 → Apps Script에서 만들어야 합니다.", 503);
  let sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(head); sh.setFrozenRows(1); }
  return sh;
}
function plSheet() {
  const sh = progSheet(PL_SHEET, ["id", "제목", "종류", "연도", "기", "구분", "생성일시", "열설정", "안내문구"]);
  if (sh.getLastColumn() < 8) sh.getRange(1, 8, 1, 1).setValues([["열설정"]]);
  if (sh.getLastColumn() < 9) sh.getRange(1, 9, 1, 1).setValues([["안내문구"]]);
  return sh;
}
function prSheet() { return progSheet(PR_SHEET, ["목록ID", "업체ID", "진행기록", "수정일시"]); }
function todayKst() { return Utilities.formatDate(new Date(), "Asia/Seoul", "yyyy-MM-dd"); }
function plRows() {
  const sh = plSheet(), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 9).getValues().filter(r => r[0]).map(r => {
    let cols = null; try { const j = JSON.parse(String(r[7] || "")); if (Array.isArray(j)) cols = j; } catch (e) {}
    let notes = null; try { const j = JSON.parse(String(r[8] || "")); if (Array.isArray(j)) notes = j.map(x => String(x)); } catch (e) {}
    const kind = String(r[2]), year = Number(r[3]) || 0, ki = Number(r[4]) || 0, sub = String(r[5] || "");
    // 세금 예측·사업장 현황신고는 이름을 항상 현재 규칙으로 만든다(이름을 바꿔도 예전 리스트에 반영)
    const title = (kind === "tax" || kind === "biz" || kind === "cal") ? plTitle(kind, year, ki, sub) : String(r[1]);
    return { id: String(r[0]), title: title, kind: kind, year: year, ki: ki, sub: sub, cols: cols, notes: notes };
  });
}
function plTitle(kind, year, ki, sub) {
  if (kind === "vat") return year + "년 " + ki + "기 " + sub + " 부가세 신고리스트";
  if (kind === "corp") return year + "년 법인세 신고리스트";
  if (kind === "tax") return year + "년 소득세/법인세 예측";
  if (kind === "biz") return year + "년 사업장 현황신고";
  if (kind === "cal") return year + "년 달력 발송대장";
  return year + "년 종합소득세 신고리스트";
}
// 신고리스트 삭제 권한: 스크립트 속성 PROGRESS_ADMINS(쉼표나 줄바꿈으로 이름 구분)에 적힌 사람만. 비어 있으면 아무도 지울 수 없다.
// 수수료·입금여부·세금계산서는 PROGRESS_ADMINS 에 적힌 사람만 보고 고친다. 다른 사람에게는 서버가 값을 내려주지도, 받아주지도 않는다.
const PR_PRIVATE = { fee: 1, paid: 1, tinv: 1 };
function prHide(d, who) {
  if (progressAdmin(who)) return d;
  const o = {}; Object.keys(d).forEach(k => { if (!PR_PRIVATE[k]) o[k] = d[k]; });
  return o;
}
function progressAdmin(who) {
  return String(props().PROGRESS_ADMINS || "").split(/[,\n]/).map(s => s.trim()).filter(Boolean).indexOf(who) >= 0;
}
// 달리기 트랙 캐릭터: 스크립트 속성 RUNNER_SKINS(쉼표나 줄바꿈 구분, "이름=캐릭터" 형식)로 사람별 캐릭터를 정한다. 이름은 소스에 두지 않는다.
function runnerSkins() {
  const o = {};
  String(props().RUNNER_SKINS || "").split(/[,\n]/).forEach(s => { const m = s.split("="); const n = (m[0] || "").trim(), k = (m[1] || "").trim(); if (n && /^[a-z0-9_-]{1,20}$/.test(k)) o[n] = k; });
  return o;
}
function progressLists(who) {
  const lists = plRows(), sh = prSheet(), last = sh.getLastRow(), cnt = {};
  if (last >= 2) sh.getRange(2, 1, last - 1, 3).getValues().forEach(r => {
    const id = String(r[0]); if (!id) return;
    const c = cnt[id] || (cnt[id] = { n: 0, work: 0, appr: 0, deliv: 0, ship: 0, cnt: 0 });
    let d = {}; try { d = JSON.parse(String(r[2] || "{}")); } catch (e) {}
    c.n++; if (d.work) c.work++; if (d.appr && d.appr !== "반려") c.appr++; if (d.deliv) c.deliv++; if (d.ship) c.ship++; c.cnt += Number(d.cnt) || 0;
  });
  return { lists: lists.map(l => Object.assign(l, cnt[l.id] || { n: 0, work: 0, appr: 0, deliv: 0, ship: 0, cnt: 0 })), canDelete: progressAdmin(who), skins: runnerSkins() };
}
// 신고리스트별 열 구성(이름·순서·삭제·추가). 기록은 열 키로 저장되므로 열을 지워도 입력한 값은 남고, 다시 추가하면 보인다.
const PC_TYPES = { check: 1, sel: 1, text: 1, date: 1, num: 1, auto: 1, mark: 1 };
function progressCols(req) {
  const id = String(req.id || ""), src = Array.isArray(req.cols) ? req.cols : null;
  if (!src || src.length > 40) throw fail("열 구성이 올바르지 않습니다.");
  const seen = {}, cols = [];
  src.forEach(c => {
    const k = String(c && c.k || ""), l = String(c && c.l || "").trim().slice(0, 20), tp = String(c && c.t || "text");
    if (!(PR_FIELDS[k] || /^c\d{1,3}$/.test(k) || k === "type" || k === "name" || k === "owner") || seen[k]) return;
    if (!l || !PC_TYPES[tp]) throw fail("열 이름을 확인하세요.");
    seen[k] = 1; cols.push({ k: k, l: l, t: tp });
  });
  if (!seen.name) throw fail("상호 열은 지울 수 없습니다.");
  return withLock(() => {
    prCheckList(id);
    const sh = plSheet(), last = sh.getLastRow(), ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) { sh.getRange(i + 2, 8, 1, 1).setValues([[JSON.stringify(cols)]]); return { cols: cols }; }
    throw fail("없는 신고리스트입니다. 새로고침해 주세요.", 404);
  });
}
function progressListSave(req) {
  const kind = String(req.kind || ""), year = Math.round(Number(req.year)), ki = Math.round(Number(req.ki) || 0), sub = String(req.sub || "");
  if (!/^(vat|corp|inc|tax|biz|cal)$/.test(kind)) throw fail("신고 종류가 올바르지 않습니다.");
  if (!(year >= 2000 && year <= 2100)) throw fail("연도를 확인하세요.");
  if (kind === "vat" && !((ki === 1 || ki === 2) && /^(예정|확정)$/.test(sub))) throw fail("부가세는 1기/2기와 예정/확정을 고르세요.");
  return withLock(() => {
    const dup = plRows().filter(l => l.kind === kind && l.year === year && l.ki === (kind === "vat" ? ki : 0) && l.sub === (kind === "vat" ? sub : ""))[0];
    if (dup) throw fail("이미 있는 신고리스트입니다: " + dup.title);
    const id = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const k2 = kind === "vat" ? ki : 0, s2 = kind === "vat" ? sub : "";
    plSheet().appendRow([id, plTitle(kind, year, k2, s2), kind, year, k2, s2, new Date().toISOString()]);
    return { id: id, title: plTitle(kind, year, k2, s2), kind: kind, year: year, ki: k2, sub: s2 };
  });
}
function progressNotes(req) {
  const id = String(req.id || ""), src = Array.isArray(req.notes) ? req.notes : null;
  if (!src || src.length > 30) throw fail("안내 문구가 올바르지 않습니다.");
  const notes = src.map(x => String(x == null ? "" : x).trim().slice(0, 300)).filter(Boolean);
  return withLock(() => {
    prCheckList(id);
    const sh = plSheet(), last = sh.getLastRow(), ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) { sh.getRange(i + 2, 9, 1, 1).setValues([[JSON.stringify(notes)]]); return { notes: notes }; }
    throw fail("없는 신고리스트입니다. 새로고침해 주세요.", 404);
  });
}
function progressListDelete(req, who) {
  if (!progressAdmin(who)) throw fail("신고리스트는 지정된 담당자만 지울 수 있습니다.", 403);
  const id = String(req.id || "");
  return withLock(() => {
    const sh = plSheet(), row = findRow(sh, id);
    if (row) sh.deleteRow(row);
    const pr = prSheet(), last = pr.getLastRow();
    if (last >= 2) { // 행이 많아도 시간이 걸리지 않도록 이어진 행을 한 번에 지운다 (아래쪽부터)
      const ids = pr.getRange(2, 1, last - 1, 1).getValues();
      let i = ids.length - 1;
      while (i >= 0) {
        if (String(ids[i][0]) !== id) { i--; continue; }
        let j = i; while (j > 0 && String(ids[j - 1][0]) === id) j--;
        pr.deleteRows(j + 2, i - j + 1); i = j - 1;
      }
    }
    return { ok: true };
  });
}
function progressGet(req, who) {
  const id = String(req.list || ""), sh = prSheet(), last = sh.getLastRow(), rows = [];
  if (last >= 2) sh.getRange(2, 1, last - 1, 4).getValues().forEach(r => {
    if (String(r[0]) !== id) return;
    let d = {}; try { d = JSON.parse(String(r[2] || "{}")); } catch (e) {}
    rows.push({ clientId: Number(r[1]), data: prHide(d, who) });
  });
  return { rows: rows };
}
function prFind(sh, listId, clientId) {
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const v = sh.getRange(2, 1, last - 1, 2).getValues();
  for (let i = 0; i < v.length; i++) if (String(v[i][0]) === listId && Number(v[i][1]) === clientId) return i + 2;
  return 0;
}
function prClean(patch) {
  const out = {};
  Object.keys(patch || {}).forEach(k => {
    if (!PR_FIELDS[k] && !/^c\d{1,3}$/.test(k)) return;
    let v = String(patch[k] == null ? "" : patch[k]).slice(0, 500);
    if (PR_DATES[k] && v && !(k === "appr" && v === "반려") && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw fail("날짜 형식이 올바르지 않습니다.");
    if (k === "xn" || k === "xo") v = v.trim().slice(0, 40);
    if (k === "zip") v = v.trim().slice(0, 10);
    if (k === "cnt") v = v.replace(/[^\d]/g, "").slice(0, 7);
    if (k === "pack") v = v ? "ㅇ" : "";
    if (k === "xt") v = v === "법인" ? "법인" : "개인";
    out[k] = v; // JSON 문자열 안에 저장되므로(셀이 { 로 시작) 수식으로 해석되지 않는다
  });
  return out;
}
function prUpsert(listId, clientId, patch) {
  const sh = prSheet(), row = prFind(sh, listId, clientId), now = new Date().toISOString();
  if (!row) { const d = {}; Object.keys(patch).forEach(k => { if (patch[k] !== "") d[k] = patch[k]; }); sh.appendRow([listId, clientId, JSON.stringify(d), now]); return d; }
  let d = {}; try { d = JSON.parse(String(sh.getRange(row, 3, 1, 1).getValues()[0][0] || "{}")); } catch (e) {}
  Object.keys(patch).forEach(k => { if (patch[k] === "") delete d[k]; else d[k] = patch[k]; });
  sh.getRange(row, 3, 1, 2).setValues([[JSON.stringify(d), now]]);
  return d;
}
function prCheckList(id) { if (!plRows().some(l => l.id === id)) throw fail("없는 신고리스트입니다. 새로고침해 주세요.", 404); }
function progressSave(req, who) {
  const id = String(req.list || ""), cid = Math.round(Number(req.clientId));
  if (!cid || cid !== cid) throw fail("업체를 확인하세요.");
  const patch = prHide(prClean(req.patch), who);
  return withLock(() => { prCheckList(id); return { data: prHide(prUpsert(id, cid, patch), who) }; });
}
function progressAdd(req) {
  const id = String(req.list || ""), ids = (Array.isArray(req.ids) ? req.ids : []).slice(0, 1000).map(Number).filter(n => n > 0);
  return withLock(() => {
    prCheckList(id);
    const sh = prSheet(), last = sh.getLastRow(), have = {};
    if (last >= 2) sh.getRange(2, 1, last - 1, 2).getValues().forEach(r => { if (String(r[0]) === id) have[Number(r[1])] = 1; });
    const add = ids.filter((n, i) => !have[n] && ids.indexOf(n) === i).map(n => [id, n, "{}", new Date().toISOString()]);
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, 4).setValues(add);
    return { added: add.length };
  });
}
function progressRemove(req) {
  const id = String(req.list || ""), cid = Math.round(Number(req.clientId));
  return withLock(() => { const sh = prSheet(), row = prFind(sh, id, cid); if (row) sh.deleteRow(row); return { ok: true }; });
}
// 업체별 기장 명단에 없는 업체도 신고리스트에 넣을 수 있다. 업체 번호를 음수(-1, -2 …)로 주고 이름·구분·담당자는 기록 안(xn, xt, xo)에 둔다.
function prExtras(listId) {
  const sh = prSheet(), last = sh.getLastRow(), byName = {};
  let min = 0;
  if (last >= 2) sh.getRange(2, 1, last - 1, 3).getValues().forEach(r => {
    if (String(r[0]) !== listId) return;
    const cid = Number(r[1]); if (cid >= 0) return;
    if (cid < min) min = cid;
    let d = {}; try { d = JSON.parse(String(r[2] || "{}")); } catch (e) {}
    if (d.xn) byName[String(d.xn).replace(/\s+/g, "").toLowerCase()] = cid;
  });
  return { byName: byName, min: min };
}
function progressImport(req, who) {
  const id = String(req.list || ""), items = (Array.isArray(req.items) ? req.items : []).slice(0, 500);
  const extra = (Array.isArray(req.extra) ? req.extra : []).slice(0, 300);
  return withLock(() => {
    prCheckList(id);
    let n = 0;
    items.forEach(it => { const cid = Math.round(Number(it && it.clientId)); if (cid !== 0 && cid === cid) { prUpsert(id, cid, prHide(prClean(it.data), who)); n++; } });
    if (extra.length) {
      const ex = prExtras(id);
      extra.forEach(it => {
        const name = String(it && it.name || "").trim().slice(0, 40); if (!name) return;
        const key = name.replace(/\s+/g, "").toLowerCase();
        let cid = ex.byName[key];
        if (!cid) { cid = --ex.min; ex.byName[key] = cid; }
        const d = prHide(prClean(it.data), who); d.xn = name;
        if (it.type != null) d.xt = prClean({ xt: it.type }).xt;
        if (it.owner) d.xo = String(it.owner).trim().slice(0, 40);
        prUpsert(id, cid, d); n++;
      });
    }
    return { saved: n };
  });
}
// 업체별 기장의 신고 체크리스트(부가세) 결재란을 체크하면 같은 기수의 신고리스트에 날짜가 찍힌다.
// 작성자 결재 → 작업일, 대표세무사 결재 → 결재완료. 체크를 풀면 날짜도 지운다. 맞는 신고리스트가 없으면 아무것도 하지 않는다.
function progressSync(req, who) {
  const kind = String(req.kind || "vat"), year = Math.round(Number(req.year)), ki = Math.round(Number(req.ki) || 0), sub = String(req.sub || "");
  const cid = Math.round(Number(req.clientId)), field = req.which === "appr" ? "appr" : req.which === "work" ? "work" : req.which === "rej" ? "rej" : "";
  if (!field || !(cid > 0)) throw fail("요청이 올바르지 않습니다.");
  if ((field === "appr" || field === "rej") && req.on && !canApprove(who)) throw fail("대표세무사 결재·반려는 대표세무사만 할 수 있습니다.");
  return withLock(() => {
    const l = plRows().filter(x => x.kind === kind && x.year === year && x.ki === (kind === "vat" ? ki : 0) && x.sub === (kind === "vat" ? sub : ""))[0];
    if (!l) return { matched: false };
    if (field === "rej") { // 반려: 결재완료 칸에 "반려"를 적는다. 지우는 것은 누구나 할 수 있고, 반려가 아닌 날짜는 건드리지 않는다.
      const row = prFind(prSheet(), l.id, cid); let cur = {};
      if (row) { try { cur = JSON.parse(String(prSheet().getRange(row, 3, 1, 1).getValues()[0][0] || "{}")); } catch (e) {} }
      if (!req.on && cur.appr !== "반려") return { matched: true, list: l.title, data: prHide(cur, who) };
      return { matched: true, list: l.title, data: prHide(prUpsert(l.id, cid, { appr: req.on ? "반려" : "" }), who) };
    }
    const d = {}; d[field] = req.on ? todayKst() : "";
    return { matched: true, list: l.title, data: prHide(prUpsert(l.id, cid, d), who) };
  });
}

// ── 원천세: 월별 원천세 신고 체크리스트(예: 2026년 10월) ──────────
// 시트 '원천세월' = 달 정의(열 구성·안내 문구), 시트 '원천세' = (달ID, 행ID, 순서, 기록 JSON). 업체 이름도 기록 안에 둔다(업체별 기장 명단과 따로 관리).
// 다음 달을 만들면 전달 행을 복사한다. 열마다 복사 규칙(cp)이 있다: all=값 그대로, mark=해당없음 표시('-', '=')만, none=복사 안 함.
const WM_SHEET = "원천세월", WR_SHEET = "원천세";
const WH_TYPES = { text: 1, ox: 1, chk: 1, sel: 1, owner: 1 };
const WH_CP = { all: 1, mark: 1, none: 1 };
const WH_DEF_COLS = [
  ["name", "업체명", "text", "", "all"], ["owner", "담당자", "owner", "", "all"], ["kind", "종류", "sel", "", "all"], ["cyc", "간격", "sel", "", "all"], ["pay", "급여일", "text", "", "all"],
  ["g1", "근로", "ox", "소득 구분", "all"], ["g2", "사업", "ox", "소득 구분", "all"], ["g3", "일용", "ox", "소득 구분", "all"], ["g4", "기타등", "ox", "소득 구분", "all"],
  ["r1", "근로", "chk", "자료받은것", "mark"], ["r2", "사업", "chk", "자료받은것", "mark"], ["r3", "일용", "chk", "자료받은것", "mark"], ["r4", "기타등", "chk", "자료받은것", "mark"],
  ["slip", "급여명세", "chk", "신고·납부", "mark"], ["file", "신고", "chk", "신고·납부", "mark"], ["local", "지방세", "chk", "신고·납부", "mark"], ["bill", "납부서전달", "chk", "신고·납부", "mark"],
  ["s1", "사업", "chk", "간이지급명세", "mark"], ["s2", "일용", "chk", "간이지급명세", "mark"], ["s3", "기타", "chk", "간이지급명세", "mark"],
  ["conf", "확인신고", "chk", "", "mark"], ["fin", "최종완료", "chk", "", "none"], ["memo", "비고", "text", "", "all"],
].map(c => ({ k: c[0], l: c[1], t: c[2], g: c[3], cp: c[4] }));
function wmSheet() { return progSheet(WM_SHEET, ["id", "제목", "열설정", "안내문구", "생성일시"]); }
function wrSheet() { return progSheet(WR_SHEET, ["달ID", "행ID", "순서", "기록", "수정일시", "수정자"]); }
function whTitle(id) { const m = String(id).match(/^(\d{4})-(\d{2})$/); return m ? m[1] + "년 " + Number(m[2]) + "월 원천세" : String(id); }
function wmRows() {
  const sh = wmSheet(), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 4).getValues().filter(r => r[0]).map((r, i) => {
    let cols = null; try { const j = JSON.parse(String(r[2] || "")); if (Array.isArray(j) && j.length) cols = j; } catch (e) {}
    let notes = []; try { const j = JSON.parse(String(r[3] || "")); if (Array.isArray(j)) notes = j.map(x => String(x)); } catch (e) {}
    return { id: String(r[0]), title: whTitle(r[0]), cols: cols || WH_DEF_COLS, notes: notes, row: i + 2 };
  });
}
function wmFind(id) { const m = wmRows().filter(x => x.id === id)[0]; if (!m) throw fail("없는 달입니다. 새로고침해 주세요.", 404); return m; }
function whParse(v) { try { const d = JSON.parse(String(v || "{}")); return d && typeof d === "object" ? d : {}; } catch (e) { return {}; } }
// 달 하나의 행 전체: [{ id, o, data, row(시트 행 번호) }]
function wrAll(monthId) {
  const sh = wrSheet(), last = sh.getLastRow(), out = [];
  if (last < 2) return out;
  sh.getRange(2, 1, last - 1, 4).getValues().forEach((r, i) => {
    if (String(r[0]) === monthId && r[1]) out.push({ id: String(r[1]), o: Number(r[2]) || 0, data: whParse(r[3]), row: i + 2 });
  });
  return out;
}
function whMonths(who) {
  const ms = wmRows(), sh = wrSheet(), last = sh.getLastRow(), cnt = {};
  if (last >= 2) sh.getRange(2, 1, last - 1, 4).getValues().forEach(r => {
    const id = String(r[0]); if (!id || !r[1]) return;
    const c = cnt[id] || (cnt[id] = { n: 0, fin: 0 });
    c.n++; if (String(whParse(r[3]).fin || "").trim()) c.fin++;
  });
  return { months: ms.map(m => ({ id: m.id, title: m.title, n: (cnt[m.id] || {}).n || 0, fin: (cnt[m.id] || {}).fin || 0 })), canDelete: progressAdmin(who), skins: runnerSkins() };
}
function whGet(req) {
  const id = String(req.month || ""), m = wmFind(id);
  return { month: { id: m.id, title: m.title, cols: m.cols, notes: m.notes }, rows: wrAll(id).map(r => ({ id: r.id, o: r.o, data: r.data })) };
}
function whKeyOk(k) { return /^[a-z][a-z0-9]{0,11}$/.test(k); }
function whClean(patch) {
  const out = {};
  Object.keys(patch || {}).slice(0, 80).forEach(k => {
    if (!whKeyOk(k)) return;
    let v = String(patch[k] == null ? "" : patch[k]).slice(0, 500);
    if (k === "name" || k === "owner") v = v.replace(/\s+/g, " ").trim().slice(0, 60);
    out[k] = v; // JSON 문자열 안에 저장되므로(셀이 { 로 시작) 수식으로 해석되지 않는다
  });
  return out;
}
function whMerge(d, patch) { Object.keys(patch).forEach(k => { if (patch[k] === "") delete d[k]; else d[k] = patch[k]; }); return d; }
function whNewId() { return "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
// 새 달 만들기. copyFrom이 있으면 그 달의 업체·열·안내 문구를 복사 규칙대로 가져온다.
function whCreate(req) {
  const y = Math.round(Number(req.year)), mo = Math.round(Number(req.month));
  if (!(y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12)) throw fail("연도와 월을 확인하세요.");
  const id = y + "-" + ("0" + mo).slice(-2), from = String(req.copyFrom || "");
  return withLock(() => {
    const ms = wmRows();
    if (ms.some(m => m.id === id)) throw fail("이미 있는 달입니다: " + whTitle(id));
    let cols = WH_DEF_COLS, notes = [], rows = [];
    if (from) {
      const src = ms.filter(m => m.id === from)[0];
      if (!src) throw fail("복사할 달이 없습니다. 새로고침해 주세요.", 404);
      cols = src.cols; notes = src.notes;
      const cp = {}; cols.forEach(c => { cp[c.k] = c.cp || "none"; });
      rows = wrAll(from).sort((a, b) => a.o - b.o).map((r, i) => {
        const d = {};
        Object.keys(r.data).forEach(k => {
          const v = String(r.data[k]), rule = k === "name" ? "all" : cp[k];
          if (rule === "all" || (rule === "mark" && /^[-=]$/.test(v.trim()))) d[k] = v;
        });
        return [id, whNewId() + i, i + 1, JSON.stringify(d), new Date().toISOString(), ""];
      });
    }
    wmSheet().appendRow([id, whTitle(id), JSON.stringify(cols), JSON.stringify(notes), new Date().toISOString()]);
    if (rows.length) { const sh = wrSheet(); sh.getRange(sh.getLastRow() + 1, 1, rows.length, 6).setValues(rows); }
    return { id: id, title: whTitle(id), copied: rows.length };
  });
}
// 행 여러 개를 한 번에 고치거나 추가한다(한 칸 저장, 엑셀 가져오기, 범위 붙여넣기 모두 이것을 쓴다).
// items: [{ id?, data }] — id가 없으면 새 행(업체명 필요). replace=true이면 기록을 통째로 바꾼다(엑셀 가져오기).
function whBulk(req, who) {
  const id = String(req.month || ""), items = (Array.isArray(req.items) ? req.items : []).slice(0, 800), replace = !!req.replace;
  return withLock(() => {
    wmFind(id);
    const sh = wrSheet(), have = {}, now = new Date().toISOString(), saved = [];
    let maxO = 0;
    wrAll(id).forEach(r => { have[r.id] = r; if (r.o > maxO) maxO = r.o; });
    const add = [];
    items.forEach(it => {
      const patch = whClean(it && it.data), rid = String(it && it.id || "");
      if (rid && have[rid]) {
        const r = have[rid], d = whMerge(replace ? {} : r.data, patch), o = Number(it.o);
        if (replace && !d.name && r.data.name) d.name = r.data.name;
        if (it.o != null && o === o && Math.abs(o) < 1e7) r.o = Math.round(o); // 업체 순서 바꾸기
        r.data = d; sh.getRange(r.row, 3, 1, 4).setValues([[r.o, JSON.stringify(d), now, who || ""]]);
        saved.push({ id: rid, o: r.o, data: d });
      } else if (!rid) {
        const d = whMerge({}, patch); if (!d.name) return;
        const nid = whNewId() + add.length; maxO++;
        add.push([id, nid, maxO, JSON.stringify(d), now, who || ""]); saved.push({ id: nid, o: maxO, data: d });
      }
    });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, 6).setValues(add);
    return { rows: saved };
  });
}
function whRemove(req) {
  const id = String(req.month || ""), ids = {}; (Array.isArray(req.ids) ? req.ids : []).forEach(x => { ids[String(x)] = 1; });
  return withLock(() => {
    const sh = wrSheet(), rows = wrAll(id).filter(r => ids[r.id]).map(r => r.row).sort((a, b) => b - a);
    rows.forEach(r => sh.deleteRow(r));
    return { removed: rows.length };
  });
}
function whCols(req) {
  const id = String(req.month || ""), src = Array.isArray(req.cols) ? req.cols : null;
  if (!src || !src.length || src.length > 60) throw fail("열 구성이 올바르지 않습니다.");
  const seen = {}, cols = [];
  src.forEach(c => {
    const k = String(c && c.k || ""), l = String(c && c.l || "").trim().slice(0, 20), t = String(c && c.t || "chk"), g = String(c && c.g || "").trim().slice(0, 20), cp = String(c && c.cp || "none");
    if (!whKeyOk(k) || seen[k]) return;
    if (!l || !WH_TYPES[t] || !WH_CP[cp]) throw fail("열 이름과 종류를 확인하세요.");
    seen[k] = 1; cols.push({ k: k, l: l, t: t, g: g, cp: k === "name" ? "all" : cp });
  });
  if (!seen.name) throw fail("업체명 열은 지울 수 없습니다.");
  return withLock(() => { const m = wmFind(id); wmSheet().getRange(m.row, 3, 1, 1).setValues([[JSON.stringify(cols)]]); return { cols: cols }; });
}
function whNotes(req) {
  const id = String(req.month || ""), src = Array.isArray(req.notes) ? req.notes : null;
  if (!src || src.length > 30) throw fail("안내 문구가 올바르지 않습니다.");
  const notes = src.map(x => String(x == null ? "" : x).trim().slice(0, 300)).filter(Boolean);
  return withLock(() => { const m = wmFind(id); wmSheet().getRange(m.row, 4, 1, 1).setValues([[JSON.stringify(notes)]]); return { notes: notes }; });
}
// 달 삭제: 진도체크와 같이 스크립트 속성 PROGRESS_ADMINS에 적힌 사람만.
function whDelete(req, who) {
  if (!progressAdmin(who)) throw fail("달 삭제는 지정된 담당자만 할 수 있습니다.", 403);
  const id = String(req.month || "");
  return withLock(() => {
    const m = wmRows().filter(x => x.id === id)[0];
    const sh = wrSheet(), rows = wrAll(id).map(r => r.row).sort((a, b) => b - a);
    let i = 0;
    while (i < rows.length) { // 이어진 행은 한 번에 지운다 (아래쪽부터)
      let j = i; while (j + 1 < rows.length && rows[j + 1] === rows[j] - 1) j++;
      sh.deleteRows(rows[j], i === j ? 1 : rows[i] - rows[j] + 1); i = j + 1;
    }
    if (m) wmSheet().deleteRow(m.row);
    return { ok: true };
  });
}

// ── 고객 안내 페이지(비밀 링크) ──────────────────────────────
const GUIDE_CACHE_KEY = "guide_v2";
function guideKeyOf(p) { const k = String(p.GUIDE_KEY || "").trim(); return /^[A-Za-z0-9_-]{16,64}$/.test(k) ? k : ""; }
function guideCacheClear() { try { CacheService.getScriptCache().remove(GUIDE_CACHE_KEY); } catch (e) {} }
function guideList(req, p) {
  const gk = guideKeyOf(p), k = typeof req.key === "string" ? req.key : "";
  if (!gk || !safeEqual(k, gk)) { loginDelay(); throw fail("링크가 올바르지 않습니다. 동감 세무회계로 문의해 주세요.", 403); }
  try { const hit = CacheService.getScriptCache().get(GUIDE_CACHE_KEY); if (hit) return JSON.parse(hit); } catch (e) {}
  const b = BOARDS.guide, sh = boardSheet(b, "guide"), last = sh.getLastRow();
  let items = [];
  if (last >= 2) {
    items = sh.getRange(2, 1, last - 1, b.fields.length + 3).getValues().filter(r => r[0]).map(r => boardRowToItem(b, r))
      .filter(it => it.pub === "Y")
      .map((it, i) => ({ id: it.id, category: it.category, title: it.title, body: it.body, updatedAt: it.updatedAt || it.createdAt, pinned: it.pinned === "Y" ? "Y" : "", o: Number(it.order) || 0, i: i }));
    items.sort((a, c) => ((c.pinned === "Y") - (a.pinned === "Y")) || (a.o - c.o) || (a.i - c.i));
    items.forEach(it => { delete it.o; delete it.i; });
  }
  const res = { items: items };
  try { const j = JSON.stringify(res); if (j.length < 90000) CacheService.getScriptCache().put(GUIDE_CACHE_KEY, j, 21600); } catch (e) {}
  return res;
}
// 그림 첨부: 직원 화면에서 줄여 보낸 JPEG/PNG를 구글 드라이브 폴더에 저장하고(링크를 아는 사람만 보기), 글 본문에는 [그림:파일ID]로 적는다.
// 드라이브 권한이 필요하므로 이 함수를 처음 쓸 때 스크립트 소유자가 권한을 한 번 허용해야 한다.
function guideFolder() {
  const sp = PropertiesService.getScriptProperties(), id = sp.getProperty("GUIDE_FOLDER");
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const it = DriveApp.getFoldersByName("동감_고객안내_그림"), f = it.hasNext() ? it.next() : DriveApp.createFolder("동감_고객안내_그림");
  sp.setProperty("GUIDE_FOLDER", f.getId());
  return f;
}
function guideUpload(req, who) {
  const mime = String(req.mime || "");
  if (!/^image\/(jpeg|png)$/.test(mime)) throw fail("JPG 또는 PNG 그림만 올릴 수 있습니다.");
  const b64 = typeof req.data === "string" ? req.data : "";
  if (!b64 || b64.length > 2200000) throw fail("그림이 너무 큽니다. 더 작은 그림을 올려 주세요.");
  const bytes = Utilities.base64Decode(b64);
  if (!bytes.length || bytes.length > 1600000) throw fail("그림이 너무 큽니다. 더 작은 그림을 올려 주세요.");
  const ext = mime === "image/png" ? "png" : "jpg";
  const file = guideFolder().createFile(Utilities.newBlob(bytes, mime, "guide-" + Date.now() + "." + ext));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return { id: file.getId() };
}
// ── 결재서식 첨부(부가세 신고서·홈택스 통합조회·신고도움 서비스) ──────────────
// 사진(JPG/PNG)이나 PDF를 구글 드라이브의 비공개 폴더에 저장한다. 링크로 공유하지 않고, 직원이 로그인한 화면에서만 내려받아 본다.
// 드라이브 권한이 필요하므로 처음 쓸 때 스크립트 소유자가 권한을 한 번 허용해야 한다.
function attachFolder() {
  const sp = PropertiesService.getScriptProperties(), id = sp.getProperty("ATTACH_FOLDER");
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const it = DriveApp.getFoldersByName("동감_결재첨부"), f = it.hasNext() ? it.next() : DriveApp.createFolder("동감_결재첨부");
  sp.setProperty("ATTACH_FOLDER", f.getId());
  return f;
}
// 스크립트 소유자가 Apps Script 화면에서 이 함수를 한 번 실행하면(▶ 실행) 구글 드라이브 권한 허용 창이 뜬다. 허용한 뒤 배포를 새 버전으로 올린다.
function attachSetup() {
  const f = attachFolder();
  Logger.log("첨부 폴더: " + f.getName() + " (" + f.getId() + ")");
}
function attachPut(req, who) {
  const mime = String(req.mime || "");
  if (!/^(image\/(jpeg|png)|application\/pdf)$/.test(mime)) throw fail("사진(JPG·PNG)이나 PDF만 올릴 수 있습니다.");
  const b64 = typeof req.data === "string" ? req.data : "";
  if (!b64 || b64.length > 8400000) throw fail("파일이 너무 큽니다. 6MB 이하로 올려 주세요.");
  const bytes = Utilities.base64Decode(b64);
  if (!bytes.length || bytes.length > 6000000) throw fail("파일이 너무 큽니다. 6MB 이하로 올려 주세요.");
  const h = [0, 1, 2, 3].map(i => (bytes[i] || 0) & 255); // 구글은 바이트를 -128~127로 준다
  const ok = mime === "application/pdf" ? (h[0] === 37 && h[1] === 80 && h[2] === 68 && h[3] === 70)
    : mime === "image/png" ? (h[0] === 137 && h[1] === 80) : (h[0] === 255 && h[1] === 216);
  if (!ok) throw fail("파일 내용이 올바르지 않습니다.");
  const ext = mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : "jpg";
  const name = String(req.name || "").replace(/[\\\/:*?"<>|\r\n]/g, "").trim().slice(0, 60) || ("첨부." + ext);
  let file;
  try { file = attachFolder().createFile(Utilities.newBlob(bytes, mime, Date.now() + "_" + who + "_" + name)); }
  catch (e) { console.error("attach.put: " + (e && e.stack || e)); throw fail("구글 드라이브에 저장하지 못했습니다. (" + String(e && e.message || e).slice(0, 120) + ")"); }
  return { id: file.getId(), name: name, mime: mime, size: bytes.length };
}
function attachFile(id) {
  id = String(id || "");
  if (!/^[A-Za-z0-9_-]{20,70}$/.test(id)) throw fail("첨부 파일이 올바르지 않습니다.");
  let file; try { file = DriveApp.getFileById(id); } catch (e) { throw fail("첨부 파일을 찾을 수 없습니다.", 404); }
  // 한 번 확인한 첨부는 6시간 동안 폴더 확인을 건너뛴다 (드라이브 호출 감소)
  const cache = CacheService.getScriptCache(), ck = "att_ok_" + id;
  let ok = false; try { ok = cache.get(ck) === "1"; } catch (e) {}
  if (ok) return file;
  const fid = attachFolder().getId(), ps = file.getParents();
  while (ps.hasNext()) if (ps.next().getId() === fid) { try { cache.put(ck, "1", 21600); } catch (e) {} return file; }
  throw fail("첨부 파일이 아닙니다.", 403);
}
function attachGet(req) {
  const file = attachFile(req.id), blob = file.getBlob();
  return { mime: blob.getContentType(), name: file.getName(), data: Utilities.base64Encode(blob.getBytes()) };
}
function attachDel(req) {
  attachFile(req.id).setTrashed(true);
  try { CacheService.getScriptCache().remove("att_ok_" + String(req.id)); } catch (e) {}
  return { ok: true };
}
function boardOf(req) {
  const b = BOARDS[String(req.board || "")];
  if (!b) throw fail("없는 메뉴입니다.");
  return b;
}
function boardSheet(b, key) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw fail("이 스크립트는 구글 시트의 확장 프로그램 → Apps Script에서 만들어야 합니다.", 503);
  let sh = ss.getSheetByName(b.sheet);
  if (!sh) {
    sh = ss.insertSheet(b.sheet);
    sh.appendRow(["id"].concat(b.fields.map(f => f[1]), ["작성일시", "수정일시"]));
    sh.setFrozenRows(1);
    if (key === "tpl") seedTemplates(sh);
  }
  return sh;
}
function boardRowToItem(b, r) {
  const it = { id: String(r[0]) };
  b.fields.forEach((f, i) => { it[f[0]] = r[i + 1] instanceof Date ? Utilities.formatDate(r[i + 1], "Asia/Seoul", "yyyy-MM-dd") : String(r[i + 1] == null ? "" : r[i + 1]); });
  const iso = v => v instanceof Date ? v.toISOString() : String(v || "");
  it.createdAt = iso(r[b.fields.length + 1]); it.updatedAt = iso(r[b.fields.length + 2]);
  return it;
}
function boardList(req) {
  const b = boardOf(req), sh = boardSheet(b, req.board);
  const last = sh.getLastRow();
  if (last < 2) return { items: [] };
  const rows = sh.getRange(2, 1, last - 1, b.fields.length + 3).getValues();
  const items = rows.filter(r => r[0]).map(r => boardRowToItem(b, r));
  return { items: (req.board === "tpl" || req.board === "guide") ? items : items.reverse() }; // 템플릿은 시트 순서대로, 나머지는 최신 글이 위로
}
function boardSave(req, who) {
  const b = boardOf(req), key = String(req.board);
  const src = req.item || {};
  const t = (v, n) => { const x = String(v == null ? "" : v).slice(0, n); return /^[=+\-@]/.test(x) ? "'" + x : x; };
  return withLock(() => {
    const sh = boardSheet(b, key);
    const id = String(src.id || "");
    const row = id ? findRow(sh, id) : 0;
    if (id && !row) throw fail("없는 글입니다. 새로고침해 주세요.", 404);
    const cur = row ? boardRowToItem(b, sh.getRange(row, 1, 1, b.fields.length + 3).getValues()[0]) : {};
    const it = { id: id || Date.now().toString(36) + Math.random().toString(36).slice(2, 6) };
    b.fields.forEach(f => { it[f[0]] = t(f[0] in src ? src[f[0]] : cur[f[0]], f[2]); });
    if (b.fields.some(f => f[0] === "author") && !it.author) it.author = who || "";
    if (!String(it[b.fields[1][0]]).trim()) throw fail("내용을 입력하세요.");
    const now = new Date().toISOString();
    const values = [it.id].concat(b.fields.map(f => it[f[0]]), [row ? cur.createdAt : now, row ? now : ""]);
    const at = row || sh.getLastRow() + 1;
    sh.getRange(at, 1, 1, values.length).setValues([values]);
    if (key === "guide") guideCacheClear();
    return boardRowToItem(b, values);
  });
}
function boardDelete(req) {
  const b = boardOf(req), key = String(req.board);
  withLock(() => {
    const sh = boardSheet(b, key);
    const row = findRow(sh, String(req.id || ""));
    if (!row) return;
    sh.deleteRow(row);
    if (key === "guide") guideCacheClear();
  });
  return { ok: true };
}

// 처음 탭을 만들 때 넣는 안내문 초안 (사무소에 맞게 고쳐 쓰세요)
function seedTemplates(sh) {
  const now = new Date().toISOString();
  const T = [
    ["부가가치세", "부가세 신고 자료 요청", "안녕하세요, 동감 세무회계입니다.\n[기간] 부가가치세 신고를 위해 아래 자료를 [마감일]까지 보내 주세요.\n\n1. 홈택스 미발행분 매출 내역(현금 매출, 기타 매출)\n2. 종이 세금계산서·계산서 (매출·매입)\n3. 사업용 신용카드 외 카드 사용 내역 중 사업 관련분\n4. 현금영수증(지출증빙) 미등록분\n5. 수출 실적이 있으면 수출신고필증·외화입금 내역\n6. 고정자산 취득 내역(차량·기계 등)\n\n자료는 이메일이나 카카오톡으로 보내 주시면 됩니다. 감사합니다."],
    ["종합소득세", "종합소득세 신고 자료 요청", "안녕하세요, 동감 세무회계입니다.\n[연도] 귀속 종합소득세 신고를 위해 아래 자료를 [마감일]까지 보내 주세요.\n\n1. 사업소득 외 소득(근로·연금·기타·금융소득) 자료\n2. 사업용 경비 증빙(세금계산서·카드 외 지출, 인건비 지급 내역)\n3. 차량 관련 비용·운행 내역\n4. 기부금·보험료·의료비 등 공제 자료(해당 시)\n5. 가족 변동 사항(결혼·출생·부양가족)\n\n궁금한 점은 담당자에게 편하게 연락 주세요."],
    ["법인세", "법인세 결산 자료 요청", "안녕하세요, 동감 세무회계입니다.\n[사업연도] 법인세 결산을 위해 아래 자료를 [마감일]까지 보내 주세요.\n\n1. 연말 기준 통장 잔액 증명(전 계좌)\n2. 차입금 잔액·이자 내역\n3. 재고자산 명세(기말 재고)\n4. 미수금·미지급금 내역\n5. 가지급금·가수금 발생 내역\n6. 주주 변동 내역(양도·증자 등)\n7. 고정자산 취득·처분 내역\n\n감사합니다."],
    ["원천세·4대보험", "신규 직원 입사 자료 요청", "안녕하세요, 동감 세무회계입니다.\n신규 직원 입사 처리를 위해 아래 내용을 보내 주세요.\n\n1. 성명, 주민등록번호, 입사일\n2. 월 급여(비과세 항목 포함), 근무 형태(정규·일용·프리랜서)\n3. 주 소정근로시간\n4. 근로계약서 사본\n\n4대보험 취득신고 기한이 있어 [회신 기한]까지 보내 주시면 감사하겠습니다."],
    ["원천세·4대보험", "직원 퇴사 자료 요청", "안녕하세요, 동감 세무회계입니다.\n직원 퇴사 처리를 위해 아래 내용을 보내 주세요.\n\n1. 성명, 퇴사일, 퇴사 사유\n2. 마지막 달 급여, 퇴직금 지급액·지급일\n\n감사합니다."],
    ["공통", "자료 수신 확인", "안녕하세요, 동감 세무회계입니다.\n보내 주신 자료 잘 받았습니다. 검토 후 추가로 필요한 자료가 있으면 다시 연락드리겠습니다. 감사합니다."],
    ["공통", "세액 안내", "안녕하세요, 동감 세무회계입니다.\n[세목] 신고가 완료되었습니다.\n\n납부할 세액: [금액]원\n납부 기한: [기한]\n가상계좌: [계좌]\n\n기한 안에 납부하지 않으면 납부지연가산세가 붙으니 꼭 확인 부탁드립니다. 감사합니다."],
  ];
  T.forEach((r, i) => sh.appendRow(["seed" + i, r[0], r[1], r[2], "", now, ""]));
}

// ── 업체별 기장 자료 (구글 시트 탭) ───────────────────────────
// 업체       : 업체 한 곳당 한 줄 (이름·구분·담당·기장/신고·상태·기간 목록)
// 업체자료   : 업체 × 그룹(기본정보, 부가세 회차별, 소득세 연도별, …) 한 줄, 내용은 JSON
// 수정이력   : 저장할 때마다 누가·언제·무엇을 고쳤는지 한 줄씩

const CL_SHEET = "업체", CD_SHEET = "업체자료", LOG_SHEET = "수정이력";
const CL_COLS = ["id", "업체명", "구분", "담당", "기장신고", "상태", "사유", "비고", "기간", "수정자", "수정일시"];
const CD_COLS = ["업체id", "그룹", "내용", "수정자", "수정일시"];
const LOG_COLS = ["일시", "수정자", "업체id", "업체명", "내용"];
const STATUS = ["거래중", "폐업", "이탈"];
const TPL_SHEET = "양식", TPL_COLS = ["종류", "내용", "수정자", "수정일시"];
const TPL_KINDS = ["vat", "inc", "corp"];
const GROUP_RE = /^(info|etc|(vat|inc|corp|tax)\|[A-Za-z0-9_-]{1,20})$/;
const CELL_MAX = 45000; // 구글 시트 셀 한도(5만 자)보다 조금 작게

function clSheet(name, cols) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw fail("이 스크립트는 구글 시트의 확장 프로그램 → Apps Script에서 만들어야 합니다.", 503);
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, cols.length).setValues([cols]);
    sh.setFrozenRows(1);
    // 글자로만 저장해서 = + - 로 시작하는 내용이 수식으로 바뀌지 않게 한다
    sh.getRange(1, 1, sh.getMaxRows(), cols.length).setNumberFormat("@");
  }
  return sh;
}
function clAll(sh, n) {
  const last = sh.getLastRow();
  return last < 2 ? [] : sh.getRange(2, 1, last - 1, n).getValues();
}
function clRowToItem(r) {
  let periods = {};
  try { periods = JSON.parse(r[8] || "{}"); } catch (e) {}
  return { id: Number(r[0]), name: String(r[1] || ""), type: String(r[2] || "개인"), owner: String(r[3] || ""), svc: String(r[4] || "기장"), status: String(r[5] || "거래중"), reason: String(r[6] || ""), tier: String(r[7] || ""), periods: periods, by: String(r[9] || ""), at: iso(r[10]) };
}
function clMeta(m, cur) {
  const s = (v, n) => String(v == null ? "" : v).slice(0, n);
  const m2 = Object.assign({}, cur || {}, m || {});
  const o = {
    name: s(m2.name, 100).trim(), type: m2.type === "법인" ? "법인" : "개인",
    owner: PEOPLE.indexOf(m2.owner) >= 0 ? m2.owner : "", svc: m2.svc === "신고" ? "신고" : "기장",
    status: STATUS.indexOf(m2.status) >= 0 ? m2.status : "거래중", reason: s(m2.reason, 200), tier: s(m2.tier, 40),
  };
  const per = m2.periods || {}, list = k => (Array.isArray(per[k]) ? per[k] : []).slice(0, 60).map(x => ({ id: s(x && x.id, 20).replace(/[^A-Za-z0-9_-]/g, ""), name: s(x && x.name, 60) })).filter(x => x.id);
  o.periods = { vps: list("vps"), ips: list("ips"), cps: list("cps"), tps: list("tps"), tf: per.tf ? 1 : 0, rep: s(per.rep, 40).trim() }; // tf: 면세사업자 표시
  if (!o.name) throw fail("업체명을 입력하세요.");
  o.periods.hist = histClean(cur && cur.periods && cur.periods.hist); // 수정 이력은 서버가 쌓은 것만 이어받는다(화면에서 보낸 값은 쓰지 않음)
  return o;
}
// 업체별 최근 수정 이력 5개: {at 시각, by 이름, t 내용}. 같은 사람이 10분 안에 이어서 고치면 한 줄로 합친다(자동 저장이 이력을 도배하지 않게)
const HIST_MAX = 5;
function histClean(h) {
  return (Array.isArray(h) ? h : []).slice(0, HIST_MAX).map(x => ({ at: String(x && x.at || "").slice(0, 30), by: String(x && x.by || "").slice(0, 20), t: String(x && x.t || "").slice(0, 120) })).filter(x => x.at);
}
function histPush(h, who, now, labels) {
  const list = histClean(h), text = labels.filter((v, i) => v && labels.indexOf(v) === i).join(", ") || "저장", top = list[0];
  if (top && top.by === who && new Date(now) - new Date(top.at) < 10 * 60e3) {
    const merged = (top.t ? top.t.split(", ") : []).concat(text.split(", ")).filter((v, i, a) => v && a.indexOf(v) === i).join(", ");
    list[0] = { at: now, by: who, t: merged.slice(0, 120) };
  } else list.unshift({ at: now, by: who, t: text.slice(0, 120) });
  return list.slice(0, HIST_MAX);
}
function clRow(id, o, who, now) {
  return [id, o.name, o.type, o.owner, o.svc, o.status, o.reason, o.tier, JSON.stringify(o.periods), who, now];
}
function clLog(who, id, name, text) {
  const sh = clSheet(LOG_SHEET, LOG_COLS);
  sh.getRange(sh.getLastRow() + 1, 1, 1, LOG_COLS.length).setValues([[new Date().toISOString(), who, id, name, text]]);
}
function groupLabel(g) {
  if (g === "info") return "기본정보";
  const k = g.split("|");
  return ({ vat: "부가세", inc: "소득세", corp: "법인세", tax: "세금예측" }[k[0]] || "기타") + (k[1] ? "(" + k[1] + ")" : "");
}

// 업체 목록·양식은 자주 읽고 드물게 바뀌므로 6시간 캐시한다. 업체/양식을 바꾸는 저장은 clCacheClear()로 비운다.
const CL_CACHE_KEY = "cl_light_v1";
const CL_LITE_KEY = "cl_lite_v1";
function clCacheClear() { try { CacheService.getScriptCache().removeAll([CL_CACHE_KEY, CL_LITE_KEY]); } catch (e) {} }
// 대표세무사 결재 체크는 스크립트 속성 APPROVERS(쉼표나 줄바꿈으로 이름 구분)에 적힌 사람만 바꿀 수 있다. 비어 있으면 제한하지 않는다.
function canApprove(who) {
  const l = String(props().APPROVERS || "").split(/[,\n]/).map(s => s.trim()).filter(Boolean);
  return !l.length || l.indexOf(who) >= 0;
}
// 진도체크용: 업체 이름·구분·담당·상태·면세만(양식·회차·업체자료는 빼서 가볍게, 6시간 캐시)
// 업체 번호는 직원이 넣지 않고 서버가 붙인다. 시트 편집 등으로 같은 번호가 둘 이상 생기면 업체를 열 때 엉뚱한 업체 자료가 뜨므로,
// 나중에 나오는 업체에 새 번호(가장 큰 번호+1)를 조용히 붙여 바로잡는다. 자료는 먼저 나오는 업체에 그대로 남는다.
function clHasDup(rows) {
  const seen = {};
  return rows.some(r => { const k = Number(r[0]); if (!k) return false; if (seen[k]) return true; seen[k] = 1; return false; });
}
function clHealIdsLocked() {
  const sh = clSheet(CL_SHEET, CL_COLS), last = sh.getLastRow();
  if (last < 2) return 0;
  const col = sh.getRange(2, 1, last - 1, 1).getValues(), seen = {};
  let max = 0, n = 0;
  col.forEach(r => { max = Math.max(max, Number(r[0]) || 0); });
  col.forEach((r, i) => {
    const k = Number(r[0]); if (!k) return;
    if (seen[k]) { max++; sh.getRange(i + 2, 1).setValue(max); n++; } else seen[k] = 1;
  });
  if (n) clCacheClear();
  return n;
}
function clHealIds() { return withLock(clHealIdsLocked); }
function clClientRows() {
  let rows = clAll(clSheet(CL_SHEET, CL_COLS), CL_COLS.length).filter(r => r[0] !== "");
  if (clHasDup(rows)) { clHealIds(); rows = clAll(clSheet(CL_SHEET, CL_COLS), CL_COLS.length).filter(r => r[0] !== ""); }
  return rows;
}
function clientsLoadLite(who) {
  let res = null;
  try { const hit = CacheService.getScriptCache().get(CL_LITE_KEY); if (hit) res = JSON.parse(hit); } catch (e) {}
  if (!res) {
    const all = clClientRows();
    res = { clients: all.map(r => {
      const c = clRowToItem(r);
      return { id: c.id, name: c.name, type: c.type, owner: c.owner, svc: c.svc, status: c.status, periods: { tf: c.periods && c.periods.tf ? 1 : 0 } };
    }) };
    try { CacheService.getScriptCache().put(CL_LITE_KEY, JSON.stringify(res), 21600); } catch (e) {}
  }
  res.people = PEOPLE; res.approver = canApprove(who);
  return res;
}
function clientsLoad(req, who) {
  if (req && req.lite) return clientsLoadLite(who);
  const light = !!(req && req.light);
  if (light) {
    try { const hit = CacheService.getScriptCache().get(CL_CACHE_KEY); if (hit) { const r = JSON.parse(hit); r.people = PEOPLE; r.approver = canApprove(who); return r; } } catch (e) {}
  }
  const res = clientsLoadRaw(req);
  if (light) { try { const j = JSON.stringify(res); if (j.length < 90000) CacheService.getScriptCache().put(CL_CACHE_KEY, j, 21600); } catch (e) {} }
  res.people = PEOPLE;
  res.approver = canApprove(who);
  return res;
}
function clientsLoadRaw(req) {
  const clients = clClientRows().map(clRowToItem);
  clients.forEach(c => { delete c.periods.hist; }); // 수정 이력은 업체를 열 때(get) 받는다: 목록을 가볍게
  // light: 업체 목록과 양식만(빠름). 업체별 자료는 업체를 열 때 clients.get으로 받는다.
  const data = (req && req.light) ? [] : clAll(clSheet(CD_SHEET, CD_COLS), CD_COLS.length).filter(r => r[0] !== "").map(r => {
    let v = {}; try { v = JSON.parse(r[2] || "{}"); } catch (e) {}
    return { id: Number(r[0]), g: String(r[1]), v: v, by: String(r[3] || ""), at: iso(r[4]) };
  });
  const templates = {};
  clAll(clSheet(TPL_SHEET, TPL_COLS), TPL_COLS.length).forEach(r => {
    if (TPL_KINDS.indexOf(String(r[0])) < 0) return;
    try { templates[String(r[0])] = JSON.parse(r[1] || "null"); } catch (e) {}
  });
  return { clients: clients, data: data, templates: templates };
}

// 기본 양식(체크리스트 항목) 저장: 모든 업체의 해당 양식이 한 번에 바뀐다
function tplClean(kind, t) {
  const s = (v, n) => String(v == null ? "" : v).slice(0, n);
  const id = v => s(v, 20).replace(/[^A-Za-z0-9_-]/g, "");
  if (!Array.isArray(t) || t.length > 200) throw fail("양식 형식이 올바르지 않습니다.");
  if (kind === "vat") {
    return t.map(x => ({ id: id(x && x.id), t: s(x && x.t, 300), h: s(x && x.h, 200), ph: s(x && x.ph, 40), k: ["deemed", "limit"].indexOf(x && x.k) >= 0 ? x.k : "" })).filter(x => x.id && x.t);
  }
  return t.map(g => ({
    g: s(g && g.g, 40),
    rows: (Array.isArray(g && g.rows) ? g.rows : []).slice(0, 200).map(r => ({ id: id(r && r.id), t: s(r && r.t, 300), n: s(r && r.n, 300) })).filter(r => r.id && r.t),
  })).filter(g => g.g && g.rows.length);
}
function templateSave(req, who) {
  const kind = String(req.kind || "");
  if (TPL_KINDS.indexOf(kind) < 0) throw fail("알 수 없는 양식입니다.");
  const tpl = tplClean(kind, req.tpl);
  if (!tpl.length) throw fail("항목이 하나도 없습니다.");
  const json = JSON.stringify(tpl);
  if (json.length > CELL_MAX) throw fail("양식이 너무 깁니다.");
  return withLock(() => {
    const sh = clSheet(TPL_SHEET, TPL_COLS), now = new Date().toISOString();
    const rows = clAll(sh, TPL_COLS.length);
    let at = -1;
    rows.forEach((r, i) => { if (String(r[0]) === kind) at = i; });
    const row = [kind, json, who, now];
    if (at >= 0) sh.getRange(at + 2, 1, 1, TPL_COLS.length).setValues([row]);
    else sh.getRange(sh.getLastRow() + 1, 1, 1, TPL_COLS.length).setValues([row]);
    clCacheClear();
    clLog(who, "", "기본 양식", "양식 수정: " + ({ vat: "부가세", inc: "소득세", corp: "법인세" })[kind]);
    return { ok: true, tpl: tpl };
  });
}
// 업체자료에서 한 업체의 줄만 읽는다(전체 내용을 읽지 않는다)
// 업체 자료 행 읽기: id 열만 먼저 읽고, 연속된 행은 한 번에 읽는다(행마다 따로 읽으면 느리다)
function clDataRowsFor(cd, idSet) {
  const last = cd.getLastRow();
  if (last < 2) return [];
  const keys = cd.getRange(2, 1, last - 1, 1).getValues(), runs = [];
  keys.forEach((k, i) => {
    if (!idSet[Number(k[0])]) return;
    const r = runs[runs.length - 1];
    if (r && r[1] === i + 1) r[1] = i + 2; else runs.push([i + 2, i + 2]);
  });
  let rows = [];
  runs.forEach(r => { rows = rows.concat(cd.getRange(r[0], 1, r[1] - r[0] + 1, CD_COLS.length).getValues()); });
  return rows;
}
function clDataItem(r) {
  let v = {}; try { v = JSON.parse(r[2] || "{}"); } catch (e) {}
  return { id: Number(r[0]), g: String(r[1]), v: v, by: String(r[3] || ""), at: iso(r[4]) };
}
function clDataRows(cd, id) { const m = {}; m[id] = 1; return clDataRowsFor(cd, m); }
function clientsGet(req) {
  const id = Number(req.id);
  const c = clClientRows().filter(r => Number(r[0]) === id).map(clRowToItem)[0];
  if (!c) throw fail("없는 업체입니다.", 404);
  return { client: c, data: clDataRows(clSheet(CD_SHEET, CD_COLS), id).map(clDataItem) };
}
// 여러 업체를 한 번에: 화면이 열린 뒤 뒤에서 조금씩 받아 두어, 업체를 열 때 기다리지 않게 한다
function clientsGetMany(req) {
  const ids = (Array.isArray(req.ids) ? req.ids : []).slice(0, 40).map(Number).filter(n => n > 0), set = {};
  ids.forEach(i => { set[i] = 1; });
  const items = {}, cl = clClientRows().filter(r => set[Number(r[0])]).map(clRowToItem);
  cl.forEach(c => { items[c.id] = { client: c, data: [] }; });
  clDataRowsFor(clSheet(CD_SHEET, CD_COLS), set).map(clDataItem).forEach(d => { if (items[d.id]) items[d.id].data.push(d); });
  return { items: Object.keys(items).map(k => items[k]) };
}

function clientsAdd(req, who) {
  return withLock(() => {
    const sh = clSheet(CL_SHEET, CL_COLS);
    const o = clMeta(req.meta);
    if (clHasDup(clAll(sh, 1))) clHealIdsLocked();
    const ids = clAll(sh, 1).map(r => Number(r[0]) || 0);
    const id = (ids.length ? Math.max.apply(null, ids) : 0) + 1;
    const now = new Date().toISOString();
    o.periods.hist = [{ at: now, by: who, t: "업체 추가" }];
    sh.getRange(sh.getLastRow() + 1, 1, 1, CL_COLS.length).setValues([clRow(id, o, who, now)]);
    clLog(who, id, o.name, "업체 추가");
    clCacheClear();
    return { id: id, by: who, at: now };
  });
}

// 업체 여러 곳을 한꺼번에 넣는다. 이미 있는 업체명은 건너뛴다.
function clientsImport(req, who) {
  const items = Array.isArray(req.items) ? req.items.slice(0, 1000) : [];
  return withLock(() => {
    const sh = clSheet(CL_SHEET, CL_COLS);
    if (clHasDup(clAll(sh, 1))) clHealIdsLocked();
    const rows = clAll(sh, CL_COLS.length);
    const names = {}; rows.forEach(r => { names[String(r[1]).trim()] = true; });
    let id = rows.reduce((m, r) => Math.max(m, Number(r[0]) || 0), 0);
    const now = new Date().toISOString(), add = [];
    let skipped = 0;
    items.forEach(m => {
      const o = clMeta(m);
      if (names[o.name]) { skipped++; return; }
      names[o.name] = true; id++;
      add.push(clRow(id, o, who, now));
    });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, CL_COLS.length).setValues(add);
    clCacheClear();
    clLog(who, "", "", "업체 " + add.length + "곳 불러오기" + (skipped ? " (중복 " + skipped + "곳 건너뜀)" : ""));
    return { added: add.length, skipped: skipped };
  });
}

// 대표자명만 한꺼번에 고친다. items: [{ name, rep }]. dry=true면 바뀔 목록만 돌려주고 저장하지 않는다.
// 업체명은 띄어쓰기와 (주)/㈜/주식회사 표기 차이를 무시하고 맞춘다. 다른 정보(회차·면세 등)는 건드리지 않는다.
function clNameKey(v) { return String(v || "").replace(/\s+/g, "").replace(/\(주\)|㈜|주식회사/g, "").toLowerCase(); }
function clientsSetRep(req, who) {
  const items = (Array.isArray(req.items) ? req.items : []).slice(0, 1000).map(x => ({ name: String(x && x.name || "").trim().slice(0, 100), rep: String(x && x.rep || "").trim().slice(0, 40) })).filter(x => x.name && x.rep);
  const run = () => {
    const sh = clSheet(CL_SHEET, CL_COLS), rows = clAll(sh, CL_COLS.length), byKey = {}, dup = {};
    rows.forEach((r, i) => { if (r[0] === "") return; const k = clNameKey(r[1]); if (byKey[k] !== undefined) dup[k] = 1; byKey[k] = i; });
    const changes = [], notFound = [], ambiguous = [], seen = {};
    items.forEach(it => {
      const k = clNameKey(it.name); if (seen[k]) return; seen[k] = 1;
      if (dup[k]) { ambiguous.push(it.name); return; }
      const i = byKey[k]; if (i === undefined) { notFound.push(it.name); return; }
      let per = {}; try { per = JSON.parse(rows[i][8] || "{}"); } catch (e) {}
      if (String(per.rep || "") === it.rep) return;
      changes.push({ i: i, id: Number(rows[i][0]), name: String(rows[i][1]), from: String(per.rep || ""), to: it.rep });
    });
    if (!req.dry && changes.length) {
      const now = new Date().toISOString();
      changes.forEach(c => {
        let per = {}; try { per = JSON.parse(rows[c.i][8] || "{}"); } catch (e) {}
        per.rep = c.to; per.hist = histPush(per.hist, who, now, ["대표자"]);
        sh.getRange(c.i + 2, 9, 1, 3).setValues([[JSON.stringify(per), who, now]]);
      });
      clCacheClear();
      clLog(who, "", "", "대표자명 " + changes.length + "곳 한꺼번에 수정");
    }
    return { changes: changes.map(c => ({ id: c.id, name: c.name, from: c.from, to: c.to })), notFound: notFound, ambiguous: ambiguous, saved: !req.dry };
  };
  return req.dry ? run() : withLock(run);
}

// 엑셀 명단과 업체명을 맞춘다. 이름이 그대로 있는 업체는 두고, 남은 업체와 엑셀 이름을 대표자명으로 짝지어 바뀔 이름을 제안한다.
// dry: 제안만 돌려준다. apply: [{ id, to }] 를 받으면 그 업체의 이름만 바꾼다.
function clRepKey(v) { return String(v || "").replace(/\s+/g, "").split("외")[0]; }
function clBigrams(v) { const k = clNameKey(v), o = {}; for (let i = 0; i < k.length - 1; i++) o[k.slice(i, i + 2)] = 1; return o; }
function clSimilar(a, b) {
  const x = clBigrams(a), y = clBigrams(b), kx = Object.keys(x), ky = Object.keys(y);
  if (!kx.length || !ky.length) return 0;
  let n = 0; kx.forEach(g => { if (y[g]) n++; });
  return 2 * n / (kx.length + ky.length);
}
function clientsSetName(req, who) {
  const items = (Array.isArray(req.items) ? req.items : []).slice(0, 1000).map(x => ({ name: String(x && x.name || "").trim().slice(0, 100), rep: String(x && x.rep || "").trim().slice(0, 40), owner: String(x && x.owner || "").trim().slice(0, 40) })).filter(x => x.name && x.rep);
  const apply = Array.isArray(req.apply) ? req.apply.slice(0, 500) : null;
  const run = () => {
    const sh = clSheet(CL_SHEET, CL_COLS), rows = clAll(sh, CL_COLS.length);
    const keys = {}; rows.forEach(r => { if (r[0] !== "") keys[clNameKey(r[1])] = (keys[clNameKey(r[1])] || 0) + 1; });
    if (apply) {
      const now = new Date().toISOString(), done = [];
      apply.forEach(a => {
        const id = Number(a && a.id), to = String(a && a.to || "").trim().slice(0, 100);
        if (!id || !to) return;
        const i = rows.findIndex(r => Number(r[0]) === id); if (i < 0) return;
        const nk = clNameKey(to), ok = clNameKey(rows[i][1]);
        if (nk !== ok && keys[nk]) return; // 이미 있는 이름이면 건너뜀
        let per = {}; try { per = JSON.parse(rows[i][8] || "{}"); } catch (e) {}
        per.hist = histPush(per.hist, who, now, ["업체명"]);
        const from = String(rows[i][1]);
        sh.getRange(i + 2, 2, 1, 1).setValues([[to]]);
        sh.getRange(i + 2, 9, 1, 3).setValues([[JSON.stringify(per), who, now]]);
        keys[ok]--; keys[nk] = (keys[nk] || 0) + 1; rows[i][1] = to;
        done.push({ id: id, from: from, to: to });
      });
      if (done.length) { clCacheClear(); clLog(who, "", "", "업체명 " + done.length + "곳 엑셀 기준으로 수정"); }
      return { done: done };
    }
    const excelKeys = {}; items.forEach(it => { excelKeys[clNameKey(it.name)] = 1; });
    const siteLeft = [], xl = [];
    rows.forEach(r => {
      if (r[0] === "") return;
      if (excelKeys[clNameKey(r[1])]) return;
      let per = {}; try { per = JSON.parse(r[8] || "{}"); } catch (e) {}
      siteLeft.push({ id: Number(r[0]), name: String(r[1]), rep: String(per.rep || ""), owner: String(r[3] || "") });
    });
    const siteKeys = {}; rows.forEach(r => { if (r[0] !== "") siteKeys[clNameKey(r[1])] = 1; });
    const seen = {}; items.forEach(it => { const k = clNameKey(it.name); if (siteKeys[k] || seen[k]) return; seen[k] = 1; xl.push(it); });
    const props = [], usedSite = {}, usedXl = {};
    xl.forEach((it, xi) => {
      const cand = siteLeft.filter(c => !usedSite[c.id] && c.rep && clRepKey(c.rep) === clRepKey(it.rep));
      if (!cand.length) return;
      cand.forEach(c => { c.score = clSimilar(c.name, it.name); });
      cand.sort((a, b) => b.score - a.score);
      const best = cand[0], sameXl = xl.filter((o, oi) => oi !== xi && !usedXl[oi] && clRepKey(o.rep) === clRepKey(it.rep)).length;
      props.push({ id: best.id, from: best.name, to: it.name, rep: it.rep, owner: best.owner, score: Math.round(best.score * 100), sure: best.score >= 0.3 || (cand.length === 1 && sameXl === 0 && (!it.owner || !best.owner || it.owner === best.owner)), _xi: xi });
    });
    // 같은 업체를 두 번 제안하지 않도록 점수가 높은 쪽만 남긴다
    props.sort((a, b) => b.score - a.score);
    const out = [];
    props.forEach(p => { if (usedSite[p.id]) return; usedSite[p.id] = 1; usedXl[p._xi] = 1; delete p._xi; out.push(p); });
    const excelOnly = xl.filter((it, xi) => !usedXl[xi]).map(it => it.name);
    return { proposals: out, excelOnly: excelOnly, same: items.length - xl.length, total: items.length };
  };
  return apply ? withLock(run) : run();
}

// items: [{ id, meta?, groups?: { 그룹: {키:값} 또는 null(삭제) } }]
function clientsSave(req, who) {
  const items = Array.isArray(req.items) ? req.items.slice(0, 20) : [];
  if (!items.length) return { ok: true };
  return withLock(() => {
    const cl = clSheet(CL_SHEET, CL_COLS), cd = clSheet(CD_SHEET, CD_COLS);
    const now = new Date().toISOString();
    if (clHasDup(clAll(cl, CL_COLS.length))) clHealIdsLocked();
    const clRows = clAll(cl, CL_COLS.length);
    const cdLast = cd.getLastRow();
    // 업체id·그룹 두 칸만 읽는다(내용 칸까지 다 읽으면 자료가 쌓일수록 저장이 느려진다). 내용은 필요한 줄만 따로 읽는다.
    const cdRows = cdLast < 2 ? [] : cd.getRange(2, 1, cdLast - 1, 2).getValues();
    const where = {}; cdRows.forEach((r, i) => { where[r[0] + "|" + r[1]] = i + 2; });
    const oldJsonOf = key => where[key] ? cd.getRange(where[key], 3, 1, 1).getValues()[0][0] : "";
    const logs = [];
    let metaChanged = false;
    const append = [], del = [], hist = {};
    items.forEach(it => {
      const id = Number(it.id), ci = clRows.findIndex(r => Number(r[0]) === id);
      if (ci < 0) throw fail("없는 업체입니다. 새로고침해 주세요.", 404);
      const cur = clRowToItem(clRows[ci]);
      const changed = [];
      const o = clMeta(it.meta, cur);
      if (it.meta) { changed.push("업체 정보"); metaChanged = true; }
      Object.keys(it.groups || {}).forEach(g => {
        if (!GROUP_RE.test(g)) throw fail("저장할 수 없는 항목입니다.");
        const val = it.groups[g], key = id + "|" + g, row = where[key];
        if (val === null || (val && !Object.keys(val).length)) { if (row) del.push(row); delete where[key]; changed.push(groupLabel(g) + " 삭제"); return; }
        const clean = {};
        Object.keys(val || {}).slice(0, 500).forEach(k => { const v = String(val[k] == null ? "" : val[k]); if (v !== "") clean[String(k).slice(0, 80)] = v.slice(0, 20000); });
        if (/^(vat|inc|corp)\|/.test(g) && !canApprove(who)) {
          let oj = {}; try { oj = JSON.parse(String(oldJsonOf(key) || "{}")); } catch (e) {}
          Object.keys(clean).forEach(k => { if (/^(vat|inc|corp)\|[^|]+\|(s2|rej)$/.test(k) && String(clean[k]) !== String(oj[k] || "")) throw fail("대표세무사 결재·반려는 대표세무사만 체크할 수 있습니다. (해제는 누구나 할 수 있습니다)"); });
        }
        const json = JSON.stringify(clean);
        if (json.length > CELL_MAX) throw fail("한 화면에 적은 내용이 너무 깁니다. 메모를 나눠 적거나 줄여 주세요. (" + groupLabel(g) + ")");
        const values = [id, g, json, who, now];
        if (row) cd.getRange(row, 1, 1, CD_COLS.length).setValues([values]); else append.push(values);
        changed.push(groupLabel(g));
      });
      o.periods.hist = histPush(o.periods.hist, who, now, changed.length ? changed : ["저장"]);
      hist[id] = o.periods.hist;
      cl.getRange(ci + 2, 1, 1, CL_COLS.length).setValues([clRow(id, o, who, now)]);
      clRows[ci] = clRow(id, o, who, now);
      logs.push([now, who, id, o.name, changed.join(", ") || "저장"]);
    });
    if (logs.length) { const ls = clSheet(LOG_SHEET, LOG_COLS); ls.getRange(ls.getLastRow() + 1, 1, logs.length, LOG_COLS.length).setValues(logs); }
    if (metaChanged) clCacheClear();
    if (append.length) cd.getRange(cd.getLastRow() + 1, 1, append.length, CD_COLS.length).setValues(append);
    del.sort((a, b) => b - a).forEach(r => cd.deleteRow(r));
    return { ok: true, by: who, at: now, hist: hist };
  });
}

function clientsDelete(req, who) {
  const id = Number(req.id);
  return withLock(() => {
    const cl = clSheet(CL_SHEET, CL_COLS), cd = clSheet(CD_SHEET, CD_COLS);
    const rows = clAll(cl, CL_COLS.length), i = rows.findIndex(r => Number(r[0]) === id);
    if (i < 0) return { ok: true };
    const name = String(rows[i][1] || "");
    cl.deleteRow(i + 2);
    const dr = clAll(cd, CD_COLS.length);
    for (let j = dr.length - 1; j >= 0; j--) if (Number(dr[j][0]) === id) cd.deleteRow(j + 2);
    clLog(who, id, name, "업체 삭제");
    clCacheClear();
    return { ok: true };
  });
}

// ── 접속 토큰 (HMAC 서명, 이름 포함) ──────────────────────────

function hmac(secret, msg) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(msg, secret, Utilities.Charset.UTF_8)).replace(/=+$/, "");
}
// ── 직원이 직접 정하는 비밀번호: "직원비밀번호" 탭에 솔트와 해시만 저장한다 (비밀번호 원문은 저장하지 않는다)
const PW_SHEET = "직원비밀번호", PW_COLS = ["이름", "솔트", "해시", "변경일시"];
function pwHash(salt, pw) {
  let h = String(pw);
  for (let i = 0; i < 300; i++) h = hmac(salt, h);
  return h;
}
function pwRecord(name) {
  if (!name) return null;
  const sh = clSheet(PW_SHEET, PW_COLS), last = sh.getLastRow();
  if (last < 2) return null;
  const rows = sh.getRange(2, 1, last - 1, 3).getValues();
  for (let i = 0; i < rows.length; i++) if (String(rows[i][0]) === name) return { row: i + 2, salt: String(rows[i][1]), hash: String(rows[i][2]) };
  return null;
}
function pwCheck(rec, pw) { return !!rec && safeEqual(pwHash(rec.salt, pw), rec.hash); }
// 이 비밀번호를 쓰는 직원들의 이름 목록(정상이면 한 명). 직원이 직접 정한 비밀번호(시트)가 있으면 그것만, 없으면 스크립트 속성의 것을 본다.
// 직원이 없고 공용 비밀번호(STAFF_PASSWORD)만 있으면 이름 없는 로그인("")이 된다.
function pwMatches(pw, p) {
  const users = parseUsers(p.STAFF_USERS), names = Object.keys(users), hit = [], rec = {};
  const sh = clSheet(PW_SHEET, PW_COLS), last = sh.getLastRow();
  (last < 2 ? [] : sh.getRange(2, 1, last - 1, 3).getValues()).forEach(r => {
    const n = String(r[0]);
    if (names.indexOf(n) < 0) return; // 명단에 없는 이름의 기록은 무시한다
    rec[n] = 1;
    if (safeEqual(pwHash(String(r[1]), pw), String(r[2]))) hit.push(n);
  });
  names.forEach(n => { if (!rec[n] && safeEqual(pw, users[n])) hit.push(n); });
  if (!names.length && p.STAFF_PASSWORD && safeEqual(pw, p.STAFF_PASSWORD)) hit.push("");
  return hit;
}
// 비밀번호만으로 들어오므로 틀릴 때마다 조금씩 더 기다리게 한다(10분 동안의 실패 횟수 기준, 최대 6초)
function loginDelay() {
  let n = 1;
  try { const c = CacheService.getScriptCache(); n = Number(c.get("lf") || 0) + 1; c.put("lf", String(n), 600); } catch (e) {}
  Utilities.sleep(Math.min(1000 + n * 300, 6000));
}
function pwCurrentOk(name, pw, p) { return pwMatches(pw, p).indexOf(name) >= 0; }
function passwordChange(req, who, p) {
  if (!who) throw fail("직원 이름으로 로그인한 경우에만 비밀번호를 바꿀 수 있습니다.");
  const cur = typeof req.current === "string" ? req.current : "", next = typeof req.next === "string" ? req.next : "";
  if (next.length < 8 || next.length > 64) throw fail("새 비밀번호는 8자 이상 64자 이하로 정해 주세요.");
  if (next === cur) throw fail("새 비밀번호가 현재 비밀번호와 같습니다.");
  if (!pwCurrentOk(who, cur, p)) { loginDelay(); throw fail("현재 비밀번호가 맞지 않습니다.", 400); }
  if (pwMatches(next, p).length) throw fail("다른 비밀번호로 정해 주세요. 이 비밀번호는 쓸 수 없습니다."); // 비밀번호만으로 로그인하므로 서로 달라야 한다
  return withLock(() => {
    const salt = Utilities.getUuid ? Utilities.getUuid() : String(Math.random()), hash = pwHash(salt, next), now = new Date().toISOString();
    const sh = clSheet(PW_SHEET, PW_COLS), rec = pwRecord(who), vals = [[who, salt, hash, now]];
    if (rec) sh.getRange(rec.row, 1, 1, PW_COLS.length).setValues(vals); else sh.getRange(sh.getLastRow() + 1, 1, 1, PW_COLS.length).setValues(vals);
    clLog(who, "", "", "비밀번호 변경");
    return { ok: true };
  });
}
function safeEqual(a, b) {
  const x = hmac("cmp", a), y = hmac("cmp", b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.min(x.length, y.length); i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}
// 토큰 모양: 만료시각.직원이름(URL 인코딩).서명  (직원 명단이 바뀌어 이름이 없어지면 그 토큰은 무효)
function signToken(secret, user) {
  const exp = String(Date.now() + TOKEN_HOURS * 3600e3), n = encodeURIComponent(user || "").replace(/\./g, "%2E");
  return exp + "." + n + "." + hmac(secret, exp + "." + n);
}
function checkToken(token, secret) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3 || !secret || Number(parts[0]) < Date.now()) return null;
  if (!safeEqual(parts[2], hmac(secret, parts[0] + "." + parts[1]))) return null;
  let name = "";
  try { name = decodeURIComponent(parts[1]); } catch (e) { return null; }
  if (name && PEOPLE.indexOf(name) < 0) return null;
  return { user: name };
}

// 스크립트 편집기에서 한 번 실행하면 시트 탭을 만들고 권한 승인 창을 띄운다
function setup() {
  clSheet(CL_SHEET, CL_COLS); clSheet(CD_SHEET, CD_COLS); clSheet(LOG_SHEET, LOG_COLS); clSheet(TPL_SHEET, TPL_COLS);
  clSheet(AR_SHEET, AR_COLS); clSheet(AC_SHEET, AC_COLS); clSheet(AJ_SHEET, AJ_COLS); clSheet(AH_SHEET, AH_COLS);
  const p = props();
  Logger.log("SESSION_SECRET: " + (p.SESSION_SECRET ? "있음" : "없음") + " / STAFF_PASSWORD: " + (p.STAFF_PASSWORD ? "있음" : "없음") + " / STAFF_USERS: " + Object.keys(parseUsers(p.STAFF_USERS)).length + "명");
}

// ── 자동분개 (위하고 자동 입력용 규칙·업체 설정·작업 대기열) ──────────
// 자동분개규칙 : 공통 규칙 한 줄 = 한 행 (업무: 전표·인건비·통장분개). 여러 명이 동시에 고쳐도 서로 덮어쓰지 않는다.
// 자동분개업체 : 업체별 기장의 업체id 한 곳당 한 행. 업종·직원유무·차량공제·특이사항·업체별 규칙·마지막 처리일을 JSON으로 둔다.
// 자동분개작업 : 직원이 요청한 작업 대기열. 크롬 확장프로그램(2단계)이 auto.jobNext 로 하나씩 가져가고 auto.jobDone 으로 결과를 남긴다.
// 자동분개이력 : 누가·언제·무엇을·어떻게(이전 값 → 새 값) 바꿨는지 한 줄씩. 화면에서 지울 수 없다.
const AR_SHEET = "자동분개규칙", AR_COLS = ["id", "업무", "내용", "작성자", "작성일시", "수정자", "수정일시"];
const AC_SHEET = "자동분개업체", AC_COLS = ["업체id", "업체명", "설정", "수정자", "수정일시"];
const AJ_SHEET = "자동분개작업", AJ_COLS = ["id", "업체id", "업체명", "작업", "상태", "요청자", "요청일시", "처리자", "처리일시", "메시지"];
const AH_SHEET = "자동분개이력", AH_COLS = ["일시", "수정자", "구분", "대상id", "대상", "항목", "이전", "이후"];
const AUTO_TASKS = ["전표", "인건비", "통장분개"];
const AUTO_EMP = ["근로", "사업", "일용", "없음"];
const AUTO_JOB_ST = ["대기", "진행중", "완료", "실패"];
const AUTO_TEXT_MAX = 20000;

function autoS(v, n) { return String(v == null ? "" : v).slice(0, n); }
function autoNewId(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function autoTask(t) { if (AUTO_TASKS.indexOf(t) < 0) throw fail("업무 구분이 올바르지 않습니다."); return t; }
function autoParse(v) { try { const d = JSON.parse(String(v || "{}")); return d && typeof d === "object" ? d : {}; } catch (e) { return {}; } }
function autoLog(rows) {
  if (!rows.length) return;
  const sh = clSheet(AH_SHEET, AH_COLS);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, AH_COLS.length).setValues(rows.map(r => r.map(v => autoS(v, AUTO_TEXT_MAX))));
}
// 업체 설정은 정해진 칸만 받는다
function autoClean(d) {
  const o = {}, emp = {}, rb = {}, last = {};
  d = d || {};
  o.industry = autoS(d.industry, 60).trim();
  AUTO_EMP.forEach(k => { if (d.emp && d.emp[k]) emp[k] = true; });
  if (emp["없음"]) { AUTO_EMP.forEach(k => { if (k !== "없음") delete emp[k]; }); }
  o.emp = emp;
  o.vehicle = d.vehicle === "해당" || d.vehicle === "없음" ? d.vehicle : "";
  o.note = autoS(d.note, 2000);
  AUTO_TASKS.forEach(t => { const v = autoS(d.rulesBy && d.rulesBy[t], AUTO_TEXT_MAX); if (v.trim()) rb[t] = v; });
  o.rulesBy = rb;
  AUTO_TASKS.forEach(t => { const v = autoS(d.last && d.last[t], 30); if (v) last[t] = v; });
  o.last = last;
  return o;
}
const AUTO_FIELD_L = { industry: "업종", emp: "직원유무", vehicle: "차량공제", note: "특이사항" };
function autoEmpText(e) { return AUTO_EMP.filter(k => e && e[k]).join("·"); }
function autoClients() {
  const m = {};
  clClientRows().map(clRowToItem).forEach(c => { m[c.id] = c; });
  return m;
}
function autoSettingsRows() {
  const sh = clSheet(AC_SHEET, AC_COLS), out = {};
  clAll(sh, AC_COLS.length).forEach((r, i) => { const id = Number(r[0]); if (id) out[id] = { row: i + 2, data: autoClean(autoParse(r[2])), by: String(r[3] || ""), at: iso(r[4]) }; });
  return out;
}
function autoRuleRows() {
  const sh = clSheet(AR_SHEET, AR_COLS);
  return clAll(sh, AR_COLS.length).map((r, i) => ({ row: i + 2, id: String(r[0]), cat: String(r[1]), text: String(r[2]), createdBy: String(r[3] || ""), createdAt: iso(r[4]), by: String(r[5] || ""), at: iso(r[6]) })).filter(r => r.id);
}
function autoJobRows() {
  const sh = clSheet(AJ_SHEET, AJ_COLS);
  return clAll(sh, AJ_COLS.length).map((r, i) => {
    let tasks = []; try { tasks = JSON.parse(String(r[3] || "[]")); } catch (e) {}
    return { row: i + 2, id: String(r[0]), clientId: Number(r[1]), name: String(r[2] || ""), tasks: Array.isArray(tasks) ? tasks : [], status: String(r[4] || "대기"), by: String(r[5] || ""), at: iso(r[6]), doneBy: String(r[7] || ""), doneAt: iso(r[8]), message: String(r[9] || "") };
  }).filter(j => j.id);
}
function autoJobOut(j) { const o = Object.assign({}, j); delete o.row; return o; }
function autoRuleOut(r) { const o = Object.assign({}, r); delete o.row; return o; }

// 첫 화면: 업체 목록(업체별 기장 명단), 업체별 설정, 공통 규칙, 최근 작업
function autoLoad(who) {
  const clients = clClientRows().map(clRowToItem).map(c => ({ id: c.id, name: c.name, type: c.type, owner: c.owner, svc: c.svc, status: c.status, tf: c.periods && c.periods.tf ? 1 : 0 }));
  const set = autoSettingsRows(), settings = {};
  Object.keys(set).forEach(id => { settings[id] = Object.assign({ by: set[id].by, at: set[id].at }, set[id].data); });
  const jobs = autoJobRows().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100).map(autoJobOut);
  return { clients: clients, settings: settings, rules: autoRuleRows().map(autoRuleOut), jobs: jobs, people: PEOPLE, admin: progressAdmin(who), me: who };
}

// 공통 규칙 추가·수정. base(고치기 전 내용)를 함께 보내면, 그 사이 다른 직원이 고친 경우 덮어쓰지 않고 알려준다.
function autoRuleSave(req, who) {
  const text = autoS(req.text, AUTO_TEXT_MAX).trim(), id = autoS(req.id, 40);
  if (!text) throw fail("규칙 내용을 입력하세요.");
  return withLock(() => {
    const sh = clSheet(AR_SHEET, AR_COLS), now = new Date().toISOString();
    if (!id) {
      const cat = autoTask(String(req.cat || "")), nid = autoNewId("r");
      sh.getRange(sh.getLastRow() + 1, 1, 1, AR_COLS.length).setValues([[nid, cat, text, who, now, who, now]]);
      autoLog([[now, who, "공통규칙", nid, cat, "추가", "", text]]);
      return { rule: { id: nid, cat: cat, text: text, createdBy: who, createdAt: now, by: who, at: now } };
    }
    const r = autoRuleRows().filter(x => x.id === id)[0];
    if (!r) throw fail("이미 지워진 규칙입니다. 새로고침해 주세요.", 404);
    if (typeof req.base === "string" && req.base !== r.text) { const e = fail("다른 직원(" + (r.by || "알 수 없음") + ")이 먼저 고친 규칙입니다. 최신 내용을 불러왔으니 확인 후 다시 고쳐 주세요.", 409); throw e; }
    if (r.text === text) return { rule: autoRuleOut(r) };
    sh.getRange(r.row, 3, 1, 1).setValues([[text]]);
    sh.getRange(r.row, 6, 1, 2).setValues([[who, now]]);
    autoLog([[now, who, "공통규칙", id, r.cat, "수정", r.text, text]]);
    r.text = text; r.by = who; r.at = now;
    return { rule: autoRuleOut(r) };
  });
}
function autoRuleDelete(req, who) {
  const id = autoS(req.id, 40);
  return withLock(() => {
    const r = autoRuleRows().filter(x => x.id === id)[0];
    if (!r) return { ok: true };
    clSheet(AR_SHEET, AR_COLS).deleteRow(r.row);
    autoLog([[new Date().toISOString(), who, "공통규칙", id, r.cat, "삭제", r.text, ""]]);
    return { ok: true };
  });
}

// 업체 설정 일부 고치기. patch: { industry?, emp?, vehicle?, note?, rulesBy?: { 업무: 내용 } }
// base: 고치기 전 값 { rulesBy?: { 업무: 내용 } } — 업체별 규칙은 그 사이 다른 직원이 고쳤으면 덮어쓰지 않는다.
function autoCoSave(req, who) {
  const id = Math.round(Number(req.clientId)), patch = req.patch || {}, base = req.base || {};
  if (!(id > 0)) throw fail("업체를 확인하세요.");
  return withLock(() => {
    const c = autoClients()[id];
    if (!c) throw fail("업체별 기장 명단에 없는 업체입니다. 새로고침해 주세요.", 404);
    const all = autoSettingsRows(), cur = all[id] ? all[id].data : autoClean({}), next = autoClean(JSON.parse(JSON.stringify(cur)));
    const now = new Date().toISOString(), logs = [];
    Object.keys(AUTO_FIELD_L).forEach(k => { if (k in patch) next[k] = patch[k]; });
    if (patch.rulesBy) AUTO_TASKS.forEach(t => {
      if (!(t in patch.rulesBy)) return;
      if (base.rulesBy && typeof base.rulesBy[t] === "string" && base.rulesBy[t] !== (cur.rulesBy[t] || "")) throw fail("다른 직원이 먼저 고친 " + t + " 규칙입니다. 최신 내용을 불러왔으니 확인 후 다시 고쳐 주세요.", 409);
      next.rulesBy[t] = patch.rulesBy[t];
    });
    const clean = autoClean(next);
    Object.keys(AUTO_FIELD_L).forEach(k => {
      const a = k === "emp" ? autoEmpText(cur.emp) : cur[k], b = k === "emp" ? autoEmpText(clean.emp) : clean[k];
      if (String(a || "") !== String(b || "")) logs.push([now, who, "업체설정", id, c.name, AUTO_FIELD_L[k], a || "", b || ""]);
    });
    AUTO_TASKS.forEach(t => { const a = cur.rulesBy[t] || "", b = clean.rulesBy[t] || ""; if (a !== b) logs.push([now, who, "업체규칙", id, c.name, t, a, b]); });
    if (!logs.length) return { settings: Object.assign({ by: all[id] ? all[id].by : "", at: all[id] ? all[id].at : "" }, cur) };
    const sh = clSheet(AC_SHEET, AC_COLS), vals = [[id, c.name, JSON.stringify(clean), who, now]];
    if (all[id]) sh.getRange(all[id].row, 1, 1, AC_COLS.length).setValues(vals); else sh.getRange(sh.getLastRow() + 1, 1, 1, AC_COLS.length).setValues(vals);
    autoLog(logs);
    return { settings: Object.assign({ by: who, at: now }, clean) };
  });
}

// 수정 이력: 최신순. kind(공통규칙·업체설정·업체규칙·작업), target(대상id)로 좁힐 수 있다.
function autoHistory(req) {
  const sh = clSheet(AH_SHEET, AH_COLS), last = sh.getLastRow(), lim = Math.min(Math.max(Number(req.limit) || 100, 1), 300);
  const kind = autoS(req.kind, 20), target = autoS(req.target, 40), out = [];
  if (last < 2) return { items: out };
  // 최근 것부터 읽는다(이력이 쌓여도 느려지지 않게 2000줄씩)
  for (let end = last; end >= 2 && out.length < lim; end -= 2000) {
    const start = Math.max(2, end - 1999), rows = sh.getRange(start, 1, end - start + 1, AH_COLS.length).getValues();
    for (let i = rows.length - 1; i >= 0 && out.length < lim; i--) {
      const r = rows[i];
      if (kind && String(r[2]) !== kind) continue;
      if (target && String(r[3]) !== target) continue;
      out.push({ at: iso(r[0]), by: String(r[1] || ""), kind: String(r[2]), target: String(r[3]), name: String(r[4] || ""), field: String(r[5] || ""), before: String(r[6] || ""), after: String(r[7] || "") });
    }
  }
  return { items: out };
}

// 작업 요청: items [{ clientId, tasks: ["전표", …] }]. 같은 업체·업무가 이미 대기/진행중이면 그 업무는 건너뛴다.
function autoJobAdd(req, who) {
  const items = (Array.isArray(req.items) ? req.items : []).slice(0, 200);
  return withLock(() => {
    const cl = autoClients(), busy = {}, now = new Date().toISOString(), add = [], logs = [];
    autoJobRows().forEach(j => { if (j.status === "대기" || j.status === "진행중") j.tasks.forEach(t => { busy[j.clientId + "|" + t] = 1; }); });
    items.forEach((it, i) => {
      const id = Math.round(Number(it && it.clientId)), c = cl[id]; if (!c) return;
      const tasks = (Array.isArray(it.tasks) ? it.tasks : []).filter((t, k, a) => AUTO_TASKS.indexOf(t) >= 0 && a.indexOf(t) === k && !busy[id + "|" + t]);
      if (!tasks.length) return;
      const jid = autoNewId("j") + i;
      add.push([jid, id, c.name, JSON.stringify(tasks), "대기", who, now, "", "", ""]);
      logs.push([now, who, "작업", jid, c.name, "요청", "", tasks.join("·")]);
    });
    if (add.length) { const sh = clSheet(AJ_SHEET, AJ_COLS); sh.getRange(sh.getLastRow() + 1, 1, add.length, AJ_COLS.length).setValues(add); }
    autoLog(logs);
    return { added: add.length, jobs: add.map(r => ({ id: r[0], clientId: r[1], name: r[2], tasks: JSON.parse(r[3]), status: "대기", by: who, at: now, doneBy: "", doneAt: "", message: "" })) };
  });
}
// 대기 중인 작업 취소, 끝난 작업(완료·실패) 목록에서 지우기
function autoJobRemove(req, who) {
  const id = autoS(req.id, 40);
  return withLock(() => {
    const j = autoJobRows().filter(x => x.id === id)[0];
    if (!j) return { ok: true };
    if (j.status === "진행중") throw fail("진행 중인 작업은 지울 수 없습니다.");
    clSheet(AJ_SHEET, AJ_COLS).deleteRow(j.row);
    if (j.status === "대기") autoLog([[new Date().toISOString(), who, "작업", id, j.name, "요청 취소", j.tasks.join("·"), ""]]);
    return { ok: true };
  });
}
// 크롬 확장프로그램용: 가장 오래된 대기 작업 하나를 진행중으로 바꾸고, 처리에 필요한 업체 설정과 공통 규칙을 함께 내려준다.
function autoJobNext(req, who) {
  return withLock(() => {
    const jobs = autoJobRows().filter(j => j.status === "대기").sort((a, b) => a.at.localeCompare(b.at));
    const only = Math.round(Number(req.clientId) || 0), j = jobs.filter(x => !only || x.clientId === only)[0];
    if (!j) return { job: null };
    const now = new Date().toISOString(), sh = clSheet(AJ_SHEET, AJ_COLS);
    sh.getRange(j.row, 5, 1, 1).setValues([["진행중"]]);
    sh.getRange(j.row, 8, 1, 2).setValues([[who, now]]);
    j.status = "진행중"; j.doneBy = who; j.doneAt = now;
    return autoJobContext(j);
  });
}
function autoJobContext(j) {
  const c = autoClients()[j.clientId] || {}, set = autoSettingsRows()[j.clientId];
  const rules = autoRuleRows().filter(r => j.tasks.indexOf(r.cat) >= 0).map(r => ({ id: r.id, cat: r.cat, text: r.text }));
  return { job: autoJobOut(j), client: { id: j.clientId, name: c.name || j.name, type: c.type || "", owner: c.owner || "", svc: c.svc || "", tf: c.periods && c.periods.tf ? 1 : 0 }, settings: set ? set.data : autoClean({}), rules: rules };
}
// 작업 하나의 내용(업체 설정·공통 규칙)만 다시 받기 (상태는 바꾸지 않음)
function autoJobGet(req) {
  const j = autoJobRows().filter(x => x.id === autoS(req.id, 40))[0];
  if (!j) throw fail("없는 작업입니다.", 404);
  return autoJobContext(j);
}
// 작업 결과 기록. ok=true면 완료, 아니면 실패. done(끝낸 업무 목록)을 주면 그 업무만 마지막 처리일을 오늘로 바꾼다(없으면 작업의 모든 업무).
function autoJobDone(req, who) {
  const id = autoS(req.id, 40), ok = !!req.ok, msg = autoS(req.message, 2000);
  return withLock(() => {
    const j = autoJobRows().filter(x => x.id === id)[0];
    if (!j) throw fail("없는 작업입니다.", 404);
    const now = new Date().toISOString(), sh = clSheet(AJ_SHEET, AJ_COLS), st = ok ? "완료" : "실패";
    sh.getRange(j.row, 5, 1, 1).setValues([[st]]);
    sh.getRange(j.row, 8, 1, 3).setValues([[who, now, msg]]);
    const logs = [[now, who, "작업", id, j.name, st, "", j.tasks.join("·") + (msg ? " / " + msg : "")]];
    const done = Array.isArray(req.done) ? req.done.filter(t => j.tasks.indexOf(t) >= 0) : (ok ? j.tasks : []);
    if (done.length) {
      const all = autoSettingsRows(), cur = all[j.clientId] ? all[j.clientId].data : autoClean({}), as = clSheet(AC_SHEET, AC_COLS);
      done.forEach(t => { logs.push([now, who, "업체설정", j.clientId, j.name, "마지막 처리일(" + t + ")", cur.last[t] || "", now]); cur.last[t] = now; });
      const vals = [[j.clientId, j.name, JSON.stringify(autoClean(cur)), who, now]];
      if (all[j.clientId]) as.getRange(all[j.clientId].row, 1, 1, AC_COLS.length).setValues(vals); else as.getRange(as.getLastRow() + 1, 1, 1, AC_COLS.length).setValues(vals);
    }
    autoLog(logs);
    j.status = st; j.doneBy = who; j.doneAt = now; j.message = msg;
    return { job: autoJobOut(j) };
  });
}

// 예전 자동분개 관리 화면(claude.ai)에서 내보낸 자료 가져오기. 신고리스트 삭제와 같이 PROGRESS_ADMINS에 적힌 사람만.
// rules: [{ id, cat, text, createdAt }] — 같은 id가 있으면 건너뛴다.
// companies: [{ name, settings }] — 업체별 기장 명단에서 이름으로 찾아 넣는다. 이미 설정이 있는 업체는 비어 있는 칸만 채운다.
function autoImport(req, who) {
  if (!progressAdmin(who)) throw fail("가져오기는 지정된 담당자만 할 수 있습니다.", 403);
  const rules = (Array.isArray(req.rules) ? req.rules : []).slice(0, 2000), cos = (Array.isArray(req.companies) ? req.companies : []).slice(0, 2000);
  return withLock(() => {
    const now = new Date().toISOString(), logs = [];
    const rs = clSheet(AR_SHEET, AR_COLS), have = {};
    autoRuleRows().forEach(r => { have[r.id] = 1; });
    const addR = [];
    rules.forEach(r => {
      const id = autoS(r && r.id, 40).replace(/[^A-Za-z0-9_-]/g, ""), cat = String(r && r.cat || ""), text = autoS(r && r.text, AUTO_TEXT_MAX).trim();
      if (!id || have[id] || AUTO_TASKS.indexOf(cat) < 0 || !text) return;
      have[id] = 1; addR.push([id, cat, text, who, autoS(r.createdAt, 30) || now, who, now]);
    });
    if (addR.length) rs.getRange(rs.getLastRow() + 1, 1, addR.length, AR_COLS.length).setValues(addR);
    if (addR.length) logs.push([now, who, "공통규칙", "", "", "가져오기", "", addR.length + "개"]);
    const byKey = {}, dup = {};
    clClientRows().map(clRowToItem).forEach(c => { const k = clNameKey(c.name); if (byKey[k]) dup[k] = 1; byKey[k] = c; });
    const all = autoSettingsRows(), as = clSheet(AC_SHEET, AC_COLS), unmatched = [], addC = [];
    let filled = 0;
    cos.forEach(x => {
      const name = autoS(x && x.name, 100), k = clNameKey(name), c = byKey[k];
      if (!c || dup[k]) { if (name) unmatched.push(name + (dup[k] ? " (같은 이름 여러 곳)" : "")); return; }
      const src = autoClean(x.settings), ex = all[c.id];
      let merged = src;
      if (ex) { // 이미 있는 값은 그대로 두고 빈 칸만 채운다
        merged = ex.data;
        ["industry", "vehicle", "note"].forEach(f => { if (!merged[f] && src[f]) merged[f] = src[f]; });
        if (!autoEmpText(merged.emp)) merged.emp = src.emp;
        AUTO_TASKS.forEach(t => { if (!merged.rulesBy[t] && src.rulesBy[t]) merged.rulesBy[t] = src.rulesBy[t]; if (!merged.last[t] && src.last[t]) merged.last[t] = src.last[t]; });
        as.getRange(ex.row, 1, 1, AC_COLS.length).setValues([[c.id, c.name, JSON.stringify(autoClean(merged)), who, now]]);
      } else { addC.push([c.id, c.name, JSON.stringify(src), who, now]); all[c.id] = { row: -1, data: src }; }
      filled++;
    });
    if (addC.length) as.getRange(as.getLastRow() + 1, 1, addC.length, AC_COLS.length).setValues(addC);
    if (filled) logs.push([now, who, "업체설정", "", "", "가져오기", "", filled + "곳"]);
    autoLog(logs);
    return { rules: addR.length, companies: filled, unmatched: unmatched };
  });
}
