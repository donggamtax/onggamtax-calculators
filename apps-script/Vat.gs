// ── 부가세 신고 접수 (홈페이지 taxdg.com/vat/) ──────────────────────────────
// 손님이 홈페이지에서 남긴 접수를 이 구글 시트의 '부가세접수' 탭에 쌓고, 사무소 메일로 알림을 보낸다.
// 접수 기간: 12~1월(2기 확정), 6~7월(1기 확정). 기간 밖에는 서버가 접수를 받지 않는다.
// 홍보 문구·12월 이벤트 문구는 직원 페이지의 '신고 접수' 메뉴에서 고치고 스크립트 속성(VAT_PROMO, VAT_EVENT)에 저장한다.
// 알림 받을 메일: 스크립트 속성 VAT_NOTIFY_EMAIL(쉼표로 여러 개). 없으면 이 스크립트 주인 계정으로 보낸다.

const VAT_SHEET = "부가세접수";
const VAT_HEAD = ["접수일시", "신고기간", "상호", "사업자등록번호", "연락처", "과세유형", "12월 접수", "문의사항", "처리"];

// 지금(한국 시간) 접수하는 신고 기간 이름. 접수 기간이 아니면 "".
function vatPeriod(d) {
  const y = Number(Utilities.formatDate(d, "Asia/Seoul", "yyyy")), m = Number(Utilities.formatDate(d, "Asia/Seoul", "M"));
  if (m === 12) return y + "년 2기 확정";
  if (m === 1) return (y - 1) + "년 2기 확정";
  if (m === 6 || m === 7) return y + "년 1기 확정";
  return "";
}
function vatIsDec(d) { return Utilities.formatDate(d, "Asia/Seoul", "M") === "12"; }

// 공개: 접수 화면이 처음 열릴 때 부른다(로그인 없음)
function vatInfo(p) {
  const now = new Date(), period = vatPeriod(now), dec = vatIsDec(now);
  return { open: !!period, period: period, promo: String(p.VAT_PROMO || ""), event: dec ? String(p.VAT_EVENT || "") : "", dec: dec };
}

// 사업자등록번호 검증(국세청 검증 규칙)
function vatBizOk(n) {
  if (!/^\d{10}$/.test(n)) return false;
  const w = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let s = 0;
  for (let i = 0; i < 9; i++) s += Number(n[i]) * w[i];
  s += Math.floor(Number(n[8]) * 5 / 10);
  return (10 - (s % 10)) % 10 === Number(n[9]);
}
// 시트에 넣을 때 =, +, -, @ 로 시작하면 수식으로 읽히지 않게 앞에 ' 를 붙인다
function vatCell(v) { v = String(v == null ? "" : v); return /^[=+\-@]/.test(v) ? "'" + v : v; }

