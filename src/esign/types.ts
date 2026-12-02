// Agreement model (mirrors the Adobe Acrobat Sign "Request signatures" flow).

export type Role =
  "signer" | "approver" | "acceptor" | "form_filler" | "certified_recipient" | "delegator";
export type AuthMethod = "email" | "password" | "otp_email";
export type ReminderFrequency =
  "daily" | "business_daily" | "every_2_days" | "every_3_days" | "every_5_days" | "weekly";

export const ROLE_LABELS: Record<Role, string> = {
  signer: "Signer",
  approver: "Approver",
  acceptor: "Acceptor",
  form_filler: "Form Filler",
  certified_recipient: "Certified Recipient",
  delegator: "Delegator",
};
/** The final button on the signing page, per role. */
export const ROLE_BUTTON: Record<Role, string> = {
  signer: "Click to Sign",
  approver: "Click to Approve",
  acceptor: "Click to Accept",
  form_filler: "Click to Submit",
  certified_recipient: "Click to Acknowledge",
  delegator: "Delegate",
};
export const ROLE_PAST: Record<Role, string> = {
  signer: "signed",
  approver: "approved",
  acceptor: "accepted",
  form_filler: "filled",
  certified_recipient: "acknowledged",
  delegator: "delegated",
};
export const AUTH_LABELS: Record<AuthMethod, string> = {
  email: "Email",
  password: "Password",
  otp_email: "One-Time Password via email",
};
export const REMINDER_LABELS: Record<ReminderFrequency | "none", string> = {
  none: "None",
  daily: "Every day",
  business_daily: "Every business day",
  every_2_days: "Every two days",
  every_3_days: "Every three days",
  every_5_days: "Every five days",
  weekly: "Every week",
};

export type FieldType =
  | "signature"
  | "signature_block"
  | "initials"
  | "stamp"
  | "name"
  | "email"
  | "company"
  | "title"
  | "date_signed"
  | "text"
  | "number"
  | "date"
  | "checkbox"
  | "radio"
  | "dropdown"
  | "image"
  | "attachment"
  | "link"
  | "participation_stamp"
  | "transaction_number";

export type Validation = "none" | "email" | "number" | "date" | "date_dmy" | "phone" | "zip";

export interface Field {
  id: string;
  /** Field name (unique), as shown in authoring and data exports. */
  name: string;
  /** Recipient index; -1 for fields with no assignment (link, transaction number). */
  recipient: number;
  page: number;
  type: FieldType;
  /** PDF user space. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  required: boolean;
  prefill?: string;
  locked?: boolean;
  tooltip?: string;
  validation?: Validation;
  maxLength?: number;
  multiline?: boolean;
  fontSize?: number;
  /** Radio buttons: the group name; each button is one option. */
  group?: string;
  /** Radio buttons: this button's value. Dropdown: choices. */
  value?: string;
  options?: string[];
  /** Link fields. */
  url?: string;
  /** Image / Attachment / Link display text. */
  displayText?: string;
}

export interface Recipient {
  name: string;
  email: string;
  role: Role;
  /** Signing step; recipients sharing a step act in parallel (hybrid routing). */
  order: number;
  color: string;
  auth: AuthMethod;
  privateMessage?: string;
  cc: string[];
  /** Delegator role: the role the delegatee receives. */
  delegateRole?: Role;
  /** This recipient's link sealed to the server mail key (forwarded by others). */
  sealedLink?: string;
}

/** Encrypted with the agreement key: every participant can read it. */
export interface Payload {
  version: 2;
  agreementName: string;
  message: string;
  files: { name: string; pages: number }[];
  sender: { name: string; email: string };
  recipients: Recipient[];
  cc: { email: string; sealedLink?: string }[];
  ownerSealedLink?: string;
  fields: Field[];
  settings: {
    deadline: string;
    reminder: ReminderFrequency | "none";
    attachPdf: boolean;
    /** Optional visual signature frame; absent on older agreements. */
    signatureFrame?: boolean;
    /** Sender's locale (BCP 47), used for "Date of signing" so 1/12 and 12/1 are never mixed up. */
    locale?: string;
  };
}

/** Encrypted with the owner key: only the sender can read it. */
export interface OwnerData {
  links: string[];
  ccLinks: string[];
  manageLink: string;
  notes: string;
  /** Recipient links added later (replacement / alternate). */
  extra?: { index: number; link: string; name: string; email: string; alternate: boolean }[];
}

/** One recipient's input, encrypted with the agreement key. */
export interface Submission {
  version: 2;
  name: string;
  title?: string;
  company?: string;
  signature?: string; // PNG data URL
  signatureMethod?: "typed" | "drawn" | "image";
  initials?: string;
  stamp?: string;
  /** Signature, initials and stamp field IDs explicitly applied by this participant. */
  appliedFields?: string[];
  /** Signer-provided email and a random reference, not proof of identity. */
  signatureFrame?: { email: string; reference: string };
  values: Record<string, string>;
  images: Record<string, string>;
  attachments: Record<string, { name: string; type: string; data: string }>;
  at: string;
  userAgent: string;
}

