// Daily: delete e-sign envelopes past their retention period.
import type { Config } from "@netlify/functions";
import { cleanup } from "../lib/esign";
import { netlifyKV } from "../lib/netlify-kv";

export default async () => {
  const removed = await cleanup(netlifyKV());
  return new Response(JSON.stringify({ removed }), {
    headers: { "content-type": "application/json" },
  });
};

export const config: Config = { schedule: "@daily" };
