export type FieldType = "signature" | "initials" | "date" | "name" | "email" | "text" | "checkbox";

export interface Field {
  id: string;
  signer: number;
  page: number;
  type: FieldType;
  /** PDF user space. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  required: boolean;
  label?: string;
}

/** Encrypted with the envelope key: every participant can read it. */
export interface Payload {
  version: 1;
  title: string;
  message: string;
  docName: string;
  sender: { name: string; email: string };
  routing: "sequential" | "parallel";
  signers: { name: string; email: string; color: string; sealedLink?: string }[];
  /** Sender's management link, sealed to the server mail key (for completion emails). */
  ownerSealedLink?: string;
  fields: Field[];
}

/** Encrypted with the owner key: only the sender can read it. */
export interface OwnerData {
  links: string[];
  manageLink: string;
}

/** One signer's answers, encrypted with the envelope key. */
export interface Submission {
  version: 1;
  name: string;
  signature?: string; // PNG data URL
  initials?: string; // PNG data URL
  values: Record<string, string>;
  consentAt: string;
  userAgent: string;
}

export interface EnvelopeView {
  id: string;
  status: "draft" | "sent" | "completed" | "declined" | "voided" | "expired";
  routing: "sequential" | "parallel";
  createdAt: string;
  expiresAt: string;
  completedAt?: string;
  docHash: string;
  blobs: string[];
  you: { role: "owner" } | { role: "signer"; index: number };
  signers: {
    index: number;
    status: "pending" | "viewed" | "signed" | "declined";
    viewedAt?: string;
    signedAt?: string;
    declinedAt?: string;
  }[];
  events: {
    type: string;
    at: string;
    signer?: number;
    ip?: string;
    hash?: string;
    detail?: string;
  }[];
}

export const SIGNER_COLORS = [
  "#e45c3c",
  "#2563eb",
  "#16a34a",
  "#9333ea",
  "#d97706",
  "#0891b2",
  "#db2777",
  "#4d7c0f",
  "#7c3aed",
  "#b91c1c",
];

export const FIELD_LABELS: Record<FieldType, string> = {
  signature: "Signature",
  initials: "Initials",
  date: "Date signed",
  name: "Full name",
  email: "Email",
  text: "Text",
  checkbox: "Checkbox",
};
export const FIELD_SIZE: Record<FieldType, [number, number]> = {
  signature: [160, 44],
  initials: [70, 40],
  date: [110, 22],
  name: [160, 22],
  email: [180, 22],
  text: [160, 22],
  checkbox: [16, 16],
};
