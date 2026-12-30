// 오케이포스 현재고(Instinct가 읽어 매장 시트 '오케이포스_수신_현재고' 탭에 올린 것) → 매장 시트 '현재고' 탭 (PC 없이)
// PC okpos_stock.mjs와 같은 방식: 오케이포스 칸 이름으로 맞춰 A~Y 덮어씀, 오케이포스에 없는 칸(위탁 등)은 바코드로 기존 값 유지, Z열 수식 채움.
// 이어서 slowstock_plan.mjs(악성재고 → 큐텐 계획표) 실행.
import "./safe_log.mjs"; // 공개 저장소: 재고 합계가 실행 기록에 안 찍히게
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STORE, LISTING, DRY, get, put, clear, kstNow, colLetter, readInbox } from "./common.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const TAB = "현재고", INBOX = "오케이포스_수신_현재고", WRITE_COLS = 25;
const ALIAS = { "구분": "대분류" };
const NUM_COLS = new Set(["현재고", "재고금액", "사입입고", "사입반품", "매장판매", "폐기", "조정", "세트생성", "매장판매가"]);
const DATE_COLS = new Set(["최초입고일", "최종입고일", "최초판매일", "최종판매일"]);
const toNum = (s) => { s = String(s ?? "").replace(/,/g, "").trim(); if (s === "") return ""; const f = Number(s); return Number.isFinite(f) ? f : s; };
function toSerial(s) {
  s = String(s ?? "").replace(/[-./]/g, "").trim();
  if (!/^\d{8}$/.test(s)) return "";
  return Math.round((Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) - Date.UTC(1899, 11, 30)) / 86400e3);
}
async function setStatus(text, todo) {
  try { await put(LISTING, "'자동화_상태'!A5:E5", [["오케이포스 현재고", kstNow(), text, todo, "Instinct가 오케이포스 현재고현황을 읽어 올리면 GitHub Actions가 현재고 탭에 반영(12/9~, PC 없이)"]], "USER_ENTERED"); }
  catch (e) { console.log("상태 기록 실패", e.message); }
}
function buildRows(sheetHead, okHead, okRows, oldRows) {
  const idx = {}; okHead.forEach((h, i) => { if (!(h in idx)) idx[h] = i; });
  if (!("바코드" in idx)) throw new Error("오케이포스 표에 바코드 칸 없음");
  const sb = sheetHead.indexOf("바코드"); if (sb < 0) throw new Error("현재고 탭 1행에 바코드 칸 없음");
  const oldBy = {}; for (const r of oldRows) if (r[sb] && !(r[sb] in oldBy)) oldBy[r[sb]] = r;
  return okRows.map((r) => {
    const old = oldBy[r[idx["바코드"]].trim()] || [];
    return sheetHead.map((h, j) => {
      const src = ALIAS[h] || h;
      if (h && src in idx) {
        const v = r[idx[src]].trim();
        if (NUM_COLS.has(h)) return toNum(v);
        if (DATE_COLS.has(h)) return toSerial(v);
        if (h === "상품코드") return v.replace(/^0+/, "") || v;
        return v;
      }
      const v = old[j] ?? ""; return NUM_COLS.has(h) ? toNum(v) : v;
    });
  });
}
async function main() {
  const inb = await readInbox(INBOX);
  if (!inb) return console.log("새로 읽은 현재고 없음");
  const L = colLetter(WRITE_COLS);
  const sheetHead = ((await get(STORE, `'${TAB}'!A1:${L}1`))[0] || []).concat(Array(WRITE_COLS).fill("")).slice(0, WRITE_COLS);
  const old = await get(STORE, `'${TAB}'!A2:${L}`);
  const oldN = old.filter((r) => r.some((x) => String(x).trim())).length;
  const rows = buildRows(sheetHead, inb.head, inb.rows, old);
  if (oldN && rows.length < oldN * 0.9) { const m = `새로 읽은 ${rows.length}건이 기존 ${oldN}건보다 너무 적어 덮어쓰지 않음(${inb.readAt})`; console.log(m); await setStatus(m, "Instinct 다시 읽기(Claude가 지시)"); process.exitCode = 1; return; }
  const n = rows.length;
  await put(STORE, `'${TAB}'!A2:${L}${n + 1}`, rows);
  if (old.length > n) await clear(STORE, `'${TAB}'!A${n + 2}:${L}${old.length + 1}`);
  const z = await get(STORE, `'${TAB}'!Z2:Z${n + 1}`, "FORMULA");
  const zRows = []; for (let i = 0; i < n; i++) zRows.push([(z[i] && z[i][0]) || `=XLOOKUP(H${i + 2}, '이카운트'!G:G, '이카운트'!A:A, "없음")`]);
  await put(STORE, `'${TAB}'!Z2:Z${n + 1}`, zRows, "USER_ENTERED");
  const ki = sheetHead.indexOf("현재고");
  const total = rows.reduce((a, r) => a + (typeof r[ki] === "number" ? r[ki] : 0), 0);
  console.log(`현재고 탭 갱신 완료 (재고 합계는 시트 '자동화_상태'에만 기록)`);
  await setStatus(`성공: ${n}개 상품 갱신 (현재고 합계 ${total}, 오케이포스 읽은 시각 ${inb.readAt})`, "없음");
  await inb.markDone();
  if (!DRY) {
    try {
      execFileSync(process.execPath, [path.join(DIR, "slowstock_plan.mjs")], { stdio: "inherit", timeout: 300000 });
      // 계획표가 써졌다고 워크플로에 알림 → 다음 단계(kb-qoo10-api 큐텐 반영)를 바로 부름
      if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, "plan=done\n");
    }
    catch (e) { console.log("계획표 실패:", e.message); }
  }
}
main().catch(async (e) => { console.error("오류:", e.message); await setStatus(`오류: ${e.message}`, "확인 필요(Claude가 처리)"); process.exitCode = 1; });
