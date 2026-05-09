/**
 * Real HTTP-based browser automation engine.
 * Fetches actual web pages, parses HTML with cheerio,
 * extracts forms/prices/tables/links, and generates rich page snapshots.
 */

import * as cheerio from "cheerio";

export interface PageSnapshot {
  url: string;
  title: string;
  statusCode: number;
  html: string;
  text: string;
  links: Array<{ href: string; text: string }>;
  forms: Array<{
    action: string;
    method: string;
    fields: Array<{ type: string; name: string; placeholder?: string; label?: string }>;
    submitText?: string;
  }>;
  prices: Array<{ text: string; value: number; currency: string }>;
  tables: Array<{ headers: string[]; rows: string[][] }>;
  images: Array<{ src: string; alt: string }>;
  metaDescription?: string;
  headings: string[];
}

const BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9,id;q=0.8",
  "Accept-Encoding": "gzip, deflate, br",
  "Cache-Control": "no-cache",
  "Pragma": "no-cache",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Upgrade-Insecure-Requests": "1",
};

function extractPrices(text: string): Array<{ text: string; value: number; currency: string }> {
  const prices: Array<{ text: string; value: number; currency: string }> = [];
  const patterns = [
    { re: /\$\s*([\d,]+\.?\d*)/g, currency: "USD" },
    { re: /Rp\s*([\d.,]+)/gi, currency: "IDR" },
    { re: /IDR\s*([\d.,]+)/gi, currency: "IDR" },
    { re: /€\s*([\d,]+\.?\d*)/g, currency: "EUR" },
    { re: /£\s*([\d,]+\.?\d*)/g, currency: "GBP" },
    { re: /¥\s*([\d,]+)/g, currency: "JPY" },
    { re: /SGD\s*([\d,]+\.?\d*)/gi, currency: "SGD" },
    { re: /MYR\s*([\d,]+\.?\d*)/gi, currency: "MYR" },
    { re: /AED\s*([\d,]+\.?\d*)/gi, currency: "AED" },
  ];

  const seen = new Set<string>();
  for (const { re, currency } of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const raw = m[1].replace(/,/g, "");
      const value = parseFloat(raw);
      if (!isNaN(value) && value > 0 && value < 1e10) {
        const key = `${currency}:${value}`;
        if (!seen.has(key)) {
          seen.add(key);
          prices.push({ text: m[0].trim(), value, currency });
        }
      }
    }
  }
  return prices.sort((a, b) => a.value - b.value);
}

