// 共用：Vercel CDN 快取標頭驗證與補強（CPU 治理 B）
// 1. 驗證 Cache-Control 是否能讓 Vercel CDN 真命中（s-maxage > 0、無 private/no-store/no-cache、無 Set-Cookie 與 Vary:*）
// 2. 提供高頻路由統一的 public + s-maxage + stale-while-revalidate 標頭建構與正規化（遇 Set-Cookie / Vary:* 不補 public）

export const CDN_NO_STORE = "no-store";

export function cdnCacheHeader(sMaxAge, swr = sMaxAge * 2) {
  const s = Math.max(0, Math.floor(Number(sMaxAge) || 0));
  const w = Math.max(0, Math.floor(Number(swr) || 0));
  if (s <= 0) return CDN_NO_STORE;
  return w > 0 ? `public, s-maxage=${s}, stale-while-revalidate=${w}` : `public, s-maxage=${s}`;
}

export function parseCacheControl(raw) {
  const s = String(raw || "").trim();
  const directives = new Map();
  if (!s) return directives;
  for (const part of s.split(",")) {
    const p = part.trim();
    if (!p) continue;
    const eq = p.indexOf("=");
    if (eq < 0) directives.set(p.toLowerCase(), true);
    else directives.set(p.slice(0, eq).trim().toLowerCase(), p.slice(eq + 1).trim());
  }
  return directives;
}

export function validateCdnCacheHeader(raw, { requireSwr = false } = {}) {
  const d = parseCacheControl(raw);
  const issues = [];
  const noStore = d.has("no-store");
  const isPrivate = d.has("private");
  const noCache = d.has("no-cache");
  const sMaxAge = d.has("s-maxage") ? Number(d.get("s-maxage")) : 0;
  const swr = d.has("stale-while-revalidate") ? Number(d.get("stale-while-revalidate")) : 0;

  if (!raw || !String(raw).trim()) issues.push("missing_cache_control");
  if (isPrivate) issues.push("private_blocks_cdn");
  if (noCache) issues.push("no_cache_blocks_cdn");
  if (!noStore && !(Number.isFinite(sMaxAge) && sMaxAge > 0)) issues.push("missing_s_maxage");
  if (requireSwr && !noStore && !(Number.isFinite(swr) && swr > 0)) issues.push("missing_swr");

  const cacheable = !noStore && !isPrivate && !noCache && Number.isFinite(sMaxAge) && sMaxAge > 0;
  return {
    cacheable,
    noStore,
    sMaxAge: Number.isFinite(sMaxAge) && sMaxAge > 0 ? sMaxAge : 0,
    swr: Number.isFinite(swr) && swr > 0 ? swr : 0,
    hasPublic: d.has("public"),
    issues,
  };
}

// 將已設 s-maxage 的標頭補上 public（不改寫 no-store / private / 未設 s-maxage 的標頭）
export function normalizeCdnCacheHeader(raw) {
  const s = String(raw || "").trim();
  if (!s) return s;
  const info = validateCdnCacheHeader(s);
  if (!info.cacheable) return s;
  return info.hasPublic ? s : `public, ${s}`;
}

// 遇 CDN bypass 標頭（Set-Cookie / Vary:*）時移除 public 指令，避免誤標為可公開快取
export function stripPublicCacheHeader(raw) {
  const s = String(raw || "").trim();
  if (!s) return s;
  return s.split(",").map(p => p.trim()).filter(p => p && p.toLowerCase() !== "public").join(", ");
}

// 驗證回應標頭是否含會導致 Vercel CDN 無法快取的項目（Set-Cookie、Vary: *）
export function hasCdnBypassHeader(headers = {}) {
  const entries = headers instanceof Map ? [...headers.entries()]
    : Array.isArray(headers) ? headers
    : Object.entries(headers || {});
  for (const [k, v] of entries) {
    const lk = String(k || "").toLowerCase();
    if (lk === "set-cookie") {
      if (Array.isArray(v) ? v.some(x => String(x || "").trim()) : Boolean(String(v ?? "").trim())) return true;
    }
    if (lk === "vary") {
      const vals = Array.isArray(v) ? v : [v];
      if (vals.some(x => String(x || "").split(",").some(t => t.trim() === "*"))) return true;
    }
  }
  return false;
}
