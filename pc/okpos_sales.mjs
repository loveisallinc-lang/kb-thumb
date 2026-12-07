// 오케이포스 상품별 판매내역 → 매장 시트 '판매내역' 탭 (사장님 PC에서 실행)
// 오케이포스 메뉴: 매출관리 > 매출현황 > 상품별 > 분류별상품 (하루씩 조회)
// 붙이는 칸: 날짜(B) · 상품코드(I) · 상품명(J) · 수량(K) · 실매출(L)  ← 사장님이 붙이던 칸 그대로
//   + X열 '이카운트 매핑코드'(오케이포스 MAP_PROD_CD, 사장님 12/7 지시: 이카운트 창고이동 표용, 매일 오케이포스에서 직접 받음)
//   나머지 칸(현재고·바코드·원가·수수료·마진 등)은 시트 수식이 계산, 최종발주처는 붙인 직후 fifo_fill.mjs가 시트 버튼과 같은 계산으로 빈칸만 채움.
// 시트 마지막 날짜 다음 날부터 어제까지(밤 10시 10분 이후면 오늘까지) 빠진 날을 모두 채운다.
// 작업 스케줄러가 1시간마다 부름 → 채울 날이 없으면 바로 끝남.
// 선택: --dry 시트에 안 씀 / --date=2026-12-01 그 날만 조회해서 화면에 보여 주기(시트에 안 씀)
import { chromium } from "playwright-core";
import { GoogleAuth } from "google-auth-library";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fillBlanks } from "./fifo_fill.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const STORE_SHEET_ID = "1vWFB4rsdSX222ZPdiBlGNmLFVdezURCq8EEhxTJwNyM";
const LISTING_SHEET_ID = "13ZYdAxgHANOLGPnoi5biB-QdE5M25wFuEQmL8QzKNZo";
const TAB = "판매내역";
const TAB_ID = 1873791002;
const FIRST_DATA_ROW = 6;
const BASE = "https://nice.okpos.co.kr";
const TODAY_AFTER_MIN = 22 * 60 + 10; // 22:10(KST) 이후면 오늘 판매분도 붙임 (매장 22시 마감 → 22:15 실행분이 붙임, 22:30 매출 분석보다 먼저)
const DRY = process.argv.includes("--dry");
const ONE = (process.argv.find((a) => a.startsWith("--date=")) || "").slice(7);
const LOG = path.join(DIR, "log.txt");

