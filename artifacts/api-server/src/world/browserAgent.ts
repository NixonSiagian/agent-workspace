import type { Browser, BrowserContext, Page } from "playwright";
import { WorkspaceManager } from "./workspace.js";
import { fetchPage, generatePageSnapshotHtml, type PageSnapshot } from "./httpBrowser.js";

export interface BrowserStep {
  type: "navigate" | "click" | "type" | "scroll" | "screenshot" | "extract" | "wait" | "approval" | "select" | "hover";
  url?: string;
  selector?: string;
  text?: string;
  label?: string;
  description?: string;
  direction?: "up" | "down";
  pixels?: number;
  value?: string;
  mask?: boolean;
  summary?: string;
  data?: Record<string, any>;
}

export interface BrowserStepResult {
  step: BrowserStep;
  success: boolean;
  output?: string;
  screenshotFile?: string;
  error?: string;
}

let playwrightAvailable = false;
let workingExecutablePath: string | null = null;

// Known Playwright browser paths in this environment
const CHROMIUM_CANDIDATES = [
  "/tmp/pw-browsers/chromium-1217/chrome-linux64/chrome",
  "/tmp/pw-browsers/chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  ...(process.env.PLAYWRIGHT_BROWSERS_PATH
    ? [
        `${process.env.PLAYWRIGHT_BROWSERS_PATH}/chromium-1217/chrome-linux64/chrome`,
        `${process.env.PLAYWRIGHT_BROWSERS_PATH}/chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell`,
      ]
    : []),
];

const LAUNCH_ARGS = [
  "--no-sandbox",
  "--disable-setuid-sandbox",
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--disable-gl-drawing-for-tests",
  "--disable-extensions",
  "--disable-default-apps",
  "--disable-background-networking",
  "--disable-sync",
  "--no-first-run",
  "--headless=new",
];

async function getChromium() {
  try {
    const { chromium } = await import("playwright");
    return chromium;
  } catch (err: any) {
    console.log(`[Browser] Cannot import playwright: ${err.message?.slice(0, 80)}`);
    return null;
  }
}

export async function checkPlaywrightAvailable(): Promise<boolean> {
  const chromium = await getChromium();
  if (!chromium) return false;

  for (const executablePath of CHROMIUM_CANDIDATES) {
    try {
      console.log(`[Browser] Trying: ${executablePath}`);
      const browser = await chromium.launch({
        headless: true,
        executablePath,
        args: LAUNCH_ARGS,
        timeout: 20000,
      });
      await browser.close();
      playwrightAvailable = true;
      workingExecutablePath = executablePath;
      console.log(`[Browser] ✓ Playwright + Chromium ready: ${executablePath}`);
      return true;
    } catch (err: any) {
      console.log(`[Browser] ✗ Failed with ${executablePath.split("/").pop()}: ${err.message?.slice(0, 120)}`);
    }
  }

  playwrightAvailable = false;
  console.log(`[Browser] No working Chromium found — HTTP mode active`);
  return false;
}

export class BrowserSession {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private workspace: WorkspaceManager;
  private onLog: (line: string) => void;
  private screenshotCount = 0;
  public screenshots: string[] = [];
  public extractedData: Array<{ label: string; content: string }> = [];
  private usePlaywright: boolean;
  private currentSnapshot: PageSnapshot | null = null;

  constructor(workspace: WorkspaceManager, onLog: (line: string) => void, usePlaywright = true) {
    this.workspace = workspace;
    this.onLog = onLog;
    this.usePlaywright = usePlaywright && playwrightAvailable;
  }

  async launch(): Promise<boolean> {
    if (!this.usePlaywright) {
      this.onLog("🌐 browser.launch() → Using enhanced HTTP mode (Playwright unavailable)");
      return true;
    }
    const chromium = await getChromium();
    if (!chromium) {
      this.usePlaywright = false;
      this.onLog("🌐 browser.launch() → Playwright not available, using HTTP mode");
      return true;
    }
    try {
      this.onLog("🌐 browser.launch() → Starting headless Chromium...");
      const launchOptions: any = {
        headless: true,
        args: [...LAUNCH_ARGS, "--window-size=1280,800"],
        timeout: 30000,
      };
      if (workingExecutablePath) {
        launchOptions.executablePath = workingExecutablePath;
        this.onLog(`🌐 browser.launch() → Using: ${workingExecutablePath.split("/").pop()}`);
      }
      this.browser = await chromium.launch(launchOptions);
      this.context = await this.browser.newContext({
        viewport: { width: 1280, height: 800 },
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        locale: "en-US",
      });
      this.page = await this.context.newPage();
      this.onLog("✓ 🌐 browser.launch() → Chromium ready (1280×800 headless)");
      return true;
    } catch (err: any) {
      this.usePlaywright = false;
      this.onLog(`⚠️ browser.launch() → Chromium failed (${err.message?.slice(0, 80)}), using HTTP mode`);
      return false;
    }
  }

