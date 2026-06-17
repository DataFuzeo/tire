import { createReadStream, existsSync, statSync } from "node:fs";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, "dist");
const dataDir = path.join(__dirname, "data");
const financeIntakePath = path.join(dataDir, "finance-intake.ndjson");
const indexPath = path.join(distDir, "index.html");
const port = Number(process.env.PORT || 4173);
const maxBodyBytes = 1_000_000;
const backendApiBase = (
  process.env.BACKEND_API_BASE_URL ??
  process.env.BACKEND_API_URL ??
  ""
).replace(/\/+$/, "");

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
};

function runtimeConfigScript() {
  const config = {
    TIRELOAN:
      process.env.TIRELOAN ??
      process.env.tireloan ??
      process.env.VITE_TIRELOAN ??
      "false",
    BACKEND_API_URL:
      process.env.BACKEND_API_URL ??
      process.env.BACKEND_API_BASE_URL ??
      process.env.VITE_BACKEND_API_URL ??
      "",
  };
  return `<script>window.__SIMPLY_TIRES_CONFIG__=${JSON.stringify(config)};</script>`;
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
  });
  res.end(JSON.stringify(payload));
}

async function readRawBody(req) {
  const chunks = [];
  let size = 0;

  await new Promise((resolve, reject) => {
    req.on("data", (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > maxBodyBytes) {
        reject(new Error("Payload too large"));
        return;
      }
      chunks.push(buffer);
    });

    req.on("end", resolve);
    req.on("error", reject);
  });

  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const raw = await readRawBody(req);
  if (!raw.length) return {};
  return JSON.parse(raw.toString("utf8"));
}

async function persistFinanceIntake(payload) {
  await mkdir(dataDir, { recursive: true });
  const record = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    payload,
  };
  await appendFile(financeIntakePath, `${JSON.stringify(record)}\n`, "utf8");
  return record;
}

async function sendIndex(res) {
  const html = await readFile(indexPath, "utf8");
  res.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Type": "text/html; charset=utf-8",
  });
  res.end(html.replace("</head>", `${runtimeConfigScript()}\n</head>`));
}

function sendFile(res, filePath, pathname) {
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    "Cache-Control": pathname.startsWith("/assets/")
      ? "public, max-age=31536000, immutable"
      : "no-cache",
    "Content-Type": mimeTypes[ext] ?? "application/octet-stream",
  });
  createReadStream(filePath).pipe(res);
}

async function proxyToBackend(req, res, targetPathWithQuery) {
  if (!backendApiBase) {
    sendJson(res, 503, {
      ok: false,
      error: "Backend API is not configured.",
    });
    return;
  }

  const method = req.method ?? "GET";
  const hasBody = method !== "GET" && method !== "HEAD";

  let body;
  if (hasBody) {
    body = await readRawBody(req);
  }

  const headers = {
    Accept: req.headers.accept ?? "application/json",
  };

  if (req.headers.authorization) {
    headers.Authorization = req.headers.authorization;
  }
  if (req.headers["x-application-token"]) {
    headers["X-Application-Token"] = req.headers["x-application-token"];
  }
  if (req.headers["x-api-key"]) {
    headers["X-API-KEY"] = req.headers["x-api-key"];
  }
  if (req.headers["idempotency-key"]) {
    headers["Idempotency-Key"] = req.headers["idempotency-key"];
  }
  if (req.headers["content-type"]) {
    headers["Content-Type"] = req.headers["content-type"];
  }

  const upstream = await fetch(`${backendApiBase}${targetPathWithQuery}`, {
    method,
    headers,
    body,
  });

  const responseBuffer = Buffer.from(await upstream.arrayBuffer());
  const responseContentType =
    upstream.headers.get("content-type") ?? "application/json; charset=utf-8";

  res.writeHead(upstream.status, {
    "Cache-Control": "no-store",
    "Content-Type": responseContentType,
  });

  res.end(responseBuffer);
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    const pathname = decodeURIComponent(url.pathname);

    if (pathname.startsWith("/api/v1/")) {
      try {
        await proxyToBackend(req, res, `${pathname}${url.search}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Backend proxy failed";
        const status = message === "Payload too large" ? 413 : 502;
        sendJson(res, status, { ok: false, error: message });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/finance-intake") {
      if (backendApiBase) {
        try {
          await proxyToBackend(req, res, "/api/v1/finance/captures/");
        } catch (error) {
          const message = error instanceof Error ? error.message : "Backend proxy failed";
          const status = message === "Payload too large" ? 413 : 502;
          sendJson(res, status, { ok: false, error: message });
        }
        return;
      }

      try {
        const body = await readJsonBody(req);
        const record = await persistFinanceIntake(body);
        sendJson(res, 201, {
          ok: true,
          id: record.id,
          createdAt: record.createdAt,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Invalid request";
        const status = message === "Payload too large" ? 413 : 400;
        sendJson(res, status, { ok: false, error: message });
      }
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405);
      res.end("Method Not Allowed");
      return;
    }

    const requestedPath = path.normalize(path.join(distDir, pathname));

    if (!requestedPath.startsWith(distDir)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    let filePath = requestedPath;
    if (existsSync(filePath) && statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "index.html");
    }

    if (filePath === indexPath) {
      await sendIndex(res);
      return;
    }

    if (existsSync(filePath) && statSync(filePath).isFile()) {
      sendFile(res, filePath, pathname);
      return;
    }

    await sendIndex(res);
  } catch (error) {
    console.error(error);
    res.writeHead(500);
    res.end("Internal Server Error");
  }
}).listen(port, "0.0.0.0", () => {
  console.log(`Simply Tires server listening on ${port}`);
});