export async function fetchPage(url: string): Promise<PageSnapshot> {
  const start = Date.now();
  let html = "";
  let statusCode = 0;

  try {
    const res = await fetch(url, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(12000),
      redirect: "follow",
    });
    statusCode = res.status;
    html = await res.text();
  } catch (err: any) {
    throw new Error(`HTTP fetch failed: ${err.message?.slice(0, 80)}`);
  }

  const $ = cheerio.load(html);

  // Remove noise
  $("script, style, noscript, svg, iframe, [hidden]").remove();

  const title = $("title").text().trim() || url;
  const metaDescription = $('meta[name="description"]').attr("content")?.trim();

  // Extract clean text
  const bodyText = $("body").text().replace(/\s+/g, " ").trim().slice(0, 5000);

  // Headings
  const headings: string[] = [];
  $("h1, h2, h3").each((_, el) => {
    const h = $(el).text().trim();
    if (h && h.length > 1 && h.length < 200) headings.push(h);
  });

  // Links
  const links: PageSnapshot["links"] = [];
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") || "";
    const text = $(el).text().trim().slice(0, 100);
    if (href && !href.startsWith("javascript:") && !href.startsWith("#") && text) {
      try {
        const abs = new URL(href, url).href;
        links.push({ href: abs, text });
      } catch {}
    }
  });

  // Forms
  const forms: PageSnapshot["forms"] = [];
  $("form").each((_, formEl) => {
    const action = $(formEl).attr("action") || "";
    const method = $(formEl).attr("method")?.toUpperCase() || "GET";
    const fields: PageSnapshot["forms"][0]["fields"] = [];

    $(formEl).find("input, select, textarea").each((_, inputEl) => {
      const type = $(inputEl).attr("type") || inputEl.tagName.toLowerCase();
      const name = $(inputEl).attr("name") || $(inputEl).attr("id") || "";
      const placeholder = $(inputEl).attr("placeholder") || undefined;
      // Find associated label
      const id = $(inputEl).attr("id");
      const label = id ? $(`label[for="${id}"]`).text().trim() || undefined : undefined;
      if (name && type !== "hidden" && type !== "submit") {
        fields.push({ type, name, placeholder, label });
      }
    });

    const submitText = $(formEl).find("[type=submit], button").first().text().trim() || undefined;
    if (fields.length > 0) {
      try {
        const absAction = action ? new URL(action, url).href : url;
        forms.push({ action: absAction, method, fields, submitText });
      } catch {
        forms.push({ action, method, fields, submitText });
      }
    }
  });

  // Tables
  const tables: PageSnapshot["tables"] = [];
  $("table").each((_, tableEl) => {
    const headers: string[] = [];
    $(tableEl).find("th").each((_, th) => {
      headers.push($(th).text().trim());
    });
    const rows: string[][] = [];
    $(tableEl).find("tr").each((_, tr) => {
      const cells: string[] = [];
      $(tr).find("td").each((_, td) => {
        cells.push($(td).text().trim());
      });
      if (cells.length > 0) rows.push(cells);
    });
    if (headers.length > 0 || rows.length > 0) {
      tables.push({ headers, rows: rows.slice(0, 10) });
    }
  });

  // Prices — search in visible text
  const prices = extractPrices(bodyText + " " + title);

  // Images
  const images: PageSnapshot["images"] = [];
  $("img").each((_, el) => {
    const src = $(el).attr("src") || "";
    const alt = $(el).attr("alt") || "";
    if (src && !src.startsWith("data:")) {
      try {
        images.push({ src: new URL(src, url).href, alt });
      } catch {
        images.push({ src, alt });
      }
    }
  });

  return {
    url,
    title,
    statusCode,
    html,
    text: bodyText,
    links: links.slice(0, 30),
    forms,
    prices: prices.slice(0, 20),
    tables: tables.slice(0, 5),
    images: images.slice(0, 10),
    metaDescription,
    headings: headings.slice(0, 15),
  };
}

