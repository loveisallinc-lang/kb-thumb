// 오케이포스 판매내역(Instinct가 읽어 협업 시트에 올린 것) → 매장 시트 '판매내역' 탭 (PC 없이, GitHub Actions)
// 사장님 12/9 확정: 오케이포스를 읽는 일은 Instinct 담당. 이 스크립트는 Instinct 결과를 PC 스크립트(okpos_sales.mjs)와 같은 형식으로 붙인다.
//  - 매장 시트 '오케이포스_수신' 탭(= 협업 시트 '오케이포스_판매내역'을 Claude가 옮긴 것): A 날짜(YYYY-MM-DD) / B 상품코드 / C 상품명 / D 수량 / E 실매출 / F 읽은 시각 / G 매핑코드
//    하루치 끝에 B='합계' 줄(D 수량 합계, E 실매출 합계) → 이 줄이 있어야 그 날을 붙임(합계와 다르면 안 붙이고 상태에 기록)
//    A칸이 날짜 없이 '합계'로 들어온 줄도, 직전 묶음 줄 합과 수량·금액이 정확히 같을 때만 그 날의 합계로 인정(아니면 안 붙이고 상태에 기록)
//  - 붙이는 칸: B 날짜 · I 상품코드(앞 0 없이) · J 상품명 · K 수량 · L 실매출 · X 이카운트 매핑코드, 실매출 큰 순
//  - 오늘 날짜는 읽은 시각이 22:10 이후일 때만(마감 전 중간값으로 붙이면 마감 매출이 빠짐)
//  - 붙인 뒤 fifo_fill.mjs(시트 [최종발주처 채우기] 버튼과 같은 계산)로 최종발주처 빈칸만 채움
// 선택: --dry 시트에 안 씀
import "./safe_log.mjs"; // 공개 저장소: 매출 금액이 실행 기록에 안 찍히게
import { GoogleAuth } from "google-auth-library";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fillBlanks } from "./fifo_fill.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const STORE = "1vWFB4rsdSX222ZPdiBlGNmLFVdezURCq8EEhxTJwNyM";
const LISTING = "13ZYdAxgHANOLGPnoi5biB-QdE5M25wFuEQmL8QzKNZo";
const COLLAB = "1tnx2fTO7aEc1XkgBrC2AjmMgE8ABkFgB__DamlX5Y1w";
const SRC_TAB = "오케이포스_수신"; // 매장 시트 안 받는 탭(Claude 예약이 협업 시트 '오케이포스_판매내역'에서 그대로 옮겨 둠 — 서비스 계정은 협업 시트 권한 없음)
const TAB = "판매내역", TAB_ID = 1873791002, FIRST = 6;
const DRY = process.argv.includes("--dry");