  async open(url: string): Promise<string> {
    const start = Date.now();
    this.onLog(`🌐 browser.open("${url}")`);
    if (this.usePlaywright && this.page) {
      try {
        await this.page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
        const title = await this.page.title();
        const ms = Date.now() - start;
        this.onLog(`✓ 🌐 browser.open → "${title}" loaded (${ms}ms)`);
        return title;
      } catch (err: any) {
        this.onLog(`✗ 🌐 browser.open error: ${err.message?.slice(0, 80)}`);
        return "";
      }
    } else {
      // Enhanced HTTP browser
      try {
        const snapshot = await fetchPage(url);
        this.currentSnapshot = snapshot;
        this.currentTitle = snapshot.title;
        const ms = Date.now() - start;
        const priceInfo = snapshot.prices.length > 0 ? ` | 💰 ${snapshot.prices.length} prices found` : "";
        const formInfo = snapshot.forms.length > 0 ? ` | 📝 ${snapshot.forms.length} forms` : "";
        this.onLog(`✓ 🌐 browser.open → "${snapshot.title}" (HTTP ${snapshot.statusCode}, ${ms}ms${priceInfo}${formInfo})`);
        if (snapshot.headings.length > 0) {
          this.onLog(`   📑 Headings: ${snapshot.headings.slice(0, 3).join(" | ")}`);
        }
        if (snapshot.prices.length > 0) {
          this.onLog(`   💰 Prices: ${snapshot.prices.slice(0, 4).map(p => p.text).join(", ")}`);
        }
        return snapshot.title;
      } catch (err: any) {
        this.onLog(`✗ 🌐 browser.open error: ${err.message?.slice(0, 60)}`);
        return "";
      }
    }
  }

  async click(selector: string, description?: string): Promise<boolean> {
    const label = description || selector;
    this.onLog(`🖱️ browser.click("${label.slice(0, 60)}")`);
    if (this.usePlaywright && this.page) {
      try {
        // Try multiple strategies: CSS selector, text content, role
        const strategies = [
          () => this.page!.click(selector, { timeout: 5000 }),
          () => this.page!.getByText(selector, { exact: false }).first().click({ timeout: 5000 }),
          () => this.page!.getByRole("button", { name: selector }).click({ timeout: 5000 }),
          () => this.page!.getByRole("link", { name: selector }).click({ timeout: 5000 }),
        ];
        let clicked = false;
        for (const strategy of strategies) {
          try { await strategy(); clicked = true; break; } catch {}
        }
        if (clicked) {
          await this.page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
          this.onLog(`✓ 🖱️ browser.click → "${label.slice(0, 40)}" clicked`);
          return true;
        } else {
          this.onLog(`✗ 🖱️ browser.click → "${label.slice(0, 40)}" not found`);
          return false;
        }
      } catch (err: any) {
        this.onLog(`✗ 🖱️ browser.click error: ${err.message?.slice(0, 60)}`);
        return false;
      }
    } else {
      this.onLog(`ℹ️ browser.click → "${label.slice(0, 40)}" [simulated in HTTP mode]`);
      return true;
    }
  }

