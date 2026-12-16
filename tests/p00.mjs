import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.WISP_CHROME || undefined,
});
const result = {
  browser: browser.version(),
  node: process.version,
  B1: [],
  B2: [],
  B3: [],
  B4: [],
  B5: [],
  B6: {},
};
const rows = (id, n) =>
  Array.from({ length: n }, (_, i) => ({
    id: id + (i + 1),
    chat_id: id,
    type: "chat",
    timestamp: i + 1,
    body: "Message " + (i + 1),
    from_me: 0,
    reactions: [],
    ...(id === "m" && i % 5 === 0
      ? {
          type: "image",
          has_media: 1,
          media_id: "demo",
          media_status: "ready",
          media_width: 160,
          media_height: 100,
        }
      : {}),
  }));
async function run(kind) {
  let stream,
    total = kind === 2 ? 500 : 50,
    opens = 0;
  const id = kind === 2 ? "m" : "a",
    errors = [];
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, "http://localhost"),
      p = u.pathname;
    function json(x) {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(x));
    }
    if (p === "/api/events") {
      opens++;
      stream = res;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("retry: 100\n\n");
      return;
    }
    if (p === "/api/status")
      return json({
        whatsapp: { state: "connected", account: "a".repeat(64) },
        send: { enabled: true },
        chat_states: [
          {
            chat_id: id,
            closed: false,
            version: total,
            unread_sequence: total,
            read_sequence: kind === 2 ? 0 : 50,
            last_incoming_id: id + total,
            first_unread_id: kind === 2 ? "m1" : total > 50 ? "a51" : "",
          },
        ],
      });
    if (p === "/api/config") return json({ sendEnabled: true });
    if (p === "/api/chats")
      return json(
        [id, "b"].map((x) => ({
          id: x,
          name: x,
          type: "group",
          last_message_at: 50,
        })),
      );
    if (p.startsWith("/api/media/")) {
      res.setHeader("content-type", "image/svg+xml");
      return res.end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="green"/></svg>',
      );
    }
    const x = p.split("/")[3];
    if (p.endsWith("/messages"))
      return json(
        rows(x, total)
          .filter(
            (m) =>
              m.timestamp < Number(u.searchParams.get("beforeTs") || Infinity),
          )
          .slice(-Number(u.searchParams.get("limit") || 50)),
      );
    if (p.endsWith("/context")) return json(rows(x, 1));
    if (p.endsWith("/read"))
      return json({
        chat_id: x,
        version: total + 1,
        read_sequence: total,
        unread_sequence: total,
        last_incoming_id: x + total,
      });
    if (p.startsWith("/api/")) return json([]);
    if (p === "/" || /^\/assets\/[\w.-]+$/.test(p)) {
      res.setHeader(
        "content-type",
        p === "/"
          ? "text/html"
          : p.endsWith(".js")
            ? "application/javascript"
            : "text/css",
      );
      return res.end(
        await readFile("public" + (p === "/" ? "/index.html" : p)),
      );
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: "block",
  });
  let delivered = 0;
  const transport = await page.context().newCDPSession(page);
  await transport.send("Network.enable");
  transport.on("Network.eventSourceMessageReceived", (e) => {
    if (e.eventName === "message") delivered++;
  });
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto("http://127.0.0.1:" + server.address().port);
    await page.locator("#chatList .chat").first().waitFor();
    const open = async (x) =>
      page.evaluate(
        async ({ x, n }) => {
          const t = performance.now();
          document.querySelector('#chatList [data-id="' + x + '"]').click();
          const frame = () => new Promise((r) => requestAnimationFrame(r));
          while (
            !document.querySelector('[data-message-id="' + x + n + '"]') ||
            document.querySelector("#app").classList.contains("chat-preparing")
          ) {
            if (performance.now() - t > 15000) throw Error("Chat timeout " + x);
            await frame();
          }
          await frame();
          return Math.round(performance.now() - t);
        },
        { x, n: total },
      );
    const first = await open(id);
    if (kind === 1)
      result.B1.push({
        cold: [first, await open("b")],
        warm: [await open("a"), await open("b")],
      });
    if (kind === 2) {
      const count = await page.locator("[data-message-id]").count();
      assert.equal(count, 500);
      result.B2.push({
        ms: first,
        count,
        nodes: await page.locator("#messages *").count(),
        images: await page.locator("#messages img").count(),
      });
    }
    if (kind === 3) {
      const data = rows("b", 1050)
        .slice(50)
        .map((m) => "event: message\ndata: " + JSON.stringify(m) + "\n\n")
        .join("");
      const t = performance.now();
      stream.write(data);
      await page.waitForFunction(() =>
        document
          .querySelector('#chatList [data-id="b"]')
          .textContent.includes("Message 1050"),
      );
      result.B3.push(Math.round(performance.now() - t));
      assert.equal(delivered, 1000);
    }
    if (kind === 4) {
      const c = await page.context().newCDPSession(page);
      const sample = async (i) => {
        await page.waitForTimeout(350);
        await c.send("HeapProfiler.collectGarbage");
        const heap = await c.send("Runtime.getHeapUsage");
        result.B4.push({
          i,
          bytes: heap.usedSize,
          listChildren: await page.evaluate(() => document.querySelector("#messages").childNodes.length),
          ...(await c.send("Memory.getDOMCounters")),
        });
        console.error("B4", i);
      };
      await sample(0);
      for (let i = 1; i <= 100; i++) {
        await open(i % 2 ? "b" : "a");
        if (i % 10 === 0) {
          await page.locator("#mediaBtn").click();
          await page.locator("#gallery").waitFor();
          await page
            .getByRole("button", { name: "Back to chat", exact: true })
            .click();
          await page.locator("#composerInput").waitFor();
        }
        if (i % 25 === 0) await sample(i);
      }
    }
    if (kind === 5) {
      const t = performance.now();
      total = 250;
      stream.end();
      await page
        .locator('[data-message-id="a250"]')
        .waitFor({ state: "attached" });
      const ms = Math.round(performance.now() - t);
      await page.waitForTimeout(1000);
      const ids = await page
        .locator("[data-message-id]")
        .evaluateAll((els) => els.map((e) => e.dataset.messageId));
      const missing = rows("a", 250)
        .slice(50)
        .filter((m) => !ids.includes(m.id));
      assert.equal(missing.length,0);
      assert.equal(new Set(ids).size,ids.length);
      assert.equal(ids.length,250);
      assert.deepEqual(ids, rows("a", 250).map(m => m.id));
      result.B5.push({
        ms,
        opens,
        visibleInDOM: ids.length,
        duplicates: ids.length - new Set(ids).size,
        missing: missing.length,
        first: missing[0]?.id,
        last: missing.at(-1)?.id,
      });
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
    server.closeAllConnections();
    server.close();
  }
}
try {
  for (const k of process.env.WISP_B5_ONLY ? [5] : [1, 2, 3, 5, 4]) {
    for (let i = 0; i < (k === 4 || process.env.WISP_B5_ONLY ? 1 : 3); i++) await run(k);
    console.error(JSON.stringify(result["B" + k]));
  }
  for (const f of [
    "index.html",
    ...(await readdir("public/assets")).map((x) => "assets/" + x),
  ]) {
    const b = await readFile("public/" + f);
    result.B6[f] = [b.length, gzipSync(b).length];
  }
  const pkg = JSON.parse(await readFile("package.json", "utf8"));
  result.dependencies = pkg.dependencies;
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser.close();
}