const auth = new GoogleAuth({ keyFile: process.env.SA_FILE || path.join(DIR, "sa.json"), scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
const req = async (url, method = "GET", params = {}, data) => (await (await auth.getClient()).request({ url, method, params, data })).data;
const vurl = (sid, r) => `https://sheets.googleapis.com/v4/spreadsheets/${sid}/values/${encodeURIComponent(r)}`;
const get = async (sid, r, render = "UNFORMATTED_VALUE") => (await req(vurl(sid, r), "GET", { valueRenderOption: render })).values || [];
async function put(sid, r, values, mode = "RAW") {
  if (DRY) return console.log(`DRY put ${r} (${values.length}행)`);
  await req(vurl(sid, r), "PUT", { valueInputOption: mode }, { values });
}
const kstNow = () => new Date(Date.now() + 9 * 3600e3).toISOString().replace("T", " ").slice(0, 16);
const serialOf = (ymd) => Math.round((Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400e3);
const ymdOf = (s) => new Date(Date.UTC(1899, 11, 30) + s * 86400e3).toISOString().slice(0, 10);
const num = (x) => { const k = Number(String(x ?? "").replace(/[^\d.-]/g, "")); return isNaN(k) ? 0 : k; };
function ymdOfCell(x) {
  if (typeof x === "number" && x > 40000) return ymdOf(Math.floor(x));
  const m = String(x ?? "").match(/(\d{2,4})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})/);
  if (!m) return "";
  let y = +m[1]; if (y < 100) y += 2000;
  return `${y}-${String(m[2]).padStart(2, "0")}-${String(m[3]).padStart(2, "0")}`;
}
function hhmmOf(x) {
  if (typeof x === "number") { const f = x % 1; const mins = Math.round(f * 1440); return mins; }
  const m = String(x ?? "").match(/(\d{1,2}):(\d{2})/);
  return m ? +m[1] * 60 + +m[2] : -1;
}
async function setStatus(text, todo) {
  try {
    await put(LISTING, "'자동화_상태'!A8:E8",
      [["오케이포스 판매내역", kstNow(), text, todo, "Instinct가 오케이포스를 읽어 협업 시트에 올리면 GitHub Actions가 매장 시트 판매내역에 붙임(12/9~, PC 없이)"]], "USER_ENTERED");
  } catch (e) { console.log("상태 기록 실패", e.message); }
}

async function ensureFormulaRows(endRow) {
  const meta = await req(`https://sheets.googleapis.com/v4/spreadsheets/${STORE}`, "GET", { fields: "sheets(properties(sheetId,gridProperties))" });
  const p = meta.sheets.find((s) => s.properties.sheetId === TAB_ID).properties.gridProperties;
  const rowCount = p.rowCount, colCount = p.columnCount, need = endRow + 200;
  if (rowCount >= need) {
    const c = await get(STORE, `'${TAB}'!C${endRow}`, "FORMULA");
    if (c[0] && String(c[0][0]).startsWith("=")) return;
  }
  // 수식이 들어 있는 마지막 줄(C열 기준)을 찾아 그 줄을 need까지 복사한다.
  // 시트 행 수(rowCount)를 기준으로 삼으면 누가 빈 행을 먼저 늘렸을 때 복사 범위가 거꾸로 되어 실패한다(12/12 사고).
  const colC = await get(STORE, `'${TAB}'!C1:C${rowCount}`, "FORMULA");
  let lastFormula = 0;
  colC.forEach((r, i) => { if (r[0] && String(r[0]).startsWith("=")) lastFormula = i + 1; });
  if (!lastFormula) throw new Error("판매내역 C열에서 수식 줄을 못 찾음");
  if (DRY) return console.log(`DRY 수식 줄 늘리기 → ${need}행 (수식 마지막 ${lastFormula}행)`);
  const requests = [];
  if (rowCount < need) requests.push({ appendDimension: { sheetId: TAB_ID, dimension: "ROWS", length: need - rowCount } });
  // 수식 복사: copyPaste는 필터로 숨겨진 줄이 범위에 있으면 거부되고(12/16 사고), 필터 해제는 보호 범위라 못 한다.
  // 그래서 수식 줄을 읽어 열마다 repeatCell로 깐다(시작 칸 기준으로 상대참조가 따라 움직임, 숨김 줄과 무관).
  if (lastFormula < need) {
    const colName = (n) => { let t = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) t = String.fromCharCode(65 + ((n - 1) % 26)) + t; return t; };
    const fr = (await get(STORE, `'${TAB}'!A${lastFormula}:${colName(colCount)}${lastFormula}`, "FORMULA"))[0] || [];
    fr.forEach((v, c) => {
      if (typeof v === "string" && v.startsWith("=")) requests.push({ repeatCell: {
        range: { sheetId: TAB_ID, startRowIndex: lastFormula - 1, endRowIndex: need, startColumnIndex: c, endColumnIndex: c + 1 },
        cell: { userEnteredValue: { formulaValue: v } }, fields: "userEnteredValue" } });
    });
  }
  if (requests.length) await req(`https://sheets.googleapis.com/v4/spreadsheets/${STORE}:batchUpdate`, "POST", {}, { requests });
}