export function isSignatureFieldApplied(field: Field, submission: Submission) {
  return (
    !["signature", "signature_block", "initials", "stamp"].includes(field.type) ||
    submission.appliedFields === undefined ||
    submission.appliedFields.includes(field.id)
  );
}

/** Delegation record (encrypted), stored when a recipient delegates. */
export interface Delegation {
  name: string;
  email: string;
  message: string;
  role: Role;
  from: string;
  sealedLink?: string;
}

export interface AgreementView {
  id: string;
  status: "draft" | "out_for_signature" | "completed" | "canceled" | "expired";
  createdAt: string;
  sentAt?: string;
  expiresAt: string;
  completedAt?: string;
  docHash: string;
  blobs: string[];
  you: { role: "owner" } | { role: "recipient"; index: number } | { role: "viewer" };
  authRequired: AuthMethod | null;
  settings: { attachPdf: boolean; autoReminder?: ReminderFrequency };
  recipients: {
    index: number;
    order: number;
    role: Role;
    status: "waiting" | "active" | "completed" | "declined";
    viewedAt?: string;
    completedAt?: string;
    declinedAt?: string;
    delegations: number;
    alternates: number;
    auth: AuthMethod;
    autoReminders: boolean;
  }[];
  reminders: {
    id: string;
    kind: "recurring" | "once";
    frequency?: ReminderFrequency;
    recipients: number[];
    nextAt: string;
    endAt: string;
    status: string;
    sent: number;
    createdAt: string;
  }[];
  events: {
    type: string;
    at: string;
    recipient?: number;
    ip?: string;
    hash?: string;
    detail?: string;
    enc?: string;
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
  signature_block: "Signature block",
  initials: "Initials",
  stamp: "Stamp",
  name: "Recipient name",
  email: "Recipient email",
  company: "Company",
  title: "Title",
  date_signed: "Date of signing",
  text: "Text",
  number: "Number",
  date: "Date",
  checkbox: "Checkbox",
  radio: "Radio button",
  dropdown: "Dropdown",
  image: "Image",
  attachment: "Attachment",
  link: "Link",
  participation_stamp: "Participation stamp",
  transaction_number: "Transaction number",
};
export const FIELD_GROUPS: { label: string; types: FieldType[] }[] = [
  { label: "Signature fields", types: ["signature", "signature_block", "initials", "stamp"] },
  { label: "Recipient information", types: ["name", "email", "company", "title", "date_signed"] },
  { label: "Data entry", types: ["text", "number", "date"] },
  { label: "Selections", types: ["checkbox", "radio", "dropdown"] },
  { label: "Images and files", types: ["image", "attachment", "link"] },
  { label: "Transaction info", types: ["participation_stamp", "transaction_number"] },
];
export const FIELD_SIZE: Record<FieldType, [number, number]> = {
  signature: [170, 42],
  signature_block: [200, 64],
  initials: [60, 36],
  stamp: [110, 110],
  name: [160, 20],
  email: [190, 20],
  company: [160, 20],
  title: [140, 20],
  date_signed: [110, 20],
  text: [160, 20],
  number: [100, 20],
  date: [110, 20],
  checkbox: [14, 14],
  radio: [14, 14],
  dropdown: [140, 20],
  image: [140, 100],
  attachment: [160, 24],
  link: [160, 20],
  participation_stamp: [200, 70],
  transaction_number: [200, 16],
};
export const SIGNATURE_FRAME_SIZE = [220, 90] as const;
/** Fields with no recipient assignment. */
export const UNASSIGNED: FieldType[] = ["link", "transaction_number"];
/** Fields the system fills (not entered by recipients). */
export const SYSTEM_FIELDS: FieldType[] = [
  "name",
  "email",
  "date_signed",
  "participation_stamp",
  "transaction_number",
  "link",
];
/** Roles that must have at least one required signature field (as in Acrobat Sign). */
export const NEEDS_SIGNATURE: Role[] = ["signer"];

export const VALIDATION_LABELS: Record<Validation, string> = {
  none: "None",
  email: "Email address",
  number: "Number",
  date: "Date (MM/DD/YYYY)",
  date_dmy: "Date (DD/MM/YYYY)",
  phone: "Phone number",
  zip: "ZIP / postal code",
};
export const VALIDATORS: Record<Validation, (v: string) => boolean> = {
  none: () => true,
  email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
  number: (v) => /^-?\d+(\.\d+)?$/.test(v.replace(/,/g, "")),
  date: (v) => /^(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/\d{4}$/.test(v),
  date_dmy: (v) => /^(0?[1-9]|[12]\d|3[01])\/(0?[1-9]|1[0-2])\/\d{4}$/.test(v),
  phone: (v) => /^\+?[\d\s().-]{7,}$/.test(v),
  zip: (v) => /^[A-Za-z0-9 -]{3,10}$/.test(v),
};

/** "Date of signing" in the sender's date format (agreements made before this default to US). */
export function formatSignDate(d: Date, locale?: string) {
  try {
    return d.toLocaleDateString(locale || "en-US");
  } catch {
    return d.toLocaleDateString("en-US");
  }
}
