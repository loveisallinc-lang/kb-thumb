// 오케이포스 판매가관리(Instinct가 읽어 매장 시트 '오케이포스_수신_판매가' 탭에 올린 것) → '판매가관리' 통째 맞춤 + '판매내역총합' 새 상품 추가 (PC 없이)
// PC okpos_price.mjs와 같은 규칙. 받는 탭 1행 제목: LCLS_CD PROD_CD PROD_NM COST_UPRC SPLY_UPRC B_SALE_UPRC SALE_UPRC EXCEL_UPRC (또는 화면 제목 대분류/상품코드/상품명/원가단가/공급단가/판매가/변경판매가/엑셀업로드판매가)
import { STORE, LISTING, get, put, clear, kstNow, readInbox } from "./common.mjs";
const INBOX = "오케이포스_수신_판매가";
const code0 = (s) => String(s ?? "").trim().replace(/^0+(?=\d)/, "");
const num = (s) => { const t = String(s ?? "").replace(/,/g, "").trim(); if (t === "") return ""; const n = Number(t); return Number.isFinite(n) ? n : t; };
const KEYS = { LCLS_CD: ["LCLS_CD", "대분류"], PROD_CD: ["PROD_CD", "상품코드"], PROD_NM: ["PROD_NM", "상품명"], COST_UPRC: ["COST_UPRC", "원가단가"],
  SPLY_UPRC: ["SPLY_UPRC", "공급단가"], B_SALE_UPRC: ["B_SALE_UPRC", "판매가", "판매단가"], SALE_UPRC: ["SALE_UPRC", "변경판매가", "변경판매단가"], EXCEL_UPRC: ["EXCEL_UPRC", "엑셀업로드판매가", "엑셀판매가"] };
