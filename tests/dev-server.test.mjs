import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createDevServer, DEFAULT_HOST } from "../scripts/dev.mjs";

async function listenLocal(server, host = "127.0.0.1") {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  const addr = server.address();
  return { addr, baseUrl: `http://${addr.address}:${addr.port}` };
}

async function closeServer(server) {
  await new Promise(resolve => server.close(() => resolve()));
}

test("dev server: 預設綁定 localhost (127.0.0.1)、JSON/urlencoded 解析、multipart 明確回 415、413/400/404 防護", async () => {
  assert.equal(DEFAULT_HOST, "127.0.0.1", "預設應綁定 127.0.0.1");
  const server = createDevServer({
    maxBodyBytes: 64,
    apiHandler: async (req, res) => {
      res.status(200).json({ ok: true, method: req.method, query: req.query, body: req.body });
    }
  });
  const { addr, baseUrl } = await listenLocal(server, DEFAULT_HOST);
  try {
    assert.equal(addr.address, "127.0.0.1");

    // 1. JSON POST
    const rJson = await fetch(`${baseUrl}/api/echo?a=1&a=2`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hello: "world" })
    });
    assert.equal(rJson.status, 200);
    const jJson = await rJson.json();
    assert.equal(jJson.query.route, "echo");
    assert.deepEqual(jJson.query.a, ["1", "2"]);
    assert.deepEqual(jJson.body, { hello: "world" });

    // 2. application/x-www-form-urlencoded POST
    const rForm = await fetch(`${baseUrl}/api/echo`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "k=v1&k=v2&single=ok"
    });
    assert.equal(rForm.status, 200);
    const jForm = await rForm.json();
    assert.deepEqual(jForm.body, { k: ["v1", "v2"], single: "ok" });

    // 3. multipart/form-data 明確標不支援 (415)
    const rMp = await fetch(`${baseUrl}/api/upload`, {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=----test" },
      body: "------test--\r\n"
    });
    assert.equal(rMp.status, 415);
    const jMp = await rMp.json();
    assert.equal(jMp.ok, false);
    assert.match(jMp.error, /multipart\/form-data/i);

    // 4. 413 Payload Too Large
    const r413 = await fetch(`${baseUrl}/api/echo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ big: "x".repeat(100) })
    });
    assert.equal(r413.status, 413);

    // 5. 400 Invalid JSON & Invalid URL encoding
    const r400Json = await fetch(`${baseUrl}/api/echo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{bad-json"
    });
    assert.equal(r400Json.status, 400);

    const r400Url = await fetch(`${baseUrl}/api/%E0%A4%A`);
    assert.equal(r400Url.status, 400);

    // 6. 404 空 route、多層 API route、不存在靜態檔
    const r404Empty = await fetch(`${baseUrl}/api/`);
    assert.equal(r404Empty.status, 404);
    const r404Nested = await fetch(`${baseUrl}/api/a/b`);
    assert.equal(r404Nested.status, 404);
    const r404Static = await fetch(`${baseUrl}/learner/__no_such_file__.txt`);
    assert.equal(r404Static.status, 404);
  } finally {
    await closeServer(server);
  }
});

test("dev server: API_HOST 代理模式正確轉發 POST body、headers 與 413 上限", async () => {
  const received = [];
  const upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    received.push({
      method: req.method,
      url: req.url,
      contentType: req.headers["content-type"],
      body: Buffer.concat(chunks).toString("utf8")
    });
    res.writeHead(201, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, proxied: true }));
  });
  const up = await listenLocal(upstream);
  const proxyServer = createDevServer({ proxyTarget: up.baseUrl, maxBodyBytes: 64 });
  const px = await listenLocal(proxyServer);
  try {
    const r = await fetch(`${px.baseUrl}/api/test-proxy?x=1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ msg: "hi" })
    });
    assert.equal(r.status, 201);
    const j = await r.json();
    assert.deepEqual(j, { ok: true, proxied: true });
    assert.equal(received.length, 1);
    assert.equal(received[0].method, "POST");
    assert.equal(received[0].url, "/api/test-proxy?x=1");
    assert.match(received[0].contentType, /application\/json/);
    assert.equal(received[0].body, JSON.stringify({ msg: "hi" }));

    // 代理模式 413
    const r413 = await fetch(`${px.baseUrl}/api/test-proxy`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ big: "y".repeat(100) })
    });
    assert.equal(r413.status, 413);
  } finally {
    await closeServer(proxyServer);
    await closeServer(upstream);
  }
});
