// 오케이포스 판매가관리(Instinct가 읽어 매장 시트 '오케이포스_수신_판매가' 탭에 올린 것) → '판매가관리' 통째 맞춤 + '판매내역총합' 새 상품 추가 (PC 없이)
// PC okpos_price.mjs와 같은 규칙. 받는 탭 1행 제목: LCLS_CD PROD_CD PROD_NM COST_UPRC SPLY_UPRC B_SALE_UPRC SALE_UPRC EXCEL_UPRC (또는 화면 제목 대분류/상품코드/상품명/원가단가/공급단가/판매가/변경판매가/엑셀업로드판매가)
import "./safe_log.mjs"; // 공개 저장소: 금액이 실행 기록에 안 찍히게
import { STORE, LISTING, get, put, clear, kstNow, readInbox } from "./common.mjs";
const INBOX = "오케이포스_수신_판매가";
const DRY_RUN = process.argv.includes("--dry");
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
const colL = (i) => { let n = i + 1, t = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) t = String.fromCharCode(65 + ((n - 1) % 26)) + t; return t; };
async function updateTotalTab(ok) {
  // 12/18: 시트에서 열·행이 줄어(A~F, 제목 1행) 고정 좌표(C~F, 13행)가 어긋나 멈춤 → 제목 줄에서 위치를 찾는다.
  const TAB = "판매내역총합";
  const cur = await get(STORE, "'현재고'!A1:Y", "UNFORMATTED_VALUE");
  const h = cur[0] || [], ci = h.indexOf("상품코드"), bi = h.indexOf("바코드");
  if (ci < 0 || bi < 0) throw new Error("현재고 탭 제목에서 상품코드/바코드 칸을 못 찾음");
  const barBy = new Map(); for (const r of cur.slice(1)) { const c = code0(r[ci]); if (c && r[bi]) barBy.set(c, String(r[bi]).trim()); }
  const all = await get(STORE, `'${TAB}'!A1:J`, "UNFORMATTED_VALUE");
  const hr = all.slice(0, 30).findIndex((r) => r.includes("상품코드") && r.includes("바코드"));
  if (hr < 0) throw new Error("판매내역총합 제목 줄(상품코드·바코드)을 못 찾음");
  const H = all[hr], K = { cls: H.indexOf("분류"), code: H.indexOf("상품코드"), name: H.indexOf("상품명"), bar: H.indexOf("바코드"), sales: H.indexOf("판매내역"), stock: H.indexOf("현재고") };
  if (Object.values(K).some((v) => v < 0)) throw new Error("판매내역총합 제목에 분류/상품코드/상품명/바코드/판매내역/현재고 중 빠진 칸이 있음");
  const FIRST = hr + 2; // 데이터 첫 줄(1부터 센 행 번호)
  let last = FIRST - 1; const have = new Set();
  all.slice(hr + 1).forEach((r, i) => { const c = code0(r[K.code]); if (c) { have.add(c); last = FIRST + i; } });
  const add = [], wait = [];
  for (const o of ok) { const c = code0(o.PROD_CD); if (have.has(c)) continue; const bar = barBy.get(c); if (!bar) { wait.push(c); continue; } add.push([o.LCLS_CD, c, o.PROD_NM, bar]); }
  if (!add.length) return { added: 0, wait: wait.length };
  const s = last + 1, e = last + add.length;
  const dataCols = [K.cls, K.code, K.name, K.bar];
  const lo = Math.min(...dataCols), hi = Math.max(...dataCols);
  const chk = await get(STORE, `'${TAB}'!${colL(lo)}${s}:${colL(hi)}${e}`, "UNFORMATTED_VALUE");
  if (chk.some((r) => r.some((x) => x !== "" && x !== undefined))) throw new Error(`판매내역총합 ${s}행 아래에 이미 값이 있어 추가하지 않음`);
  if (DRY_RUN) return { added: add.length, wait: wait.length, rows: `${s}~${e} (DRY)` };
  const put4 = (row) => { const a = []; a[K.cls] = row[0]; a[K.code] = row[1]; a[K.name] = row[2]; a[K.bar] = row[3]; return a.slice(lo, hi + 1).map((v) => v ?? ""); };
  await put(STORE, `'${TAB}'!${colL(lo)}${s}:${colL(hi)}${e}`, add.map(put4));
  // 판매내역·현재고 수식 칸: 이미 수식이 미리 깔려 있으면(값이 있으면) 그대로 두고, 비어 있을 때만 쓴다.
  const fch = await get(STORE, `'${TAB}'!${colL(K.sales)}${s}:${colL(K.stock)}${e}`, "UNFORMATTED_VALUE");
  const empty = add.some((_, i) => !(fch[i] && (fch[i][0] !== undefined && fch[i][0] !== "")));
  if (empty) {
    const B = colL(K.bar);
    await put(STORE, `'${TAB}'!${colL(K.sales)}${s}:${colL(K.stock)}${e}`, add.map((_, i) => { const r = s + i;
      return [`=SUMIFS('판매내역'!K:K, ARRAYFORMULA(TRIM('판매내역'!G:G)), TRIM(${B}${r}))`, `=IFERROR(INDEX('현재고'!K:K, MATCH(${B}${r}, '현재고'!H:H, 0)))`]; }), "USER_ENTERED");
  }
  return { added: add.length, wait: wait.length, rows: `${s}~${e}` };
}
async function main() {
  const inb = await readInbox(INBOX);
  if (!inb) {
    // 새 판매가가 없어도 판매내역총합은 매번 맞춘다(12/18: 판매가 처리 때 실패하면 다음 기회가 없었음). 원본은 시트 '판매가관리' 탭.
    try {
      const pm = await get(STORE, "'판매가관리'!B3:D", "UNFORMATTED_VALUE");
      const ok = pm.filter((r) => code0(r[1]) && r[2]).map((r) => ({ LCLS_CD: String(r[0] ?? ""), PROD_CD: String(r[1]), PROD_NM: String(r[2]) }));
      const t = await updateTotalTab(ok);
      console.log(`새로 읽은 판매가 없음 / 판매내역총합 새 상품 ${t.added}개${t.rows ? ` (${t.rows}행)` : ""}${t.wait ? ` · 바코드 대기 ${t.wait}` : ""}`);
    } catch (e) { console.log("새로 읽은 판매가 없음 / 판매내역총합 확인 실패:", e.message); process.exitCode = 1; }
    return;
  }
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
