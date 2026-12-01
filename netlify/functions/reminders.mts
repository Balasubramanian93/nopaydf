// Hourly: send due reminder emails (automatic and Manage-page reminders).
import type { Config } from "@netlify/functions";
import { mailKeyFrom, runReminders, sealFrom } from "../lib/esign";
import { netlifyKV, resendMailer } from "../lib/netlify-kv";

export default async () => {
  const kv = netlifyKV();
  const sendMail = resendMailer();
  const sent = await runReminders(kv, {
    kv,
    seal: sealFrom(kv, {}),
    mailKey: mailKeyFrom(kv),
    origin: process.env["URL"] ?? "",
    ...(sendMail ? { sendMail } : {}),
  });
  return new Response(JSON.stringify({ sent }), {
    headers: { "content-type": "application/json" },
  });
};

export const config: Config = { schedule: "@hourly" };
