// /api/* — encrypted e-sign agreements. See netlify/lib/esign.ts.
import type { Config, Context } from "@netlify/functions";
import { handle, mailKeyFrom, sealFrom } from "../lib/esign";
import { netlifyKV, resendMailer } from "../lib/netlify-kv";

const kv = netlifyKV();
const seal = sealFrom(kv, {
  keyPem: process.env["SEAL_KEY_PEM"],
  certPem: process.env["SEAL_CERT_PEM"],
});
const sendMail = resendMailer();
const mailKey = mailKeyFrom(kv);

export default async (req: Request, context: Context) =>
  handle(req, {
    kv,
    seal,
    mailKey,
    ip: context.ip,
    origin: process.env["URL"] ?? new URL(req.url).origin,
    ...(sendMail ? { sendMail } : {}),
  });

export const config: Config = { path: "/api/*" };
