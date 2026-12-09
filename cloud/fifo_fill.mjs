// 매장 시트 판매내역 '최종발주처' 빈칸 채우기 — 시트 [최종발주처 채우기] 버튼(AutoOrder.gs 최종발주처_실행_(false))과 같은 계산.
// 선입선출: 매장발주목록 '입고완료' 줄을 실제입고일(없으면 발주일)·행 순으로 쌓고, 현재고는 가장 늦은 입고분에 남아 있다고 보고
// 최근 판매부터 거꾸로 배정. 걸치면 'A 2, B 1'. 기록보다 많이 팔린 부분은 가장 오래된 입고분. '위탁_' 글자는 그대로.
// 빈칸만 씀(기존 값·수식은 안 건드림).
// 단독 실행: node fifo_fill.mjs        → 빈칸 채우기
//           node fifo_fill.mjs --check → 쓰지 않고, 이미 채워진 최근 1,000줄과 계산 결과가 같은지 대조
import { GoogleAuth } from "google-auth-library";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SID = "1vWFB4rsdSX222ZPdiBlGNmLFVdezURCq8EEhxTJwNyM";
const SALES = "판매내역", ORDER = "매장발주목록", STOCK = "현재고";
const SALES_HDR_ROW = 5;

const auth = new GoogleAuth({ keyFile: process.env.SA_FILE || path.join(DIR, "sa.json"), scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
async function req(url, method = "GET", params = {}, data) {
  const client = await auth.getClient();
  return (await client.request({ url, method, params, data })).data;
}
const get = async (rng, render = "UNFORMATTED_VALUE") =>
  (await req(`https://sheets.googleapis.com/v4/spreadsheets/${SID}/values/${encodeURIComponent(rng)}`, "GET", { valueRenderOption: render })).values || [];

const bcOf = (x) => String(x ?? "").replace(/\s/g, "");
const num = (x) => { const k = Number(String(x ?? "").replace(/[^\d.-]/g, "")); return isNaN(k) ? 0 : k; };
const tOf = (x) => {
  if (typeof x === "number") return x > 20000 ? Math.floor(x) * 86400e3 + Date.UTC(1899, 11, 30) : NaN; // 시트 날짜(일련번호)
  const m = String(x ?? "").match(/(\d{2,4})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})/);
  if (!m) return NaN;
  let y = Number(m[1]); if (y < 100) y += 2000;
  return Date.UTC(y, Number(m[2]) - 1, Number(m[3]));
};
const vendOf = (x) => String(x ?? "").replace(/\(.*?\)/g, "").replace(/\s+/g, "").trim();
const colL = (i) => { let s = "", n = i + 1; while (n) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };

