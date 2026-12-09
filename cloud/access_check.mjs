// 서비스 계정이 협업 시트·매장 시트·리스팅관리를 읽을 수 있는지만 확인
import { GoogleAuth } from "google-auth-library";
const auth = new GoogleAuth({ keyFile: process.env.SA_FILE, scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
const ids = { 협업: "1tnx2fTO7aEc1XkgBrC2AjmMgE8ABkFgB__DamlX5Y1w", 매장: "1vWFB4rsdSX222ZPdiBlGNmLFVdezURCq8EEhxTJwNyM", 리스팅관리: "13ZYdAxgHANOLGPnoi5biB-QdE5M25wFuEQmL8QzKNZo" };
const c = await auth.getClient();
console.log("서비스 계정:", (await auth.getCredentials()).client_email);
for (const [k, id] of Object.entries(ids)) {
  try { const r = await c.request({ url: `https://sheets.googleapis.com/v4/spreadsheets/${id}`, params: { fields: "properties.title,sheets.properties.title" } });
    console.log(k, "OK", r.data.properties.title, r.data.sheets.map((s) => s.properties.title).filter((t) => /오케이포스|판매내역|자동화_상태/.test(t)).join(","));
  } catch (e) { console.log(k, "실패", e.response?.status, e.message); }
}