  async type(selector: string, text: string, mask = false): Promise<boolean> {
    const displayText = mask ? "●".repeat(Math.min(text.length, 8)) : `"${text.slice(0, 40)}"`;
    this.onLog(`⌨️ browser.type(${selector.slice(0, 30)}, ${displayText})`);
    if (this.usePlaywright && this.page) {
      try {
        const strategies = [
          () => this.page!.fill(selector, text, { timeout: 5000 }),
          () => this.page!.getByPlaceholder(selector, { exact: false }).fill(text, { timeout: 5000 }),
          () => this.page!.getByLabel(selector, { exact: false }).fill(text, { timeout: 5000 }),
        ];
        let typed = false;
        for (const strategy of strategies) {
          try { await strategy(); typed = true; break; } catch {}
        }
        if (typed) {
          this.onLog(`✓ ⌨️ browser.type → input filled (${text.length} chars)`);
          return true;
        } else {
          this.onLog(`✗ ⌨️ browser.type → selector not found`);
          return false;
        }
      } catch (err: any) {
        this.onLog(`✗ ⌨️ browser.type error: ${err.message?.slice(0, 60)}`);
        return false;
      }
    } else {
      this.onLog(`ℹ️ ⌨️ browser.type → "${text.slice(0, 30)}" [simulated in HTTP mode]`);
      return true;
    }
  }

  async scroll(direction: "up" | "down" = "down", pixels = 400): Promise<void> {
    this.onLog(`📜 browser.scroll(${direction}, ${pixels}px)`);
    if (this.usePlaywright && this.page) {
      try {
        const delta = direction === "down" ? pixels : -pixels;
        await this.page.evaluate((d) => window.scrollBy(0, d), delta);
        await this.page.waitForTimeout(300);
        this.onLog(`✓ 📜 browser.scroll → scrolled ${direction} ${pixels}px`);
      } catch (err: any) {
        this.onLog(`✗ 📜 browser.scroll error: ${err.message?.slice(0, 60)}`);
      }
    } else {
      this.onLog(`ℹ️ 📜 browser.scroll → [simulated]`);
    }
  }

  async screenshot(label = "screenshot"): Promise<string | null> {
    this.screenshotCount++;
    const filename = `screenshot-${String(this.screenshotCount).padStart(2, "0")}-${label.replace(/[^a-z0-9]/gi, "-").toLowerCase().slice(0, 30)}.png`;
    this.onLog(`📸 browser.screenshot("${label}")`);
    if (this.usePlaywright && this.page) {
      try {
        const buf = await this.page.screenshot({ type: "png", fullPage: false });
        await this.workspace.writeFileBinary(filename, buf);
        this.screenshots.push(filename);
        this.onLog(`✓ 📸 browser.screenshot → saved ${filename} (${Math.round(buf.length / 1024)}KB)`);
        return filename;
      } catch (err: any) {
        this.onLog(`✗ 📸 browser.screenshot error: ${err.message?.slice(0, 60)}`);
        return null;
      }
    } else {
      // HTTP mode — generate a rich HTML snapshot of the current page
      const htmlFilename = filename.replace(".png", ".html");
      if (this.currentSnapshot) {
        const snapshotHtml = generatePageSnapshotHtml(this.currentSnapshot, label);
        await this.workspace.writeFile(htmlFilename, snapshotHtml);
        this.screenshots.push(htmlFilename);
        const priceCount = this.currentSnapshot.prices.length;
        const formCount = this.currentSnapshot.forms.length;
        this.onLog(`✓ 📸 browser.screenshot → ${htmlFilename} (${priceCount} prices, ${formCount} forms, ${this.currentSnapshot.links.length} links)`);
        return htmlFilename;
      } else {
        const placeholder = `<!DOCTYPE html><html><body style="font-family:monospace;background:#0d1117;color:#e6edf3;padding:20px">
<h2>📸 ${label}</h2><p>No page loaded yet.</p></body></html>`;
        await this.workspace.writeFile(htmlFilename, placeholder);
        this.screenshots.push(htmlFilename);
        this.onLog(`ℹ️ 📸 browser.screenshot → empty snapshot (no page loaded)`);
        return htmlFilename;
      }
    }
  }

  private currentTitle = "";