export function generatePageSnapshotHtml(snapshot: PageSnapshot, label: string): string {
  const priceHtml = snapshot.prices.length > 0
    ? snapshot.prices.slice(0, 6).map(p =>
      `<span class="price">${p.currency} ${p.text}</span>`
    ).join(" ")
    : "";

  const headingsHtml = snapshot.headings.slice(0, 5).map(h =>
    `<div class="heading">• ${h}</div>`
  ).join("");

  const formsHtml = snapshot.forms.length > 0 ? snapshot.forms.map(f => `
    <div class="form-box">
      <div class="form-title">📝 Form: ${f.action.slice(0, 60)} [${f.method}]</div>
      ${f.fields.map(field => `<div class="form-field">
        <span class="field-type">[${field.type}]</span>
        <span class="field-name">${field.name}</span>
        ${field.placeholder ? `<span class="field-placeholder">"${field.placeholder}"</span>` : ""}
      </div>`).join("")}
      ${f.submitText ? `<div class="form-submit">→ Submit: "${f.submitText}"</div>` : ""}
    </div>`).join("") : "";

  const linksHtml = snapshot.links.slice(0, 8).map(l =>
    `<a href="${l.href}" class="link-item">${l.text.slice(0, 50)}</a>`
  ).join("");

  return `<!DOCTYPE html>
<html><head>
<meta charset="UTF-8">
<title>📸 ${label} — ${snapshot.title}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',monospace;background:#0d1117;color:#e6edf3;padding:20px;font-size:12px}
  .snap-header{background:#161b22;border:1px solid #30363d;border-radius:10px;padding:16px;margin-bottom:12px}
  .snap-label{display:inline-block;background:#1f6feb22;border:1px solid #1f6feb;color:#58a6ff;padding:2px 10px;border-radius:12px;font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;margin-bottom:8px}
  .snap-title{font-size:16px;font-weight:700;color:#e6edf3;margin-bottom:4px}
  .snap-url{font-size:10px;color:#58a6ff;word-break:break-all;margin-bottom:4px}
  .snap-meta{font-size:10px;color:#8b949e}
  .section{background:#161b22;border:1px solid #30363d;border-radius:8px;padding:12px;margin-bottom:10px}
  h3{font-size:10px;font-weight:700;color:#8b949e;text-transform:uppercase;letter-spacing:.08em;margin-bottom:8px}
  .heading{color:#c9d1d9;margin-bottom:4px;font-size:12px}
  .price{background:#238636;color:#fff;padding:2px 8px;border-radius:4px;margin:2px;display:inline-block;font-weight:700;font-size:11px}
  .form-box{background:#0d1117;border:1px solid #21262d;border-radius:6px;padding:10px;margin-bottom:8px}
  .form-title{font-size:11px;color:#58a6ff;margin-bottom:6px;font-weight:700}
  .form-field{display:flex;gap:8px;padding:3px 0;font-size:10px;color:#8b949e;border-bottom:1px solid #21262d}
  .field-type{color:#f85149;min-width:50px;flex-shrink:0}
  .field-name{color:#e6edf3;flex:1}
  .field-placeholder{color:#8b949e;font-style:italic}
  .form-submit{color:#3fb950;font-size:11px;font-weight:700;margin-top:6px}
  .link-item{display:block;color:#58a6ff;text-decoration:none;padding:3px 0;border-bottom:1px solid #21262d;font-size:11px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .text-preview{font-size:11px;color:#8b949e;line-height:1.6;white-space:pre-wrap;word-break:break-word}
  .status{display:inline-flex;align-items:center;gap:4px;background:#1f2428;border:1px solid #30363d;border-radius:4px;padding:2px 8px;font-size:10px;margin-left:8px}
  .status-ok{color:#3fb950}.status-err{color:#f85149}
</style></head><body>
<div class="snap-header">
  <div class="snap-label">📸 Screenshot: ${label}</div>
  <div class="snap-title">${snapshot.title}</div>
  <div class="snap-url">${snapshot.url} <span class="status ${snapshot.statusCode < 400 ? "status-ok" : "status-err"}">${snapshot.statusCode < 400 ? "✓" : "✗"} HTTP ${snapshot.statusCode}</span></div>
  ${snapshot.metaDescription ? `<div class="snap-meta">${snapshot.metaDescription.slice(0, 150)}</div>` : ""}
</div>
${snapshot.headings.length > 0 ? `<div class="section"><h3>📑 Page Structure</h3>${headingsHtml}</div>` : ""}
${snapshot.prices.length > 0 ? `<div class="section"><h3>💰 Prices Found (${snapshot.prices.length})</h3>${priceHtml}</div>` : ""}
${snapshot.forms.length > 0 ? `<div class="section"><h3>📝 Forms Found (${snapshot.forms.length})</h3>${formsHtml}</div>` : ""}
${snapshot.links.length > 0 ? `<div class="section"><h3>🔗 Links (${snapshot.links.length})</h3>${linksHtml}</div>` : ""}
<div class="section"><h3>📄 Page Content</h3><div class="text-preview">${snapshot.text.slice(0, 800)}</div></div>
<div style="text-align:center;padding:12px;color:#484f58;font-size:10px">HTTP Browser Mode · ${new Date().toISOString()}</div>
</body></html>`;
}
