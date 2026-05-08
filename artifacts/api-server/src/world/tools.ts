import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

export interface ToolResult {
  tool: string;
  args: string;
  output: string;
  duration: number;
  success: boolean;
  error?: string;
}

function formatLog(icon: string, tool: string, args: string, output: string, ms: number, ok: boolean): string {
  const status = ok ? "✓" : "✗";
  const short = output.length > 200 ? output.slice(0, 200) + "…" : output;
  return `${status} ${icon} ${tool}(${args}) → ${short} [${ms}ms]`;
}

// ─── browser.fetch ───────────────────────────────────────────────────────────

export async function browserFetch(
  url: string,
  onLog?: (line: string) => void
): Promise<{ content: string; title: string; url: string; ok: boolean }> {
  const start = Date.now();
  onLog?.(`🌐 browser.fetch("${url}")`);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; AI-Colony-Bot/1.0)",
        "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9",
      },
      signal: AbortSignal.timeout(9000),
    });
    const html = await res.text();

    const titleMatch = html.match(/<title[^>]*>(.*?)<\/title>/is);
    const title = (titleMatch?.[1] || url)
      .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&#\d+;/g, " ").trim().slice(0, 120);

    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 3500);

    const ms = Date.now() - start;
    onLog?.(formatLog("🌐", "browser.fetch", `"${url.slice(0, 40)}"`, `"${title}" (${text.length} chars)`, ms, true));
    return { content: text, title, url, ok: true };
  } catch (err: any) {
    const ms = Date.now() - start;
    onLog?.(formatLog("🌐", "browser.fetch", `"${url.slice(0, 40)}"`, `ERROR: ${err.message}`, ms, false));
    return { content: "", title: url, url, ok: false };
  }
}

// ─── browser.search ──────────────────────────────────────────────────────────

export async function webSearch(
  query: string,
  onLog?: (line: string) => void
): Promise<string[]> {
  const start = Date.now();
  onLog?.(`🔍 browser.search("${query}")`);
  try {
    // DuckDuckGo Instant Answer API (no key required)
    const enc = encodeURIComponent(query);
    const res = await fetch(`https://api.duckduckgo.com/?q=${enc}&format=json&no_html=1&skip_disambig=1`, {
      headers: { "User-Agent": "AI-Colony-Bot/1.0" },
      signal: AbortSignal.timeout(6000),
    });
    const data: any = await res.json();
    const results: string[] = [];
    if (data.AbstractText) results.push(data.AbstractText.slice(0, 600));
    if (data.RelatedTopics) {
      for (const t of (data.RelatedTopics as any[]).slice(0, 3)) {
        if (t.Text) results.push(t.Text.slice(0, 300));
      }
    }
    const ms = Date.now() - start;
    onLog?.(formatLog("🔍", "browser.search", `"${query}"`, `${results.length} results found`, ms, true));
    return results;
  } catch (err: any) {
    const ms = Date.now() - start;
    onLog?.(formatLog("🔍", "browser.search", `"${query}"`, `ERROR: ${err.message}`, ms, false));
    return [];
  }
}

// ─── terminal.exec ───────────────────────────────────────────────────────────

export async function terminalExec(
  cmd: string,
  cwd: string,
  onLog?: (line: string) => void,
  timeout = 45000
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const start = Date.now();
  onLog?.(`💻 terminal.exec("${cmd.slice(0, 60)}")`);
  try {
    const { stdout, stderr } = await execAsync(cmd, {
      cwd,
      timeout,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, NODE_ENV: "development", CI: "true" },
    });
    const ms = Date.now() - start;
    const out = (stdout || "").trim();
    onLog?.(formatLog("💻", "terminal.exec", `"${cmd.slice(0, 40)}"`, out.slice(0, 200) || "OK", ms, true));
    return { stdout: out, stderr: (stderr || "").trim(), exitCode: 0 };
  } catch (err: any) {
    const ms = Date.now() - start;
    const errOut = (err.stderr || err.stdout || err.message || "failed").trim();
    onLog?.(formatLog("💻", "terminal.exec", `"${cmd.slice(0, 40)}"`, errOut.slice(0, 200), ms, false));
    return {
      stdout: (err.stdout || "").trim(),
      stderr: errOut,
      exitCode: typeof err.code === "number" ? err.code : 1,
    };
  }
}

// ─── filesystem helpers ───────────────────────────────────────────────────────

export function fsWriteLog(filename: string, bytes: number, onLog?: (l: string) => void) {
  onLog?.(`📁 filesystem.write("${filename}") → ${bytes} bytes`);
}

export function fsReadLog(filename: string, bytes: number, onLog?: (l: string) => void) {
  onLog?.(`📂 filesystem.read("${filename}") → ${bytes} chars`);
}

// ─── deploy helpers ───────────────────────────────────────────────────────────

export function getPreviewUrl(taskId: string, filename = "index.html"): string {
  const domain = process.env.REPLIT_DEV_DOMAIN || process.env.REPL_SLUG || "localhost:8080";
  const base = domain.includes("localhost") ? `http://${domain}` : `https://${domain}`;
  return `${base}/api/workspace/${taskId}/preview/${filename}`;
}

export function getWorkspaceUrl(taskId: string): string {
  const domain = process.env.REPLIT_DEV_DOMAIN || "localhost:8080";
  const base = domain.includes("localhost") ? `http://${domain}` : `https://${domain}`;
  return `${base}/api/workspace/${taskId}/preview/`;
}