  async extract(selector?: string): Promise<string> {
    this.onLog(`🔎 browser.extract(${selector ? `"${selector.slice(0, 40)}"` : "page"})`);
    if (this.usePlaywright && this.page) {
      try {
        let content: string;
        if (selector) {
          try {
            const el = await this.page.locator(selector).first();
            content = await el.innerText({ timeout: 5000 });
          } catch {
            content = await this.page.innerText("body");
          }
        } else {
          content = await this.page.innerText("body");
        }
        const trimmed = content.replace(/\s+/g, " ").trim().slice(0, 2000);
        this.onLog(`✓ 🔎 browser.extract → ${trimmed.length} chars extracted`);
        this.extractedData.push({ label: selector || "page", content: trimmed });
        return trimmed;
      } catch (err: any) {
        this.onLog(`✗ 🔎 browser.extract error: ${err.message?.slice(0, 60)}`);
        return "";
      }
    } else {
      // HTTP mode — use rich snapshot data
      if (!this.currentSnapshot) {
        this.onLog(`ℹ️ 🔎 browser.extract → No page loaded`);
        return "";
      }
      const snap = this.currentSnapshot;
      let content = snap.text;

      // If selector looks like a semantic extraction request, return relevant data
      if (selector) {
        const sl = selector.toLowerCase();
        if (sl.includes("price") || sl.includes("cost")) {
          content = snap.prices.map(p => `${p.currency} ${p.text}`).join(", ") || snap.text;
        } else if (sl.includes("form") || sl.includes("input")) {
          content = snap.forms.map(f => `Form[${f.method}] → ${f.fields.map(fi => fi.name).join(", ")}`).join("\n") || snap.text;
        } else if (sl.includes("link") || sl.includes("a[")) {
          content = snap.links.map(l => `${l.text}: ${l.href}`).join("\n");
        } else if (sl.includes("table")) {
          content = snap.tables.map(t => t.headers.join("\t") + "\n" + t.rows.map(r => r.join("\t")).join("\n")).join("\n\n");
        } else if (sl.includes("h1") || sl.includes("heading")) {
          content = snap.headings.join("\n");
        }
      }

      const trimmed = content.slice(0, 2000);
      const priceNote = snap.prices.length > 0 ? ` | Found ${snap.prices.length} prices: ${snap.prices.slice(0,3).map(p=>p.text).join(", ")}` : "";
      const formNote = snap.forms.length > 0 ? ` | Found ${snap.forms.length} forms` : "";
      this.onLog(`✓ 🔎 browser.extract → ${trimmed.length} chars${priceNote}${formNote}`);
      this.extractedData.push({ label: selector || "page", content: trimmed });
      return trimmed;
    }
  }

  async getTitle(): Promise<string> {
    if (this.usePlaywright && this.page) {
      this.currentTitle = await this.page.title().catch(() => "");
      return this.currentTitle;
    }
    return this.currentTitle;
  }

  async getCurrentUrl(): Promise<string> {
    if (this.usePlaywright && this.page) {
      return this.page.url();
    }
    return "";
  }

  async waitForSelector(selector: string, timeout = 5000): Promise<boolean> {
    if (this.usePlaywright && this.page) {
      try {
        await this.page.waitForSelector(selector, { timeout });
        this.onLog(`✓ ⏳ browser.wait("${selector.slice(0, 40)}") → found`);
        return true;
      } catch {
        this.onLog(`✗ ⏳ browser.wait("${selector.slice(0, 40)}") → timeout`);
        return false;
      }
    }
    return true;
  }

  async select(selector: string, value: string): Promise<boolean> {
    this.onLog(`🔽 browser.select("${selector.slice(0, 30)}", "${value}")`);
    if (this.usePlaywright && this.page) {
      try {
        await this.page.selectOption(selector, value, { timeout: 5000 });
        this.onLog(`✓ 🔽 browser.select → "${value}" selected`);
        return true;
      } catch (err: any) {
        this.onLog(`✗ 🔽 browser.select error: ${err.message?.slice(0, 60)}`);
        return false;
      }
    }
    return true;
  }

  isUsingPlaywright(): boolean {
    return this.usePlaywright;
  }

  async close(): Promise<void> {
    this.onLog("🌐 browser.close()");
    if (this.browser) {
      try { await this.browser.close(); } catch {}
      this.browser = null;
      this.context = null;
      this.page = null;
    }
    this.onLog(`✓ 🌐 browser.close() → session ended. ${this.screenshots.length} screenshots, ${this.extractedData.length} extractions.`);
  }
}

// Initialize Playwright availability check on module load
checkPlaywrightAvailable().then(ok => {
  if (ok) console.log("[Browser] Playwright + Chromium ready");
  else console.log("[Browser] Playwright unavailable — HTTP mode active");
}).catch(() => {
  console.log("[Browser] Browser check failed — HTTP mode active");
});
