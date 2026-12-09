// 공통: 서비스 계정으로 구글 시트 읽기·쓰기 (GitHub Actions, SA_FILE)
import { GoogleAuth } from "google-auth-library";
export const STORE = "1vWFB4rsdSX222ZPdiBlGNmLFVdezURCq8EEhxTJwNyM";
export const LISTING = "13ZYdAxgHANOLGPnoi5biB-QdE5M25wFuEQmL8QzKNZo";
export const DRY = process.argv.includes("--dry");
export const FORCE = process.argv.includes("--force");
const auth = new GoogleAuth({ keyFile: process.env.SA_FILE, scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
export const req = async (url, method = "GET", params = {}, data) => (await (await auth.getClient()).request({ url, method, params, data })).data;
const vurl = (sid, r) => `https://sheets.googleapis.com/v4/spreadsheets/${sid}/values/${encodeURIComponent(r)}`;
export const get = async (sid, r, render = "FORMATTED_VALUE") => (await req(vurl(sid, r), "GET", { valueRenderOption: render })).values || [];
export async function put(sid, r, values, mode = "RAW") {
  if (DRY) return console.log(`DRY put ${r} (${values.length}행)`);
  await req(vurl(sid, r), "PUT", { valueInputOption: mode }, { values });
}
export async function clear(sid, r) {
  if (DRY) return console.log(`DRY clear ${r}`);
  await req(vurl(sid, r) + ":clear", "POST", {}, {});
}
export const kstNow = () => new Date(Date.now() + 9 * 3600e3).toISOString().replace("T", " ").slice(0, 16);
export function colLetter(n) { let s = ""; while (n) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; }
// 받는 탭 읽기: 1행 = 오케이포스 표 제목 그대로 + 맨 끝에 '읽은 시각'·'처리' 칸. 2행부터 = 표 내용(글자 그대로).
// 읽은 시각(2행)이 비었거나 처리 칸(2행)과 같으면 이미 처리한 것 → null
export async function readInbox(tab) {
  const v = await get(STORE, `'${tab}'`);
  if (!v.length) return null; // 아직 Instinct가 한 번도 안 올림
  const head = (v[0] || []).map((x) => String(x).trim());
  const ti = head.indexOf("읽은 시각"), pi = head.indexOf("처리");
  if (ti < 0 || pi < 0) throw new Error(`${tab} 1행에 '읽은 시각'·'처리' 칸이 없음`);
  const readAt = String((v[1] || [])[ti] ?? "").trim(), done = String((v[1] || [])[pi] ?? "").trim();
  if (!readAt || (!FORCE && done === readAt)) return null;
  const cols = Math.min(ti, pi);
  const rows = v.slice(1).map((r) => head.slice(0, cols).map((_, i) => String(r[i] ?? ""))).filter((r) => r.some((x) => x.trim()) && !["합계"].includes(r[0].trim()));
  return { head: head.slice(0, cols), rows, readAt, markDone: () => put(STORE, `'${tab}'!${colLetter(pi + 1)}2`, [[readAt]]) };
}
