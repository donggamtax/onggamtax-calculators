// 동감 세무회계 직원 전용 서버 — 자동분개 부분 (Auto.gs)
// 같은 Apps Script 프로젝트 안의 두 번째 파일입니다. Code.gs의 로그인·시트 함수(clSheet, withLock, fail …)를 그대로 씁니다.
// Apps Script 편집기 왼쪽 "파일" 옆 + → 스크립트 → 이름을 Auto 로 만들고 이 내용을 붙여 넣으세요.

function autoRoute(action, req, who) {
  switch (action) {
    case "auto.load": return autoLoad(who);
    case "auto.ruleSave": return autoRuleSave(req, who);
    case "auto.ruleDelete": return autoRuleDelete(req, who);
    case "auto.coSave": return autoCoSave(req, who);
    case "auto.history": return autoHistory(req);
    case "auto.jobAdd": return autoJobAdd(req, who);
    case "auto.jobRemove": return autoJobRemove(req, who);
    case "auto.jobReset": return autoJobReset(req, who);
    case "auto.jobNext": return autoJobNext(req, who);
    case "auto.jobGet": return autoJobGet(req);
    case "auto.jobDone": return autoJobDone(req, who);
    case "auto.import": return autoImport(req, who);
  }
  throw fail("없는 요청입니다.", 404);
}
function autoSetup() { clSheet(AR_SHEET, AR_COLS); clSheet(AC_SHEET, AC_COLS); clSheet(AJ_SHEET, AJ_COLS); clSheet(AH_SHEET, AH_COLS); }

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
const AUTO_STUCK_MS = 3600e3; // 진행중이 된 지 1시간이 넘으면 멈춘 것으로 본다
function autoStuck(j) { const t = new Date(j.doneAt).getTime(); return j.status === "진행중" && !(Date.now() - t < AUTO_STUCK_MS); }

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
  const out = withLock(() => {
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
  if (out.added) autoFireClaude();
  return out;
}
// 작업이 새로 들어오면 Claude 예약 작업('자동분개 대기열 전표처리')을 바로 실행시킨다.
// 스크립트 속성 CLAUDE_ROUTINE_TOKEN(claude.ai 예약 작업의 API 토큰)이 없으면 아무것도 하지 않는다(매시간 확인만).
// 1시간 안에 시작한 진행 중 작업이 있거나 10분 안에 부른 적이 있으면 다시 부르지 않는다(크롬 하나로 한 업체씩 처리하므로).
const CLAUDE_ROUTINE_ID = "trig_01KACvWt1PevwYruusGoQ4nc";
function autoFireClaude() {
  try {
    const token = PropertiesService.getScriptProperties().getProperty("CLAUDE_ROUTINE_TOKEN");
    if (!token) return;
    if (autoJobRows().some(j => j.status === "진행중" && !autoStuck(j))) return;
    const cache = CacheService.getScriptCache();
    if (cache.get("claudeFired")) return;
    const res = UrlFetchApp.fetch("https://api.anthropic.com/v1/claude_code/routines/" + CLAUDE_ROUTINE_ID + "/fire", {
      method: "post", contentType: "application/json", muteHttpExceptions: true,
      headers: { Authorization: "Bearer " + token, "anthropic-version": "2023-06-01", "anthropic-beta": "experimental-cc-routine-2026-04-01" },
      payload: JSON.stringify({ text: "작업하기 버튼으로 새 작업이 들어왔습니다." })
    });
    if (res.getResponseCode() === 200) cache.put("claudeFired", "1", 600);
    else console.warn("Claude 실행 실패 " + res.getResponseCode() + " " + res.getContentText().slice(0, 300));
  } catch (e) { console.warn("Claude 실행 오류 " + e); }
}
// 멈춘 작업(1시간 넘게 진행중)을 다시 대기로 돌린다
function autoJobReset(req, who) {
  const id = autoS(req.id, 40);
  const out = withLock(() => {
    const j = autoJobRows().filter(x => x.id === id)[0];
    if (!j) throw fail("없는 작업입니다. 새로고침해 주세요.", 404);
    if (!autoStuck(j)) throw fail("시작한 지 1시간이 지난 진행중 작업만 다시 요청할 수 있습니다.");
    const sh = clSheet(AJ_SHEET, AJ_COLS);
    sh.getRange(j.row, 5, 1, 1).setValues([["대기"]]);
    sh.getRange(j.row, 8, 1, 3).setValues([["", "", ""]]);
    autoLog([[new Date().toISOString(), who, "작업", id, j.name, "멈춘 작업 다시 요청", "", j.tasks.join("·")]]);
    j.status = "대기"; j.doneBy = ""; j.doneAt = ""; j.message = "";
    return { job: autoJobOut(j) };
  });
  autoFireClaude();
  return out;
}
// 대기 중인 작업 취소, 끝난 작업(완료·실패)과 멈춘 작업을 목록에서 지우기
function autoJobRemove(req, who) {
  const id = autoS(req.id, 40);
  return withLock(() => {
    const j = autoJobRows().filter(x => x.id === id)[0];
    if (!j) return { ok: true };
    if (j.status === "진행중" && !autoStuck(j)) throw fail("진행 중인 작업은 시작한 지 1시간이 지나야 지울 수 있습니다.");
    clSheet(AJ_SHEET, AJ_COLS).deleteRow(j.row);
    if (j.status === "대기") autoLog([[new Date().toISOString(), who, "작업", id, j.name, "요청 취소", j.tasks.join("·"), ""]]);
    if (j.status === "진행중") autoLog([[new Date().toISOString(), who, "작업", id, j.name, "멈춘 작업 삭제", j.tasks.join("·"), ""]]);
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