export async function computeFifo() {
  // 판매내역
  const hdr = ((await get(`'${SALES}'!A${SALES_HDR_ROW}:AZ${SALES_HDR_ROW}`))[0] || []).map((x) => String(x).trim());
  const cD = hdr.indexOf("날짜"), cF = hdr.indexOf("최종발주처"), cB = hdr.indexOf("바코드"), cQ = hdr.indexOf("수량");
  if (cD < 0 || cF < 0 || cB < 0 || cQ < 0) throw new Error("판매내역 5행 제목(날짜/최종발주처/바코드/수량) 확인 필요");
  const first = SALES_HDR_ROW + 1;
  const [dV, bV, qV, fV, fFx] = await Promise.all([
    get(`'${SALES}'!${colL(cD)}${first}:${colL(cD)}`), get(`'${SALES}'!${colL(cB)}${first}:${colL(cB)}`),
    get(`'${SALES}'!${colL(cQ)}${first}:${colL(cQ)}`), get(`'${SALES}'!${colL(cF)}${first}:${colL(cF)}`, "FORMATTED_VALUE"),
    get(`'${SALES}'!${colL(cF)}${first}:${colL(cF)}`, "FORMULA"),
  ]);
  const n = Math.max(dV.length, bV.length, qV.length, fV.length);
  const cell = (a, i) => (a[i] ? a[i][0] : "");

  // 1) 입고 목록
  const pv = await get(`'${ORDER}'`);
  let ph = -1;
  for (let r = 0; r < Math.min(pv.length, 15); r++) {
    const row = (pv[r] || []).map((x) => String(x).trim());
    if (row.includes("바코드") && row.includes("입고여부")) { ph = r; break; }
  }
  if (ph < 0) throw new Error("매장발주목록 제목 줄(바코드/입고여부) 못 찾음");
  const H = pv[ph].map((x) => String(x).trim()), pc = (k) => H.indexOf(k);
  const pDate = pc("발주일"), pVend = pc("발주처"), pBc = pc("바코드"), pUnit = pc("단위"), pOrd = pc("발주수량"),
    pTot = pc("총수량"), pIn = pc("실제입고일"), pSt = pc("입고여부");
  const lots = {};
  for (let r = ph + 1; r < pv.length; r++) {
    const x = pv[r] || [];
    if (String(x[pSt] ?? "").trim() !== "입고완료") continue;
    const bc = bcOf(x[pBc]); if (!bc) continue;
    let q = pTot >= 0 ? num(x[pTot]) : 0;
    if (q <= 0 && pOrd >= 0) q = num(x[pOrd]) * Math.max(pUnit >= 0 ? num(x[pUnit]) : 1, 1);
    if (q <= 0) continue;
    let t = pIn >= 0 ? tOf(x[pIn]) : NaN;
    if (isNaN(t) && pDate >= 0) t = tOf(x[pDate]);
    (lots[bc] = lots[bc] || []).push({ v: vendOf(x[pVend]), q, t: isNaN(t) ? 0 : t, r });
  }
  Object.keys(lots).forEach((bc) => lots[bc].sort((a, b) => (a.t - b.t) || (a.r - b.r)));

  // 2) 현재고
  const sv = await get(`'${STOCK}'`);
  const s0 = (sv[0] || []).map((x) => String(x).trim()), sB = s0.indexOf("바코드"), sK = s0.indexOf("현재고");
  if (sB < 0 || sK < 0) throw new Error("현재고 탭 1행 제목(바코드/현재고) 못 찾음");
  const stock = {};
  for (let r = 1; r < sv.length; r++) { const bc = bcOf((sv[r] || [])[sB]); if (bc) stock[bc] = (stock[bc] || 0) + num(sv[r][sK]); }

  // 3) 판매 모으기
  const sales = {};
  for (let i = 0; i < n; i++) {
    const bc = bcOf(cell(bV, i)), q = num(cell(qV, i));
    if (!bc || q <= 0 || !lots[bc]) continue;
    const t = tOf(cell(dV, i));
    (sales[bc] = sales[bc] || []).push({ i, t: isNaN(t) ? 8.64e15 : t, q });
  }

  // 4) 선입선출 배정
  const out = new Array(n).fill(null);
  for (const bc of Object.keys(sales)) {
    const L = lots[bc], rem = L.map((l) => l.q);
    let st = Math.max(stock[bc] || 0, 0);
    for (let j = L.length - 1; j >= 0 && st > 0; j--) { const k = Math.min(st, rem[j]); rem[j] -= k; st -= k; }
    const S = sales[bc].sort((a, b) => (a.t - b.t) || (a.i - b.i));
    for (let s = S.length - 1; s >= 0; s--) {
      let need = S[s].q; const parts = [];
      for (let j = L.length - 1; j >= 0 && need > 0; j--) {
        if (L[j].t > S[s].t) continue;
        const k = Math.min(need, rem[j]);
        if (k > 0) { parts.push([L[j].v, k]); rem[j] -= k; need -= k; }
      }
      const short = need > 0;
      if (short) parts.push([L[0].v, need]);
      parts.reverse();
      const m = [];
      parts.forEach((p) => { if (m.length && m[m.length - 1][0] === p[0]) m[m.length - 1][1] += p[1]; else m.push([p[0], p[1]]); });
      out[S[s].i] = { txt: m.length === 1 ? m[0][0] : m.map((p) => p[0] + " " + p[1]).join(", "), short };
    }
  }
  return { n, first, cF, out, old: (i) => String(cell(fV, i)).trim(), fx: (i) => String(cell(fFx, i)).startsWith("=") };
}

export async function fillBlanks({ dry = false, log = console.log } = {}) {
  const R = await computeFifo();
  const writes = [];
  for (let i = 0; i < R.n; i++) {
    const o = R.out[i]; if (!o || !o.txt || R.fx(i)) continue;
    if (R.old(i) === "") writes.push([R.first + i, o.txt]);
  }
  const data = [];
  for (let k = 0; k < writes.length;) {
    let j = k;
    while (j + 1 < writes.length && writes[j + 1][0] === writes[j][0] + 1) j++;
    data.push({ range: `'${SALES}'!${colL(R.cF)}${writes[k][0]}:${colL(R.cF)}${writes[j][0]}`, values: writes.slice(k, j + 1).map((w) => [w[1]]) });
    k = j + 1;
  }
  if (data.length && !dry) {
    await req(`https://sheets.googleapis.com/v4/spreadsheets/${SID}/values:batchUpdate`, "POST", {}, { valueInputOption: "RAW", data });
  }
  log(`최종발주처 빈칸 ${writes.length}줄 ${dry ? "(쓰지 않음)" : "채움"}`);
  return writes.length;
}

async function check() {
  const R = await computeFifo();
  let same = 0, diff = 0; const ex = [];
  for (let i = Math.max(0, R.n - 1000); i < R.n; i++) {
    const o = R.out[i], old = R.old(i);
    if (!o || !old) continue;
    if (old.replace(/\s/g, "") === o.txt.replace(/\s/g, "")) same++; else { diff++; if (ex.length < 10) ex.push([R.first + i, old, o.txt]); }
  }
  console.log(`대조(최근 1,000줄): 같음 ${same} / 다름 ${diff}`, JSON.stringify(ex));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  (process.argv.includes("--check") ? check() : fillBlanks({ dry: process.argv.includes("--dry") }))
    .catch((e) => { console.error("오류:", e.message); process.exitCode = 1; });
}
