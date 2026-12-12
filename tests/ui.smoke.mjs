/**
 * Browser smoke test for the UI (optional, needs Chrome installed).
 *
 *   node tests/ui.smoke.mjs
 *
 * Serves the extension folder over http, launches headless Chrome, drives the
 * interface through the DevTools protocol and fails on any page exception.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(process.cwd());
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findChrome() {
  const found = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    console.log("Chrome not found — set CHROME_PATH to run this smoke test. Skipping.");
    process.exit(0);
  }
  return found;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = decodeURIComponent(String(req.url || "/").split("?")[0]);
      if (url === "/favicon.ico") return res.writeHead(204).end();
      const file = path.join(ROOT, url === "/" ? "app.html" : url);
      if (!file.startsWith(ROOT)) return res.writeHead(403).end("forbidden");
      fs.readFile(file, (error, data) => {
        if (error) return res.writeHead(404).end("not found");
        res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
        res.end(data);
      });
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function waitForTarget(port) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      const page = targets.find((t) => t.type === "page" && /^http:\/\/127\.0\.0\.1/.test(t.url));
      if (page) return page;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error("Chrome did not expose a page target in time");
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const pending = new Map();
    const errors = [];
    let nextId = 1;

    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id && pending.has(message.id)) {
        const { resolve: done, reject: fail } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) fail(new Error(message.error.message));
        else done(message.result);
        return;
      }
      if (message.method === "Runtime.exceptionThrown") {
        const details = message.params.exceptionDetails;
        errors.push(details.exception?.description || details.text || "page exception");
      }
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
        errors.push(message.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
      }
      if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
        errors.push(message.params.entry.text);
      }
    });

    socket.addEventListener("error", reject);
    socket.addEventListener("open", () => {
      const send = (method, params = {}) =>
        new Promise((done, fail) => {
          const id = nextId += 1;
          pending.set(id, { resolve: done, reject: fail });
          socket.send(JSON.stringify({ id, method, params }));
        });
      send("Runtime.enable")
        .then(() => send("Log.enable"))
        .then(() => resolve({ send, errors, close: () => socket.close() }))
        .catch(reject);
    });
  });
}

async function main() {
  const chrome = findChrome();
  const server = await startServer();
  const appPort = server.address().port;
  const debugPort = await freePort();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "schema-studio-chrome-"));

  const child = spawn(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      "--window-size=1100,900",
      `http://127.0.0.1:${appPort}/app.html?full=1`,
    ],
    { stdio: "ignore" }
  );

  let client;
  let passed = 0;
  const failures = [];

  const check = async (name, fn) => {
    try {
      const result = await fn();
      if (result === false) throw new Error("assertion returned false");
      passed += 1;
      console.log(`  ok   ${name}`);
    } catch (error) {
      failures.push({ name, error });
      console.log(`  FAIL ${name}\n       ${String(error.message).split("\n")[0]}`);
    }
  };

  try {
    const target = await waitForTarget(debugPort);
    client = await connect(target.webSocketDebuggerUrl);
    const { send } = client;
    const evaluate = async (expression) => {
      const result = await send("Runtime.evaluate", {
        expression: `(async () => { ${expression} })()`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      }
      return result.result.value;
    };

    const waitFor = async (expression, timeout = 6000) => {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        const value = await evaluate(`return Boolean(${expression});`);
        if (value) return true;
        await sleep(120);
      }
      return false;
    };

    console.log("\nSchema Studio UI smoke test\n");

    await check("app boots and renders the detection card", async () => {
      const ready = await waitFor("document.querySelector('#main .detect')");
      if (!ready) throw new Error("detection card never rendered");
      return true;
    });

    await check("generated JSON-LD renders with syntax highlighting", async () => {
      const value = await evaluate(`
        const code = document.querySelector('.code-wrap .code');
        return code ? { len: code.innerHTML.length, keys: document.querySelectorAll('.code .tok-key').length } : null;
      `);
      if (!value || value.len < 100 || value.keys < 3) throw new Error(`bad code panel ${JSON.stringify(value)}`);
      return true;
    });

    await check("validation tab lists checks with a score", async () => {
      await evaluate(`document.querySelector('[data-outtab="validation"]').click();`);
      await sleep(200);
      const value = await evaluate(`
        return {
          score: Number(document.querySelector('.ring span').textContent),
          checks: document.querySelectorAll('.check-item').length,
        };
      `);
      if (!(value.score >= 0 && value.score <= 100)) throw new Error("score not in range");
      if (value.checks < 8) throw new Error(`only ${value.checks} checks`);
      return true;
    });

    await check("rail navigates to Business, Entities and Patterns", async () => {
      for (const [view, needle] of [
        ["profile", "Business profile"],
        ["topics", "Entity graph"],
        ["patterns", "URL patterns"],
      ]) {
        await evaluate(`document.querySelector('[data-go="${view}"]').click();`);
        await sleep(150);
        const title = await evaluate(`return document.querySelector('#main h1')?.textContent || '';`);
        if (!title.includes(needle)) throw new Error(`${view} view shows "${title}"`);
      }
      return true;
    });

    await check("editing the business profile persists", async () => {
      await evaluate(`document.querySelector('[data-go="profile"]').click();`);
      await sleep(150);
      await evaluate(`
        const input = document.querySelector('[data-bind="business.name"]');
        input.value = 'Acme Flooring';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      `);
      await sleep(1400);
      const stored = await evaluate(`return localStorage.getItem('schemaStudio.v1') || '';`);
      if (!stored.includes("Acme Flooring")) throw new Error("profile was not saved to storage");
      return true;
    });

    await check("adding a service area city appends an editor row", async () => {
      const before = await evaluate(
        `return document.querySelectorAll('[data-bind$=".name"][data-bind^="business.serviceArea.cities."]').length;`
      );
      await evaluate(`document.querySelector('[data-action="add-cities"]').click();`);
      await sleep(200);
      const after = await evaluate(
        `return document.querySelectorAll('[data-bind$=".name"][data-bind^="business.serviceArea.cities."]').length;`
      );
      if (after !== before + 1) throw new Error(`${before} -> ${after}`);
      return true;
    });

    await check("a pasted URL is detected as a product page", async () => {
      await evaluate(`document.querySelector('[data-go="generate"]').click();`);
      await sleep(150);
      await evaluate(`
        const input = document.querySelector('#manualUrl');
        input.value = 'https://shop.example.com/products/walnut-plank/';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('[data-action="use-url"]').click();
      `);
      await sleep(500);
      const value = await evaluate(`
        return {
          type: document.querySelector('[data-action="set-type"]').value,
          pill: document.querySelector('.detect .pill').textContent,
          chip: document.querySelector('#urlText').textContent,
          productField: Boolean(document.querySelector('[data-bind="productName"]')),
        };
      `);
      if (value.type !== "product") throw new Error(`type=${value.type}`);
      if (!value.productField) throw new Error("product fields missing");
      if (!value.chip.includes("walnut-plank")) throw new Error(`chip=${value.chip}`);
      return true;
    });

    await check("switching the page type re-renders its fields", async () => {
      await evaluate(`
        const select = document.querySelector('[data-action="set-type"]');
        select.value = 'location';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      `);
      await sleep(300);
      await evaluate(`document.querySelector('[data-outtab="json"]').click();`);
      await sleep(150);
      const value = await evaluate(`
        return {
          type: document.querySelector('[data-action="set-type"]')?.value || '',
          city: Boolean(document.querySelector('[data-bind="cityKey"], [data-bind="locationName"]')),
          json: document.querySelector('.code-wrap .code')?.textContent || '',
          panels: document.querySelectorAll('.code-wrap').length,
          body: (document.querySelector('#outBody')?.innerHTML || '').slice(0, 80),
          view: document.querySelectorAll('#main .output').length,
        };
      `);
      if (value.type !== "location") throw new Error(`type=${value.type}`);
      if (!value.city) throw new Error("location field missing");
      if (!value.json.includes('"@type": "LocalBusiness"') && !value.json.includes('"@type": "HomeAndConstructionBusiness"')) {
        throw new Error(`location schema did not render: ${JSON.stringify(value)}`);
      }
      return true;
    });

    await check("deploy dialog opens with PHP, Liquid and JSON snippets", async () => {
      await evaluate(`document.querySelector('[data-action="deploy"]').click();`);
      await sleep(300);
      const first = await evaluate(`
        const dialog = document.querySelector('#deployDialog');
        return { open: Boolean(dialog && dialog.open), code: dialog?.querySelector('.modal-code')?.textContent || '' };
      `);
      if (!first.open) throw new Error("dialog did not open");
      if (!first.code.includes("wp_head")) throw new Error("PHP snippet missing");
      await evaluate(`document.querySelector('#deployDialog [data-deploy="liquid"]').click();`);
      await sleep(200);
      const liquid = await evaluate(`return document.querySelector('#deployDialog .modal-code').textContent;`);
      if (!liquid.includes("application/ld+json")) throw new Error("Liquid tab did not switch");
      await evaluate(`document.querySelector('#deployDialog [data-action="close-deploy"]').click();`);
      return true;
    });

    await check("pattern rule test reports a result", async () => {
      await evaluate(`document.querySelector('[data-go="patterns"]').click();`);
      await sleep(150);
      await evaluate(`document.querySelector('[data-action="rule-from-url"]').click();`);
      await sleep(250);
      await evaluate(`document.querySelector('#testUrl').value = 'https://shop.example.com/products/walnut-plank/';`);
      await evaluate(`document.querySelector('[data-action="test-url"]').click();`);
      await sleep(250);
      const value = await evaluate(`return document.querySelector('#testResult').textContent.trim();`);
      if (!value || /no signals/i.test(value) && value.length < 20) throw new Error(`result="${value}"`);
      if (!value.includes("%")) throw new Error(`result="${value}"`);
      return true;
    });

    await check("no uncaught page exceptions during the run", async () => {
      const noise = client.errors.filter((line) => line && !/favicon/i.test(line));
      if (noise.length) throw new Error(noise.join(" | "));
      return true;
    });
  } finally {
    if (client) client.close();
    child.kill();
    server.close();
    await sleep(300);
    fs.rmSync(profileDir, { recursive: true, force: true });
  }

  console.log(`\n${passed} passed, ${failures.length} failed\n`);
  if (failures.length) {
    failures.forEach(({ name, error }) => console.log(`${name}\n${error.stack}\n`));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
