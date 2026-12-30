// 이 저장소는 공개라 실행 기록을 누구나 볼 수 있다. 매출 금액·재고 합계가 기록에 찍히지 않게 가린다(시트에 쓰는 값은 그대로).
// 각 실행 파일 맨 위에서 import "./safe_log.mjs"; 하면 console.log/error에 모두 적용된다.
export const mask = (s) => String(s)
  .replace(/[-\d][\d,.]*\s*원/g, "***원")
  .replace(/(합계|매출|금액)(\s*[:=(]?\s*)[-\d][\d,.]*/g, "$1$2***")
  .replace(/(합계 안 맞음)\([^)]*\)/g, "$1(금액은 시트 '자동화_상태' 참고)");
for (const k of ["log", "error", "warn", "info"]) {
  const f = console[k].bind(console);
  console[k] = (...a) => f(mask(a.map((x) => (x instanceof Error ? x.stack : typeof x === "object" && x !== null ? JSON.stringify(x) : String(x))).join(" ")));
}