async function setStatus(text, todo) {
  try { await put(LISTING, "'자동화_상태'!A10:E10", [["오케이포스 판매가", kstNow(), text, todo, "Instinct가 오케이포스 판매가관리를 읽어 올리면 GitHub Actions가 판매가관리·판매내역총합에 반영(12/9~, PC 없이)"]], "USER_ENTERED"); }
  catch (e) { console.log("상태 기록 실패", e.message); }
}
async function updatePriceTab(ok) {
  const TAB = "판매가관리";
  const old = await get(STORE, `'${TAB}'!A3:J`, "UNFORMATTED_VALUE");
  const oldN = old.filter((r) => code0(r[2])).length;
  if (oldN && ok.length < oldN * 0.9) throw new Error(`오케이포스 ${ok.length}건이 시트 ${oldN}건보다 너무 적어 덮어쓰지 않음`);
  const oldBy = new Map(); for (const r of old) { const c = code0(r[2]); if (c && !oldBy.has(c)) oldBy.set(c, r); }
  let priceChanged = 0, added = 0;
  const out = ok.map((o) => {
    const c = code0(o.PROD_CD), prev = oldBy.get(c);
    if (!prev) added++; else if (num(prev[6]) !== num(o.B_SALE_UPRC)) priceChanged++;
    return [o.LCLS_CD, c, o.PROD_NM, num(o.COST_UPRC), num(o.SPLY_UPRC), num(o.B_SALE_UPRC), num(o.SALE_UPRC), num(o.EXCEL_UPRC), prev ? prev[9] ?? "" : ""];
  });
  const n = out.length;
  await put(STORE, `'${TAB}'!B3:J${n + 2}`, out);
  if (old.length > n) await clear(STORE, `'${TAB}'!B${n + 3}:J${old.length + 2}`);
  return { n, added, priceChanged };
}
async function updateTotalTab(ok) {
  const TAB = "판매내역총합", FIRST = 13;
  const cur = await get(STORE, "'현재고'!A1:Y", "UNFORMATTED_VALUE");
  const h = cur[0] || [], ci = h.indexOf("상품코드"), bi = h.indexOf("바코드");
  if (ci < 0 || bi < 0) throw new Error("현재고 탭 제목에서 상품코드/바코드 칸을 못 찾음");
  const barBy = new Map(); for (const r of cur.slice(1)) { const c = code0(r[ci]); if (c && r[bi]) barBy.set(c, String(r[bi]).trim()); }
  const tot = await get(STORE, `'${TAB}'!B${FIRST}:F`, "UNFORMATTED_VALUE");
  let last = FIRST - 1; const have = new Set();
  tot.forEach((r, i) => { const c = code0(r[2]); if (c) { have.add(c); last = FIRST + i; } });
  const add = [], wait = [];
  for (const o of ok) { const c = code0(o.PROD_CD); if (have.has(c)) continue; const bar = barBy.get(c); if (!bar) { wait.push(c); continue; } add.push([o.LCLS_CD, c, o.PROD_NM, bar]); }
  if (!add.length) return { added: 0, wait: wait.length };
  const s = last + 1, e = last + add.length;
  const chk = await get(STORE, `'${TAB}'!C${s}:F${e}`, "UNFORMATTED_VALUE");
  if (chk.some((r) => r.some((x) => x !== "" && x !== undefined))) throw new Error(`판매내역총합 ${s}행 아래에 이미 값이 있어 추가하지 않음`);
  await put(STORE, `'${TAB}'!C${s}:F${e}`, add);
  await put(STORE, `'${TAB}'!G${s}:H${e}`, add.map((_, i) => { const r = s + i;
    return [`=SUMIFS('판매내역'!K:K, ARRAYFORMULA(TRIM('판매내역'!G:G)), TRIM(F${r}))`, `=IFERROR(INDEX('현재고'!K:K, MATCH(F${r}, '현재고'!H:H, 0)))`]; }), "USER_ENTERED");
  return { added: add.length, wait: wait.length, rows: `${s}~${e}` };
}
async function main() {
  const inb = await readInbox(INBOX);
  if (!inb) return console.log("새로 읽은 판매가 없음");
  const col = {}; for (const [k, names] of Object.entries(KEYS)) { col[k] = inb.head.findIndex((h) => names.includes(h)); if (col[k] < 0) throw new Error(`받는 탭에 '${names[0]}' 칸 없음`); }
  const ok = inb.rows.map((r) => Object.fromEntries(Object.keys(KEYS).map((k) => [k, String(r[col[k]] ?? "").trim()])))
    .filter((r) => r.PROD_CD && r.PROD_NM && r.PROD_CD !== "합계");
  ok.sort((a, b) => Number(a.PROD_CD) - Number(b.PROD_CD) || a.PROD_CD.localeCompare(b.PROD_CD));
  if (ok.length < 1000) { const m = `읽은 판매가 ${ok.length}건뿐이라 쓰지 않음(${inb.readAt})`; await setStatus(m, "Instinct 다시 읽기(Claude가 지시)"); process.exitCode = 1; return; }
  const p = await updatePriceTab(ok);
  let t; try { t = await updateTotalTab(ok); } catch (e) { t = { err: e.message }; }
  const tText = t.err ? `판매내역총합 실패(${t.err})` : `판매내역총합 새 상품 ${t.added}개${t.rows ? ` (${t.rows}행)` : ""}${t.wait ? ` · 바코드 대기 ${t.wait}` : ""}`;
  console.log(`판매가관리 ${p.n}개 (새 ${p.added} · 판매가 바뀜 ${p.priceChanged}) / ${tText}`);
  await setStatus(`성공: 판매가관리 ${p.n}개 (새 상품 ${p.added} · 판매가 바뀜 ${p.priceChanged}) / ${tText} (읽은 시각 ${inb.readAt})`, t.err ? "확인 필요(Claude가 처리)" : "없음");
  await inb.markDone();
}
main().catch(async (e) => { console.error("오류:", e.message); await setStatus(`오류: ${e.message}`, "확인 필요(Claude가 처리)"); process.exitCode = 1; });