// 공개: 접수 보내기(로그인 없음). 장난 접수를 막으려고 숨은 칸·작성 시간·횟수를 확인한다.
function vatSubmit(req, p) {
  const now = new Date(), period = vatPeriod(now);
  if (!period) throw fail("지금은 부가세 신고 접수 기간이 아닙니다. 12~1월, 6~7월에 접수합니다.", 403);
  if (String(req.hp || "")) return { ok: true }; // 사람 눈에 안 보이는 칸이 채워졌으면 기계 접수로 보고 조용히 버린다
  const took = Number(req.took) || 0;
  if (took < 3000) throw fail("잠시 후 다시 보내 주세요.", 429);

  const name = String(req.name || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const biz = String(req.biz || "").replace(/[^\d]/g, "");
  const tel = String(req.tel || "").replace(/[^\d]/g, "");
  const kind = req.kind === "간이" ? "간이과세" : req.kind === "일반" ? "일반과세" : "";
  const memo = String(req.memo || "").replace(/\r/g, "").trim().slice(0, 1000);
  if (!name) throw fail("상호를 적어 주세요.");
  if (!vatBizOk(biz)) throw fail("사업자등록번호 10자리를 다시 확인해 주세요.");
  if (!/^0\d{8,10}$/.test(tel)) throw fail("연락처를 다시 확인해 주세요. (예: 010-1234-5678)");
  if (!kind) throw fail("간이과세자인지 일반과세자인지 골라 주세요.");
  if (req.agree !== true) throw fail("개인정보 수집·이용에 동의해 주세요.");

  // 같은 사업자번호는 10분에 한 번, 전체는 1시간에 60건까지
  const cache = CacheService.getScriptCache(), hourKey = "vat_n_" + Utilities.formatDate(now, "Asia/Seoul", "yyyyMMddHH");
  if (cache.get("vat_b_" + biz)) throw fail("이미 접수되었습니다. 확인 후 연락드리겠습니다.", 429);
  const cnt = Number(cache.get(hourKey) || 0);
  if (cnt >= 60) throw fail("접수가 많아 잠시 받지 못하고 있습니다. 전화로 연락 주세요.", 429);

  const bizF = biz.slice(0, 3) + "-" + biz.slice(3, 5) + "-" + biz.slice(5);
  const telF = tel.length === 11 ? tel.slice(0, 3) + "-" + tel.slice(3, 7) + "-" + tel.slice(7) : tel.startsWith("02") ? tel.replace(/^(02)(\d{3,4})(\d{4})$/, "$1-$2-$3") : tel.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");
  const dec = vatIsDec(now), when = Utilities.formatDate(now, "Asia/Seoul", "yyyy-MM-dd HH:mm");

  withLock(() => {
    const sh = progSheet(VAT_SHEET, VAT_HEAD);
    sh.appendRow([when, period, vatCell(name), bizF, telF, kind, dec ? "O" : "", vatCell(memo), ""]);
  });
  cache.put("vat_b_" + biz, "1", 600);
  cache.put(hourKey, String(cnt + 1), 3700);

  // 알림 메일(실패해도 접수는 시트에 남아 있으므로 손님에게는 오류를 보이지 않는다)
  try {
    const to = String(p.VAT_NOTIFY_EMAIL || "").trim() || Session.getEffectiveUser().getEmail();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const body = [
      "홈페이지에서 부가세 신고 접수가 들어왔습니다.", "",
      "신고기간: " + period, "상호: " + name, "사업자등록번호: " + bizF, "연락처: " + telF, "과세유형: " + kind,
      "12월 접수: " + (dec ? "예 (12월 이벤트 대상)" : "아니오"),
      "문의사항: " + (memo || "-"), "접수일시: " + when, "",
      "접수 목록(구글 시트): " + (ss ? ss.getUrl() + "#gid=" + progSheet(VAT_SHEET, VAT_HEAD).getSheetId() : "-"),
    ].join("\n");
    if (to) MailApp.sendEmail({ to: to, subject: "[부가세 접수] " + name + " (" + kind + ")" + (dec ? " · 12월" : ""), body: body, name: "동감 세무회계 홈페이지" });
  } catch (e) { console.error("vat mail: " + (e && e.stack || e)); }
  return { ok: true, period: period };
}

// 직원: 설정(홍보 문구·이벤트 문구)과 최근 접수 목록
function vatAdmin(p) {
  const sh = progSheet(VAT_SHEET, VAT_HEAD), last = sh.getLastRow(), ss = SpreadsheetApp.getActiveSpreadsheet();
  const n = Math.min(Math.max(last - 1, 0), 300);
  const rows = n ? sh.getRange(last - n + 1, 1, n, VAT_HEAD.length).getDisplayValues().reverse() : [];
  return {
    promo: String(p.VAT_PROMO || ""), event: String(p.VAT_EVENT || ""), period: vatPeriod(new Date()),
    head: VAT_HEAD, rows: rows, nums: rows.map((r, i) => last - i), total: Math.max(last - 1, 0),
    sheetUrl: ss ? ss.getUrl() + "#gid=" + sh.getSheetId() : "",
  };
}
// 직원: 접수 한 건의 '처리' 칸 고치기. 그 사이 시트에서 줄이 바뀌었으면 다른 손님의 칸에 적지 않도록 접수일시·사업자번호를 맞춰 본다
function vatStatus(req, who) {
  const row = Math.round(Number(req.row)), text = String(req.text == null ? "" : req.text).replace(/\s+/g, " ").trim().slice(0, 100);
  return withLock(() => {
    const sh = progSheet(VAT_SHEET, VAT_HEAD);
    const cur = row >= 2 && row <= sh.getLastRow() ? sh.getRange(row, 1, 1, VAT_HEAD.length).getDisplayValues()[0] : null;
    if (!cur || cur[0] !== String(req.when) || cur[3] !== String(req.biz)) throw fail("접수 목록이 바뀌었습니다. 이 메뉴를 다시 열어 주세요.", 409);
    if (cur[8] !== String(req.base == null ? "" : req.base)) throw fail("다른 사람이 먼저 '" + (cur[8] || "빈칸") + "'(으)로 고쳤습니다. 이 메뉴를 다시 열어 확인해 주세요.", 409);
    sh.getRange(row, 9).setValue(vatCell(text));
    clLog(who, "", cur[2], "부가세 접수 처리: " + (cur[8] || "빈칸") + " → " + (text || "빈칸"));
    return { text: text };
  });
}
function vatSettings(req) {
  const promo = String(req.promo == null ? "" : req.promo).replace(/\r/g, "").trim().slice(0, 3000);
  const event = String(req.event == null ? "" : req.event).replace(/\r/g, "").trim().slice(0, 1000);
  PropertiesService.getScriptProperties().setProperties({ VAT_PROMO: promo, VAT_EVENT: event });
  return { promo: promo, event: event };
}

// 처음 한 번: 편집기에서 이 함수를 골라 실행하면 메일 보내기 권한을 승인하는 창이 뜬다(접수 탭도 만들어진다).
function vatSetup() {
  progSheet(VAT_SHEET, VAT_HEAD);
  return MailApp.getRemainingDailyQuota();
}
