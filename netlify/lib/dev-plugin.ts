// Vite plugin: serves /api from the same handler as the Netlify function, with
// in-memory storage, so the signing flow runs under `npm run dev` / `preview`.
// Emails are captured (GET /api/__dev/mails) instead of being sent.
import type { Plugin } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handle, mailKeyFrom, memoryKV, runReminders, sealFrom, type Mail } from "./esign";

export function esignDevApi(): Plugin {
  const kv = memoryKV();
  const seal = sealFrom(kv, {});
  const mailKey = mailKeyFrom(kv);
  const mails: Mail[] = [];
  const middleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = req.url ?? "";
    if (!url.startsWith("/api/") && url !== "/api") return next();
    if (url.startsWith("/api/__dev/run-reminders")) {
      const at = new URL(url, "http://x").searchParams.get("at");
      const sent = await runReminders(
        kv,
        {
          kv,
          seal,
          mailKey,
          origin: `http://${req.headers.host ?? "localhost"}`,
          sendMail: async (m) => void mails.push(m),
        },
        at ? new Date(at) : new Date(),
      );
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ sent }));
      return;
    }
    if (url.startsWith("/api/__dev/mails")) {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(mails));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const request = new Request(`http://${req.headers.host ?? "localhost"}${url}`, {
      method: req.method ?? "GET",
      headers,
      ...(body && req.method !== "GET" && req.method !== "HEAD" ? { body } : {}),
    });
    const response = await handle(request, {
      origin: `http://${req.headers.host ?? "localhost"}`,
      kv,
      seal,
      mailKey,
      ip: req.socket.remoteAddress ?? "127.0.0.1",
      sendMail: async (m) => {
        mails.push(m);
      },
    });
    res.statusCode = response.status;
    response.headers.forEach((v, k) => res.setHeader(k, v));
    res.end(Buffer.from(await response.arrayBuffer()));
  };
  return {
    name: "nopaydf-esign-dev-api",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
