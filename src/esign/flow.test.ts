// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgreementApi } from "./api";
import { encrypt, encryptJSON, newKey } from "./crypto";
import { finalize, loadEarlierSubmissions } from "./flow";
import type { AgreementView, Payload, Submission } from "./types";

vi.mock("./assemble", () => ({
  buildFinal: vi.fn(async () => new Uint8Array([9, 8, 7])),
}));

const recipients: Payload["recipients"] = [1, 2, 2, 3].map((order) => ({
  name: `Participant ${order}`,
  email: "participant@example.test",
  role: "signer",
  order,
  color: "#000000",
  auth: "email",
  cc: [],
}));
const payload: Payload = {
  version: 2,
  agreementName: "Test",
  message: "",
  files: [],
  sender: { name: "Sender", email: "sender@example.test" },
  recipients,
  cc: [],
  fields: [],
  settings: { deadline: "", reminder: "none", attachPdf: false },
};
const submission: Submission = {
  version: 2,
  name: "Signer",
  values: { field: "filled" },
  images: {},
  attachments: {},
  at: "2026-12-01T10:00:00Z",
  userAgent: "test",
};

function agreementView(): AgreementView {
  return {
    id: "test",
    status: "out_for_signature",
    createdAt: "2026-12-01T10:00:00Z",
    expiresAt: "2026-12-31T10:00:00Z",
    docHash: "",
    blobs: [],
    you: { role: "recipient", index: 1 },
    authRequired: null,
    settings: { attachPdf: false },
    recipients: recipients.map((r, index) => ({
      index,
      order: r.order,
      role: r.role,
      status: "completed",
      completedAt: "2026-12-01T10:00:00Z",
      delegations: 0,
      alternates: 0,
      auth: "email",
      autoReminders: false,
    })),
    reminders: [],
    events: [],
  };
}

describe("signing submission loading", () => {
  let api: AgreementApi;
  let key: string;
  let blobs: Record<string, Uint8Array>;

  beforeEach(async () => {
    vi.clearAllMocks();
    api = new AgreementApi("test", "token");
    key = newKey();
    blobs = { doc: await encrypt(key, new Uint8Array([1, 2, 3])) };
    for (let i = 0; i < recipients.length; i++)
      blobs[`sub-${i}`] = await encryptJSON(key, submission);
    vi.spyOn(api, "getBlob").mockImplementation(async (name) => {
      const blob = blobs[name];
      if (!blob) throw new Error("Not found.");
      return new Uint8Array(blob);
    });
    vi.spyOn(api, "putBlob").mockResolvedValue();
    vi.spyOn(api, "post").mockResolvedValue(agreementView());
    vi.spyOn(api, "sendMail").mockResolvedValue(true);
  });

  it("loads only completed earlier steps for an active signer", async () => {
    const view = agreementView();
    view.recipients[1]!.status = "active";
    const result = await loadEarlierSubmissions(api, key, payload, view);
    expect(result).toEqual([submission, null, null, null]);
    expect(api.getBlob).toHaveBeenCalledTimes(1);
    expect(api.getBlob).toHaveBeenCalledWith("sub-0");
  });

  it.each(["missing", "corrupt", "invalid"] as const)(
    "reports a %s earlier submission instead of showing an empty field",
    async (problem) => {
      const view = agreementView();
      view.recipients[1]!.status = "active";
      if (problem === "missing") delete blobs["sub-0"];
      if (problem === "corrupt") blobs["sub-0"] = new Uint8Array([1, 2, 3]);
      if (problem === "invalid") blobs["sub-0"] = await encryptJSON(key, null);
      await expect(loadEarlierSubmissions(api, key, payload, view)).rejects.toThrow(
        "Could not load participant 1's submission",
      );
    },
  );

  it("reports invalid value types instead of silently omitting a participant's fields", async () => {
    blobs["sub-0"] = await encryptJSON(key, { ...submission, values: { field: null } });
    await expect(finalize(api, key, payload, agreementView())).rejects.toThrow(
      "The participant's submission is invalid.",
    );
    expect(api.putBlob).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("rejects malformed applied field lists", async () => {
    blobs["sub-0"] = await encryptJSON(key, { ...submission, appliedFields: [null] });
    await expect(finalize(api, key, payload, agreementView())).rejects.toThrow(
      "The participant's submission is invalid.",
    );
    expect(api.putBlob).not.toHaveBeenCalled();
  });

  it("does not display an earlier submission without its completion time", async () => {
    const view = agreementView();
    view.recipients[1]!.status = "active";
    delete view.recipients[0]!.completedAt;
    await expect(loadEarlierSubmissions(api, key, payload, view)).rejects.toThrow(
      "Participant 1's completion time is missing",
    );
    expect(api.getBlob).not.toHaveBeenCalled();
  });

  it.each(["missing", "corrupt", "invalid"] as const)(
    "never seals or files a final PDF with a %s submission",
    async (problem) => {
      if (problem === "missing") delete blobs["sub-2"];
      if (problem === "corrupt") blobs["sub-2"] = new Uint8Array([1, 2, 3]);
      if (problem === "invalid") blobs["sub-2"] = await encryptJSON(key, { version: 2 });
      await expect(finalize(api, key, payload, agreementView())).rejects.toThrow(
        "Could not load participant 3's submission",
      );
      const { buildFinal } = await import("./assemble");
      expect(buildFinal).not.toHaveBeenCalled();
      expect(api.putBlob).not.toHaveBeenCalled();
      expect(api.post).not.toHaveBeenCalled();
    },
  );

  it("can retry filing once the missing submission is available", async () => {
    const blob = blobs["sub-2"]!;
    delete blobs["sub-2"];
    await expect(finalize(api, key, payload, agreementView())).rejects.toThrow();
    blobs["sub-2"] = blob;
    await finalize(api, key, payload, agreementView());
    const { buildFinal } = await import("./assemble");
    expect(buildFinal).toHaveBeenCalledWith(
      new Uint8Array([1, 2, 3]),
      payload,
      [submission, submission, submission, submission],
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
    expect(api.putBlob).toHaveBeenCalledWith("final", expect.any(Uint8Array));
    expect(api.post).toHaveBeenCalledWith("finish");
  });

  it("does not file when the recipient list is incomplete or someone is still active", async () => {
    const view = agreementView();
    view.recipients[1]!.status = "active";
    await expect(finalize(api, key, payload, view)).rejects.toThrow("every participant");
    view.recipients.pop();
    await expect(finalize(api, key, payload, view)).rejects.toThrow("every participant");
    expect(api.getBlob).not.toHaveBeenCalled();
  });
});