const kstNow = () => new Date(Date.now() + 9 * 3600e3).toISOString().replace("T", " ").slice(0, 16);
function log(...a) {
  const line = `[${kstNow()}] 판매내역 ${a.join(" ")}`;
  console.log(line);
  try { fs.appendFileSync(LOG, line + "\r\n"); } catch {}
}
const serialOf = (ymd) => Math.round((Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400e3);
const ymdOf = (serial) => new Date(Date.UTC(1899, 11, 30) + serial * 86400e3).toISOString().slice(0, 10);

function readCred() {
  const f = path.join(DIR, "cred.dat");
  if (!fs.existsSync(f)) throw new Error("cred.dat 없음 → '비밀번호_저장.bat'을 먼저 실행해 주세요");
  const ps = `$l = Get-Content -LiteralPath '${f}'; ` +
    `$u = $l[0]; $s = ConvertTo-SecureString $l[1]; ` +
    `$p = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)); ` +
    `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Write-Output $u; Write-Output $p`;
  const out = execFileSync("powershell.exe", ["-NoProfile", "-Command", ps], { encoding: "utf8" }).split(/\r?\n/);
  return { uid: out[0].trim(), pwd: out[1] };
}

// ---- 구글 시트 ----
const auth = new GoogleAuth({ keyFile: path.join(DIR, "sa.json"), scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
async function req(url, method = "GET", params = {}, data) {
  const client = await auth.getClient();
  return (await client.request({ url, method, params, data })).data;
}
const vurl = (sid, rng) => `https://sheets.googleapis.com/v4/spreadsheets/${sid}/values/${encodeURIComponent(rng)}`;
const getVals = async (rng, render = "UNFORMATTED_VALUE") =>
  (await req(vurl(STORE_SHEET_ID, rng), "GET", { valueRenderOption: render })).values || [];
async function putVals(sid, rng, values, mode = "RAW") {
  if (DRY) return log(`DRY put ${rng} (${values.length}행)`);
  await req(vurl(sid, rng), "PUT", { valueInputOption: mode }, { values });
}
async function setStatus(text, todo) {
  if (ONE) return;
  try {
    await putVals(LISTING_SHEET_ID, "'자동화_상태'!A8:E8",
      [["오케이포스 판매내역", kstNow(), text, todo, "사장님 PC 1시간마다 — 빠진 날짜를 매장 시트 판매내역에 붙임 (밤 10시 10분 이후엔 오늘분도)"]], "USER_ENTERED");
  } catch (e) { log("상태 기록 실패", e.message); }
}

// 수식이 미리 깔린 줄이 모자라면 시트 맨 아래 빈 수식 줄을 복사해 늘린다
async function ensureFormulaRows(endRow) {
  const meta = await req(`https://sheets.googleapis.com/v4/spreadsheets/${STORE_SHEET_ID}`, "GET",
    { fields: "sheets(properties(sheetId,gridProperties))" });
  const p = meta.sheets.find((s) => s.properties.sheetId === TAB_ID).properties.gridProperties;
  const rowCount = p.rowCount, colCount = p.columnCount;
  const need = endRow + 200;
  if (rowCount >= need) {
    const c = await getVals(`'${TAB}'!C${endRow}`, "FORMULA");
    if (c[0] && String(c[0][0]).startsWith("=")) return;
  }
  if (DRY) return log(`DRY 수식 줄 늘리기 → ${need}행`);
  const requests = [];
  if (rowCount < need) requests.push({ appendDimension: { sheetId: TAB_ID, dimension: "ROWS", length: need - rowCount } });
  requests.push({
    copyPaste: {
      source: { sheetId: TAB_ID, startRowIndex: rowCount - 1, endRowIndex: rowCount, startColumnIndex: 0, endColumnIndex: colCount },
      destination: { sheetId: TAB_ID, startRowIndex: rowCount, endRowIndex: need, startColumnIndex: 0, endColumnIndex: colCount },
      pasteType: "PASTE_FORMULA",
    },
  });
  await req(`https://sheets.googleapis.com/v4/spreadsheets/${STORE_SHEET_ID}:batchUpdate`, "POST", {}, { requests });
  log(`수식 줄 ${rowCount} → ${need}행으로 늘림`);
}

// ---- 오케이포스 ----
async function openOkpos() {
  const { uid, pwd } = readCred();
  let browser;
  for (const channel of ["msedge", "chrome"]) {
    try { browser = await chromium.launch({ channel, headless: true }); break; } catch {}
  }
  if (!browser) throw new Error("Edge/Chrome 실행 실패");
  const ctx = await browser.newContext({ locale: "ko-KR", viewport: { width: 1400, height: 900 } });
  ctx.on("page", (pg) => pg.on("dialog", (d) => d.dismiss().catch(() => {})));
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.dismiss().catch(() => {})); // 확인창은 모두 '취소' (조회만 함)
  await page.goto(`${BASE}/login/login_form.jsp`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForSelector("[name=user_id]", { timeout: 30000 });
  await page.fill("[name=user_id]", uid);
  await page.fill("[name=user_pwd]", pwd);
  await page.press("[name=user_pwd]", "Enter");
  try { await page.waitForURL("**/top_frame.jsp*", { timeout: 60000 }); }
  catch { await browser.close(); throw new Error("로그인 실패(아이디/비밀번호 확인 → '비밀번호_저장.bat' 다시 실행)"); }
  await page.waitForTimeout(3000);
  let frame = null;
  for (let t = 0; t < 3 && !frame; t++) {
    await page.evaluate(() => {
      const e = [...document.querySelectorAll("td.cswmItem")].find((x) => x.textContent.trim() === "상품별");
      if (e) e.click();
    }).catch(() => {});
    for (let i = 0; i < 20 && !frame; i++) {
      await page.waitForTimeout(1000);
      const f = page.frames().find((x) => x.url().includes("/sale/sale/prod011"));
      try { if (f && (await f.evaluate("typeof doAction === 'function' && !!window.mySheet1"))) frame = f; } catch {}
    }
  }
  if (!frame) { await browser.close(); throw new Error("상품별 매출현황 화면을 찾지 못함"); }
  log("로그인·상품별 매출 화면 열림");
  return { browser, page, frame };
}

async function fetchDay(page, frame, ymd) {
  await frame.evaluate((d) => {
    $("#date1_1").val(d); $("#date1_2").val(d);
    $("[name=ss_PAGE_SIZE]").val("5000"); $("#ss_PAGE_NO1").val("1");
    window.__done = false;
    const prev = window.mySheet1_OnSearchEnd;
    window.mySheet1_OnSearchEnd = function () { window.__done = true; if (prev) try { prev.apply(this, arguments); } catch (e) {} window.mySheet1_OnSearchEnd = prev; };
    mySheet1.RemoveAll();
    doAction("search", 1);
  }, ymd);
  for (let i = 0; i < 120; i++) {
    await page.waitForTimeout(1000);
    if (await frame.evaluate("window.__done")) break;
  }
  await page.waitForTimeout(1500);
  const rows = await frame.evaluate(() => {
    const s = mySheet1, o = [];
    for (let r = s.HeaderRows(); r <= s.LastRow(); r++) {
      o.push({
        date: String(s.GetCellValue(r, "SALE_DATE")), code: String(s.GetCellValue(r, "PROD_CD")).trim(),
        bar: String(s.GetCellValue(r, "BAR_CD")).trim(), map: String(s.GetCellValue(r, "MAP_PROD_CD") ?? "").trim(), name: String(s.GetCellText(r, "PROD_NM")).trim(),
        cls: String(s.GetCellText(r, "LCLS_NM")).trim(),
        qty: Number(String(s.GetCellValue(r, "SALE_QTY")).replace(/,/g, "")) || 0,
        amt: Number(String(s.GetCellValue(r, "DCM_SALE_AMT")).replace(/,/g, "")) || 0,
      });
    }
    return o;
  });
  const want = ymd.replace(/-/g, "");
  const items = rows.filter((r) => r.code && r.name && (!r.date || r.date.replace(/\D/g, "") === want || r.date === "undefined"));
  // 같은 상품이 여러 줄이면 합침 (분류·날짜 단위 중복 대비)
  const by = new Map();
  for (const r of items) {
    const k = r.code;
    if (!by.has(k)) by.set(k, { ...r });
    else { const x = by.get(k); x.qty += r.qty; x.amt += r.amt; if (!x.map && r.map) x.map = r.map; }
  }
  const list = [...by.values()].filter((r) => r.qty !== 0 || r.amt !== 0);
  list.sort((a, b) => b.amt - a.amt || b.qty - a.qty); // 실매출 큰 순 (사장님이 붙이던 순서)
  return list;
}

async function main() {
  // 1) 시트 마지막 날짜·줄 찾기
  const colB = await getVals(`'${TAB}'!B${FIRST_DATA_ROW}:B`);
  let lastRow = 0, lastSerial = 0;
  colB.forEach((r, i) => { if (typeof r[0] === "number" && r[0] > 40000) { lastRow = FIRST_DATA_ROW + i; lastSerial = Math.max(lastSerial, r[0]); } });
  if (!lastRow) throw new Error("판매내역 탭에서 마지막 날짜를 못 찾음");
  const now = kstNow();
  const todaySerial = serialOf(now.slice(0, 10));
  const untilSerial = (+now.slice(11, 13)) * 60 + (+now.slice(14, 16)) >= TODAY_AFTER_MIN ? todaySerial : todaySerial - 1;
  const dates = [];
  if (ONE) dates.push(ONE);
  else for (let s = lastSerial + 1; s <= untilSerial; s++) dates.push(ymdOf(s));
  if (!dates.length) return; // 채울 날 없음
  log(`채울 날짜: ${dates.join(", ")} (시트 마지막 ${ymdOf(lastSerial)} ${lastRow}행)`);

  // 2) 오케이포스 조회
  let ok;
  try { ok = await openOkpos(); }
  catch (e) { log("실패:", e.message); await setStatus(`실패: ${e.message}`, "1시간 뒤 다시 시도함 / 계속 실패하면 확인 필요"); process.exitCode = 1; return; }
  const out = [];
  const summary = [];
  try {
    for (const d of dates) {
      const list = await fetchDay(ok.page, ok.frame, d);
      const q = list.reduce((a, r) => a + r.qty, 0), m = list.reduce((a, r) => a + r.amt, 0);
      log(`${d}: ${list.length}종 ${q}개 실매출 ${m.toLocaleString()}원`);
      summary.push(`${d.slice(5)} ${list.length}종 ${q}개 ${m.toLocaleString()}원`);
      if (ONE) { console.log(JSON.stringify(list.slice(0, 10), null, 1)); continue; }
      if (!list.length && serialOf(d) >= todaySerial - 1) {
        // 판매 0건인데 최근 날짜면 아직 집계 전일 수 있음 → 여기서 멈추고 다음에 다시
        log(`${d} 판매 0건 → 이번엔 여기까지만 붙이고 다음 실행 때 다시 확인`);
        break;
      }
      for (const r of list) out.push([serialOf(d), r.code.replace(/^0+(?=\d)/, ""), r.name, r.qty, r.amt, r.map === "undefined" ? "" : r.map]); // 시트는 앞 0 없이 (예: 003091 → 3091)
    }
  } finally { await ok.browser.close(); }
  if (ONE || !out.length) return;

  // 3) 시트에 붙이기: 마지막 날짜 줄 바로 다음 줄부터 (남아 있던 오케이포스 합계 줄은 덮어씀)
  const start = lastRow + 1;
  const end = start + out.length - 1;
  await ensureFormulaRows(end + 1);
  // 붙일 자리 안전 확인: 날짜·상품코드 칸이 비어 있어야 함 (합계 줄은 B·I 비어 있음)
  const chk = await getVals(`'${TAB}'!B${start}:L${end + 1}`);
  const busy = chk.findIndex((r) => (r[0] !== undefined && r[0] !== "") || (r[7] !== undefined && r[7] !== ""));
  if (busy >= 0) throw new Error(`${start + busy}행에 이미 값이 있어 붙이지 않음`);
  await putVals(STORE_SHEET_ID, `'${TAB}'!B${start}:B${end}`, out.map((r) => [r[0]]));
  await putVals(STORE_SHEET_ID, `'${TAB}'!I${start}:L${end}`, out.map((r) => [r[1], r[2], r[3], r[4]]));
  await putVals(STORE_SHEET_ID, `'${TAB}'!X${start}:X${end}`, out.map((r) => [r[5]])); // 이카운트 매핑코드
  const noMap = out.filter((r) => !r[5]).length;
  if (noMap) log(`매핑코드 없는 상품 ${noMap}줄 (오케이포스에 매핑상품코드 등록 필요)`);
  // 예전 붙이기에서 남은 합계 줄(수량·매출만 있는 줄)이 아래에 있으면 지움
  const tail = chk[out.length] || [];
  if (!DRY && (tail[9] !== undefined && tail[9] !== "") && !(tail[7])) {
    await putVals(STORE_SHEET_ID, `'${TAB}'!K${end + 1}:L${end + 1}`, [["", ""]]);
  }
  log(`${start}~${end}행 붙임 (${out.length}줄)`);
  // 시트 [최종발주처 채우기] 버튼과 같은 계산으로 빈칸만 채움 (선입선출)
  let fifo = "";
  await new Promise((r) => setTimeout(r, 8000)); // 바코드 수식 계산 기다림
  try { const k = await fillBlanks({ dry: DRY, log }); fifo = ` / 최종발주처 ${k}줄 채움`; }
  catch (e) { log("최종발주처 실패:", e.message); fifo = ` / 최종발주처 실패(${e.message})`; }
  const nm = out.filter((r) => !r[5]).length;
  await setStatus(`성공: ${summary.join(" / ")} → ${start}~${end}행${fifo}${nm ? ` / 매핑코드 없음 ${nm}줄` : ""}`, fifo.includes("실패") ? "시트 [최종발주처 채우기] 버튼 한 번 눌러 주기" : "없음");
}

main().catch(async (e) => { log("오류:", e.message); await setStatus(`오류: ${e.message}`, "확인 필요"); process.exitCode = 1; });