async function main() {
  // 1) 매장 시트 마지막 날짜
  const colB = await get(STORE, `'${TAB}'!B${FIRST}:B`);
  let lastRow = 0, lastSerial = 0;
  colB.forEach((r, i) => { if (typeof r[0] === "number" && r[0] > 40000) { lastRow = FIRST + i; lastSerial = Math.max(lastSerial, r[0]); } });
  if (!lastRow) throw new Error("판매내역 탭에서 마지막 날짜를 못 찾음");

  // 2) 협업 시트 Instinct 결과 읽기 (날짜별로 묶음, 같은 날짜를 여러 번 올렸으면 마지막에 올린 묶음만)
  const src = await get(STORE, `'${SRC_TAB}'!A2:G`);
  const days = new Map(); // ymd -> {rows:[], total:null, readMin}
  let cur = null;
  const orphanTotals = []; // A칸에 날짜 없이 '합계'만 들어온 줄 중 날짜를 확신할 수 없어 쓰지 않은 것
  for (const r of src) {
    const ymd = ymdOfCell(r[0]); const code = String(r[1] ?? "").trim();
    // A칸이 '합계'인 줄(날짜 칸이 비거나 '합계'): 직전에 아직 안 닫힌 묶음의 줄 합과 수량·금액이 정확히 같을 때만 그 날의 합계로 인정(추측 금지)
    if (!ymd && String(r[0] ?? "").includes("합계")) {
      const q = num(r[3]), m = num(r[4]);
      const sq = cur && !cur.closed ? cur.rows.reduce((a, x) => a + x.qty, 0) : null, sm = cur && !cur.closed ? cur.rows.reduce((a, x) => a + x.amt, 0) : null;
      if (cur && !cur.closed && cur.rows.length && q === sq && m === sm) { cur.total = { qty: q, amt: m }; cur.readMin = Math.max(cur.readMin, hhmmOf(r[5])); cur.closed = true; }
      else orphanTotals.push(`A칸 '합계' 줄(${q}개 ${m.toLocaleString()}원)의 날짜를 확신할 수 없음`);
      continue;
    }
    if (!ymd || !code) continue;
    if (!cur || cur.ymd !== ymd || cur.closed) {
      cur = { ymd, rows: [], total: null, readMin: hhmmOf(r[5]), closed: false };
      days.set(ymd, cur); // 같은 날짜 새 묶음이면 덮어씀(최신 묶음 사용)
    }
    if (code.includes("합계")) { cur.total = { qty: num(r[3]), amt: num(r[4]) }; cur.readMin = Math.max(cur.readMin, hhmmOf(r[5])); cur.closed = true; continue; }
    cur.rows.push({ code, name: String(r[2] ?? "").trim(), qty: num(r[3]), amt: num(r[4]), map: String(r[6] ?? "").trim() });
  }

  const now = kstNow(), today = serialOf(now.slice(0, 10));
  const out = [], summary = [], publicSummary = [], problems = []; // summary는 시트용, publicSummary는 실행 기록용(금액·수량 없음)
  for (let s = lastSerial + 1; s <= today; s++) {
    const d = ymdOf(s), day = days.get(d);
    if (!day || !day.total) { if (s < today) problems.push(`${d.slice(5)} Instinct 결과 없음`); break; }
    if (s === today && day.readMin < 22 * 60 + 10) break; // 오늘은 마감 뒤 읽은 것만
    // 같은 상품 합치기
    const by = new Map();
    for (const r of day.rows) { if (!by.has(r.code)) by.set(r.code, { ...r }); else { const x = by.get(r.code); x.qty += r.qty; x.amt += r.amt; if (!x.map && r.map) x.map = r.map; } }
    const list = [...by.values()].filter((r) => r.qty !== 0 || r.amt !== 0).sort((a, b) => b.amt - a.amt || b.qty - a.qty);
    const q = list.reduce((a, r) => a + r.qty, 0), m = list.reduce((a, r) => a + r.amt, 0);
    if (q !== day.total.qty || m !== day.total.amt) { problems.push(`${d.slice(5)} 합계 안 맞음(줄 합 ${q}개 ${m.toLocaleString()}원 / 오케이포스 합계 ${day.total.qty}개 ${day.total.amt.toLocaleString()}원)`); break; }
    summary.push(`${d.slice(5)} ${list.length}종 ${q}개 ${m.toLocaleString()}원`); publicSummary.push(`${d.slice(5)} 합계 일치`);
    for (const r of list) out.push([s, r.code.replace(/^0+(?=\d)/, ""), r.name, r.qty, r.amt, r.map === "undefined" ? "" : r.map]);
  }
  if (orphanTotals.length) problems.push(...orphanTotals.map(() => "날짜 불명 합계 줄 있음(시트 A·B칸 확인 필요)"));
  console.log("요약:", publicSummary.join(" / ") || "붙일 날 없음", problems.join(" / "));
  if (!out.length) {
    if (problems.length) await setStatus(`대기: ${problems.join(" / ")}`, "Instinct 결과 확인 필요(Claude가 처리)");
    return;
  }

  // 3) 붙이기
  const start = lastRow + 1, end = start + out.length - 1;
  await ensureFormulaRows(end + 1);
  const chk = await get(STORE, `'${TAB}'!B${start}:L${end + 1}`);
  const busy = chk.findIndex((r) => (r[0] !== undefined && r[0] !== "") || (r[7] !== undefined && r[7] !== ""));
  if (busy >= 0) throw new Error(`${start + busy}행에 이미 값이 있어 붙이지 않음`);
  await put(STORE, `'${TAB}'!B${start}:B${end}`, out.map((r) => [r[0]]));
  await put(STORE, `'${TAB}'!I${start}:L${end}`, out.map((r) => [r[1], r[2], r[3], r[4]]));
  await put(STORE, `'${TAB}'!X${start}:X${end}`, out.map((r) => [r[5]]));
  const tail = chk[out.length] || [];
  if (!DRY && tail[9] !== undefined && tail[9] !== "" && !tail[7]) await put(STORE, `'${TAB}'!K${end + 1}:L${end + 1}`, [["", ""]]);
  console.log(`${start}~${end}행 붙임 (${out.length}줄)`);

  let fifo = "";
  await new Promise((r) => setTimeout(r, 8000));
  try { const k = await fillBlanks({ dry: DRY, log: console.log }); fifo = ` / 최종발주처 ${k}줄 채움`; }
  catch (e) { fifo = ` / 최종발주처 실패(${e.message})`; }
  const nm = out.filter((r) => !r[5]).length;
  await setStatus(`성공: ${summary.join(" / ")} → ${start}~${end}행${fifo}${nm ? ` / 매핑코드 없음 ${nm}줄` : ""}${problems.length ? ` / ${problems.join(" / ")}` : ""}`,
    fifo.includes("실패") ? "시트 [최종발주처 채우기] 버튼 한 번" : "없음");
}

main().catch(async (e) => { console.error("오류:", e.message); await setStatus(`오류: ${e.message}`, "확인 필요(Claude가 처리)"); process.exitCode = 1; });
