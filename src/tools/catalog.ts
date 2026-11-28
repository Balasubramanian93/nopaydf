// Single catalog of hub tools. Every /tools page, the hub grid, the sitemap,
// FAQ schema and "Continue with…" chaining are generated from this list.
import type { LucideIcon } from "lucide-react";
import {
  Combine,
  Scissors,
  RotateCw,
  Trash2,
  ArrowDownUp,
  FileOutput,
  Minimize2,
  Wrench,
  ScanText,
  Lock,
  Unlock,
  Signature,
  Send,
  KeyRound,
  BadgeCheck,
  PencilLine,
  Highlighter,
  EyeOff,
  Droplets,
  ListOrdered,
  Crop,
  GitCompare,
  Layers,
  Info,
  Camera,
  LayoutGrid,
  Shuffle,
  FileText,
  FileImage,
  FileCode2,
  FileType,
  BookOpen,
  Table,
  Images,
} from "lucide-react";

export type Category =
  "organize" | "optimize" | "security" | "edit" | "convert-from" | "convert-to";
export type Runtime = "browser" | "editor" | "page";

export type OptionValue = string | number | boolean | File | null;

export type OptionDef =
  | {
      key: string;
      label: string;
      type: "file";
      accept: string;
      default: null;
      help?: string;
      showIf?: [string, string];
    }
  | {
      key: string;
      label: string;
      type: "select";
      choices: { value: string; label: string }[];
      default: string;
      help?: string;
      showIf?: [string, string];
    }
  | {
      key: string;
      label: string;
      type: "text" | "password";
      default: string;
      placeholder?: string;
      help?: string;
      showIf?: [string, string];
    }
  | {
      key: string;
      label: string;
      type: "number";
      default: number;
      min?: number;
      max?: number;
      help?: string;
      showIf?: [string, string];
    }
  | {
      key: string;
      label: string;
      type: "toggle";
      default: boolean;
      help?: string;
      showIf?: [string, string];
    };

export interface ToolEntry {
  slug: string;
  name: string;
  /** H1 + title keyword phrase */
  headline: string;
  tagline: string;
  description: string; // meta description (unique per tool)
  category: Category;
  icon: LucideIcon;
  runtime: Runtime;
  accept: string; // input accept attribute
  acceptLabel: string;
  /** Tool needs several files at once (merge, compare, images → PDF) */
  multiInput?: boolean;
  /** runtime "page": where the tool continues (the chosen file is handed over). */
  href?: string;
  options: OptionDef[];
  steps: [string, string, string];
  faqs: { q: string; a: string }[];
  related: string[];
}

export const CATEGORIES: { id: Category; label: string; blurb: string }[] = [
  { id: "organize", label: "Organize", blurb: "Merge, split and rearrange pages" },
  { id: "optimize", label: "Optimize", blurb: "Shrink, repair and make text searchable" },
  { id: "edit", label: "Edit & review", blurb: "Mark up, number, crop and compare" },
  { id: "security", label: "Sign & secure", blurb: "Sign, protect, unlock and redact" },
  { id: "convert-from", label: "Convert from PDF", blurb: "Turn PDFs into other formats" },
  { id: "convert-to", label: "Convert to PDF", blurb: "Turn files into PDFs" },
];

const PDF = ".pdf,application/pdf";
const IMG = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

const pageRange = (def = ""): OptionDef => ({
  key: "pages",
  label: "Pages",
  type: "text",
  default: def,
  placeholder: "e.g. 1-3, 5 (empty = all)",
  help: "Leave empty to apply to every page.",
});

const privacyFaq = (name: string): { q: string; a: string } => ({
  q: `Is my file uploaded when I use ${name}?`,
  a: "No. NoPayDF has no servers that receive files. This tool runs entirely in your browser's memory, your file never leaves your device, and nothing is stored once you close the tab.",
});

const batchFaq = (name: string): { q: string; a: string } => ({
  q: `Can I use ${name} on many files at once?`,
  a: "Yes. Switch on batch mode, drop in as many files as you like and the same settings are applied to each one. Results download together as a ZIP.",
});

type Draft = Omit<ToolEntry, "faqs" | "steps"> & {
  steps?: ToolEntry["steps"];
  faqs?: { q: string; a: string }[];
};

const draft: Draft[] = [
  // ---------- Organize ----------
  {
    slug: "merge-pdf",
    name: "Merge PDF",
    headline: "Merge PDF files into one",
    tagline: "Combine several PDFs in the order you want.",
    description:
      "Merge PDF files online for free. Combine multiple PDFs into one document in seconds, right in your browser — no upload, no sign-up.",
    category: "organize",
    icon: Combine,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "PDF files",
    multiInput: true,
    options: [],
    related: ["compress-pdf", "add-page-numbers", "reorder-pages"],
    faqs: [
      {
        q: "How do I choose the order of merged files?",
        a: "Files are merged in the order shown in the list. Use the arrows next to each file to move it up or down before merging.",
      },
    ],
  },
  {
    slug: "split-pdf",
    name: "Split PDF",
    headline: "Split a PDF into several files",
    tagline: "Split by page ranges or into single pages.",
    description:
      "Split PDF online: separate one PDF into multiple files by page ranges, every N pages, or one file per page. Fast, private and free.",
    category: "organize",
    icon: Scissors,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["merge-pdf", "extract-pages", "compress-pdf"],
    options: [
      {
        key: "mode",
        label: "Split mode",
        type: "select",
        default: "ranges",
        choices: [
          { value: "ranges", label: "By page ranges" },
          { value: "every", label: "Every N pages" },
          { value: "single", label: "One file per page" },
        ],
      },
      {
        key: "ranges",
        label: "Ranges",
        type: "text",
        default: "1-2, 3-",
        placeholder: "1-3, 4-6, 7-",
        showIf: ["mode", "ranges"],
      },
      {
        key: "every",
        label: "Pages per file",
        type: "number",
        default: 2,
        min: 1,
        max: 500,
        showIf: ["mode", "every"],
      },
    ],
  },
  {
    slug: "rotate-pdf",
    name: "Rotate PDF",
    headline: "Rotate PDF pages",
    tagline: "Turn pages 90°, 180° or 270° and save permanently.",
    description:
      "Rotate PDF pages online and save them permanently. Rotate all pages or only selected ones by 90, 180 or 270 degrees.",
    category: "organize",
    icon: RotateCw,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["reorder-pages", "crop-pdf", "compress-pdf"],
    options: [
      {
        key: "angle",
        label: "Rotation",
        type: "select",
        default: "90",
        choices: [
          { value: "90", label: "90° clockwise" },
          { value: "180", label: "180°" },
          { value: "270", label: "90° counter-clockwise" },
        ],
      },
      pageRange(),
    ],
  },
  {
    slug: "delete-pages",
    name: "Delete pages",
    headline: "Delete pages from a PDF",
    tagline: "Remove the pages you don't need.",
    description:
      "Delete pages from a PDF online. Remove single pages or whole ranges and download a clean copy — no upload required.",
    category: "organize",
    icon: Trash2,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["extract-pages", "reorder-pages", "merge-pdf"],
    options: [
      {
        key: "pages",
        label: "Pages to delete",
        type: "text",
        default: "1",
        placeholder: "e.g. 2, 5-7",
      },
    ],
  },
  {
    slug: "reorder-pages",
    name: "Reorder pages",
    headline: "Reorder PDF pages",
    tagline: "Put pages in a new order by number.",
    description:
      "Reorder PDF pages by typing the new order or reversing the document. Change page order in seconds, privately in your browser.",
    category: "organize",
    icon: ArrowDownUp,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["delete-pages", "rotate-pdf", "merge-pdf"],
    options: [
      {
        key: "order",
        label: "New order",
        type: "text",
        default: "",
        placeholder: "e.g. 3, 1, 2, 4-",
        help: "Pages you leave out are appended at the end.",
      },
      { key: "reverse", label: "Reverse the whole document", type: "toggle", default: false },
    ],
  },
  {
    slug: "extract-pages",
    name: "Extract pages",
    headline: "Extract pages from a PDF",
    tagline: "Save selected pages as a new PDF.",
    description:
      "Extract pages from a PDF into a new document. Pick pages or ranges and download them as one file or separate files.",
    category: "organize",
    icon: FileOutput,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["split-pdf", "delete-pages", "merge-pdf"],
    options: [
      {
        key: "pages",
        label: "Pages to extract",
        type: "text",
        default: "1",
        placeholder: "e.g. 1-3, 8",
      },
      { key: "separate", label: "Save each page as its own file", type: "toggle", default: false },
    ],
  },
  {
    slug: "organize-pdf",
    name: "Organize PDF",
    headline: "Organize PDF pages",
    tagline: "Keep, drop and order pages in one step.",
    description:
      "Organize a PDF: choose exactly which pages to keep and in what order, then download the tidied document. Free and private.",
    category: "organize",
    icon: LayoutGrid,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["rotate-pdf", "add-page-numbers", "compress-pdf"],
    options: [
      {
        key: "keep",
        label: "Pages to keep, in order",
        type: "text",
        default: "",
        placeholder: "e.g. 1-4, 9, 6",
        help: "Pages not listed are removed. Leave empty to keep everything.",
      },
      {
        key: "blankAfter",
        label: "Insert a blank page after",
        type: "text",
        default: "",
        placeholder: "e.g. 2, 5",
      },
    ],
    faqs: [
      {
        q: "Can I organize pages visually?",
        a: 'Yes — choose "Open in editor" after uploading to drag thumbnails, duplicate and rotate pages by hand.',
      },
    ],
  },
  {
    slug: "rearrange-pdf",
    name: "Rearrange PDF",
    headline: "Rearrange PDF pages",
    tagline: "Shuffle, interleave or reverse pages.",
    description:
      "Rearrange PDF pages automatically: reverse, interleave front and back scans, or move odd and even pages. Ideal for double-sided scans.",
    category: "organize",
    icon: Shuffle,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["reorder-pages", "scan-to-pdf", "ocr-pdf"],
    options: [
      {
        key: "pattern",
        label: "Arrangement",
        type: "select",
        default: "interleave",
        choices: [
          { value: "interleave", label: "Interleave fronts & backs (duplex scan)" },
          { value: "interleave-rev", label: "Interleave with reversed backs" },
          { value: "odd-even", label: "Odd pages first, then even" },
          { value: "reverse", label: "Reverse order" },
        ],
      },
    ],
  },

  // ---------- Optimize ----------
  {
    slug: "compress-pdf",
    name: "Compress PDF",
    headline: "Compress PDF file size",
    tagline: "Shrink PDFs for email and upload.",
    description:
      "Compress PDF files online. Shrink images and repack the file while text, links and forms stay intact. Free, private, no upload.",
    category: "optimize",
    icon: Minimize2,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["merge-pdf", "pdf-to-jpg", "protect-pdf"],
    options: [
      {
        key: "level",
        label: "Compression",
        type: "select",
        default: "medium",
        choices: [
          { value: "low", label: "Light — best quality (images at 200 DPI)" },
          { value: "medium", label: "Recommended — balanced (images at 150 DPI)" },
          { value: "high", label: "Strong — smaller file (images at 100 DPI)" },
          { value: "custom", label: "Custom image DPI" },
          { value: "max", label: "Maximum — pages become images (text not selectable)" },
        ],
      },
      {
        key: "dpi",
        label: "DPI",
        type: "number",
        default: 150,
        min: 36,
        max: 600,
        showIf: ["level", "custom"],
      },
      { key: "gray", label: "Convert images to grayscale", type: "toggle", default: false },
    ],
    faqs: [
      {
        q: "Will text stay selectable after compression?",
        a: 'Yes. Compression resamples and re-encodes images and repacks the file structure, so text, links, form fields and bookmarks stay exactly as they were. Only the "Maximum" level turns pages into images.',
      },
      {
        q: "Why didn't my file get much smaller?",
        a: "Files that are mostly text or vector graphics are usually already compact. The biggest savings come from PDFs with large photos or scans. If the result would be larger than the original, you get the original back.",
      },
    ],
  },
  {
    slug: "repair-pdf",
    name: "Repair PDF",
    headline: "Repair a damaged PDF",
    tagline: "Rebuild broken or corrupt PDF files.",
    description:
      "Repair corrupt or damaged PDF files online. Rebuild the file structure and recover readable pages from broken PDFs.",
    category: "optimize",
    icon: Wrench,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["compress-pdf", "ocr-pdf"],
    options: [],
    faqs: [
      {
        q: "What if the file can't be rebuilt?",
        a: "We first try to rebuild the PDF structure. If that fails, every page that can still be displayed is re-rendered into a fresh, valid PDF.",
      },
    ],
  },
  {
    slug: "ocr-pdf",
    name: "OCR PDF",
    headline: "OCR: make scanned PDFs searchable",
    tagline: "Recognize text in scans and images.",
    description:
      "OCR PDF online: turn scanned PDFs into searchable, selectable text. Supports English, Spanish, French, German and more.",
    category: "optimize",
    icon: ScanText,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a scanned PDF",
    related: ["compress-pdf"],
    options: [
      {
        key: "lang",
        label: "Document language",
        type: "select",
        default: "eng",
        choices: [
          { value: "eng", label: "English" },
          { value: "spa", label: "Spanish" },
          { value: "fra", label: "French" },
          { value: "deu", label: "German" },
          { value: "ita", label: "Italian" },
          { value: "por", label: "Portuguese" },
          { value: "nld", label: "Dutch" },
        ],
      },
      {
        key: "output",
        label: "Output",
        type: "select",
        default: "pdf",
        choices: [
          { value: "pdf", label: "Searchable PDF" },
          { value: "txt", label: "Plain text (.txt)" },
        ],
      },
    ],
  },
  {
    slug: "flatten-pdf",
    name: "Flatten PDF",
    headline: "Flatten PDF forms and annotations",
    tagline: "Lock form fields and comments into the page.",
    description:
      "Flatten PDF forms online so filled fields and annotations can no longer be edited. Ideal before sharing or archiving.",
    category: "optimize",
    icon: Layers,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["protect-pdf", "compress-pdf"],
    options: [],
  },

  // ---------- Edit ----------
  {
    slug: "edit-pdf",
    name: "Edit PDF",
    headline: "Edit PDF text and images",
    tagline: "Change text, images and links in place.",
    description:
      "Edit PDF files online: change existing text, add images, links and shapes in a full editor that runs in your browser.",
    category: "edit",
    icon: PencilLine,
    runtime: "editor",
    accept: PDF,
    acceptLabel: "a PDF",
    options: [],
    related: ["sign-pdf", "annotate-pdf", "compress-pdf"],
  },
  {
    slug: "annotate-pdf",
    name: "Annotate PDF",
    headline: "Annotate and comment on PDFs",
    tagline: "Highlight, draw, add notes and stamps.",
    description:
      "Annotate PDFs online with highlights, underlines, shapes, sticky notes, stamps and measurements — saved as standard PDF comments.",
    category: "edit",
    icon: Highlighter,
    runtime: "editor",
    accept: PDF,
    acceptLabel: "a PDF",
    options: [],
    related: ["flatten-pdf", "compare-pdf", "sign-pdf"],
  },
  {
    slug: "watermark-pdf",
    name: "Watermark PDF",
    headline: "Add a watermark to a PDF",
    tagline: "Stamp text across every page.",
    description:
      "Add a text watermark to PDF pages online. Choose text, size, opacity, color and angle, applied to all or selected pages.",
    category: "edit",
    icon: Droplets,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["protect-pdf", "add-page-numbers", "flatten-pdf"],
    options: [
      { key: "text", label: "Watermark text", type: "text", default: "CONFIDENTIAL" },
      { key: "size", label: "Font size", type: "number", default: 64, min: 8, max: 200 },
      { key: "opacity", label: "Opacity (%)", type: "number", default: 20, min: 5, max: 100 },
      {
        key: "angle",
        label: "Angle",
        type: "select",
        default: "45",
        choices: [
          { value: "45", label: "Diagonal" },
          { value: "0", label: "Horizontal" },
        ],
      },
      {
        key: "color",
        label: "Color",
        type: "select",
        default: "red",
        choices: [
          { value: "red", label: "Red" },
          { value: "gray", label: "Gray" },
          { value: "blue", label: "Blue" },
        ],
      },
      pageRange(),
    ],
  },
  {
    slug: "add-page-numbers",
    name: "Page numbers",
    headline: "Add page numbers to a PDF",
    tagline: "Number pages in any corner and format.",
    description:
      "Add page numbers to PDF online. Pick position, format (1, Page 1, 1 of N) and starting number. Free and private.",
    category: "edit",
    icon: ListOrdered,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["merge-pdf", "watermark-pdf", "compress-pdf"],
    options: [
      {
        key: "position",
        label: "Position",
        type: "select",
        default: "bottom-center",
        choices: [
          "bottom-center",
          "bottom-right",
          "bottom-left",
          "top-center",
          "top-right",
          "top-left",
        ].map((v) => ({ value: v, label: v.replace("-", " ") })),
      },
      {
        key: "format",
        label: "Format",
        type: "select",
        default: "n",
        choices: [
          { value: "n", label: "1" },
          { value: "page-n", label: "Page 1" },
          { value: "n-of", label: "1 of N" },
        ],
      },
      { key: "start", label: "Start at", type: "number", default: 1, min: 0, max: 99999 },
      { key: "size", label: "Font size", type: "number", default: 11, min: 6, max: 48 },
    ],
  },
  {
    slug: "crop-pdf",
    name: "Crop PDF",
    headline: "Crop PDF pages",
    tagline: "Trim margins off every page.",
    description:
      "Crop PDF pages online by trimming margins in millimetres. Remove white borders from scans and slides in seconds.",
    category: "edit",
    icon: Crop,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["rotate-pdf", "compress-pdf", "pdf-to-jpg"],
    options: [
      { key: "top", label: "Top (mm)", type: "number", default: 10, min: 0, max: 300 },
      { key: "right", label: "Right (mm)", type: "number", default: 10, min: 0, max: 300 },
      { key: "bottom", label: "Bottom (mm)", type: "number", default: 10, min: 0, max: 300 },
      { key: "left", label: "Left (mm)", type: "number", default: 10, min: 0, max: 300 },
      pageRange(),
    ],
  },
  {
    slug: "compare-pdf",
    name: "Compare PDF",
    headline: "Compare two PDFs",
    tagline: "See what text changed between versions.",
    description:
      "Compare two PDF files and see every added and removed line of text, page by page, in a clear side-by-side report.",
    category: "edit",
    icon: GitCompare,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "two PDFs",
    multiInput: true,
    options: [],
    related: ["annotate-pdf", "edit-pdf", "pdf-to-txt"],
    faqs: [
      {
        q: "What does the comparison check?",
        a: "It compares the text of both documents line by line and produces a report highlighting removed lines in red and added lines in green. Visual-only changes such as images are not compared.",
      },
    ],
  },
  {
    slug: "edit-metadata",
    name: "Edit metadata",
    headline: "Edit PDF metadata",
    tagline: "Change title, author, subject and keywords.",
    description:
      "Edit PDF metadata online: set the title, author, subject, keywords and creator that search engines and readers display.",
    category: "edit",
    icon: Info,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["protect-pdf", "compress-pdf"],
    options: [
      { key: "title", label: "Title", type: "text", default: "" },
      { key: "author", label: "Author", type: "text", default: "" },
      { key: "subject", label: "Subject", type: "text", default: "" },
      {
        key: "keywords",
        label: "Keywords",
        type: "text",
        default: "",
        placeholder: "comma, separated",
      },
      { key: "strip", label: "Remove all other metadata", type: "toggle", default: false },
    ],
  },
  {
    slug: "scan-to-pdf",
    name: "Scan to PDF",
    headline: "Scan documents to PDF",
    tagline: "Use your phone camera — edges are detected automatically.",
    description:
      "Scan paper documents to PDF with your phone camera. Automatic edge detection crops each page and enhances contrast for crisp scans.",
    category: "edit",
    icon: Camera,
    runtime: "browser",
    accept: "image/*",
    acceptLabel: "photos of your pages",
    multiInput: true,
    related: ["ocr-pdf", "compress-pdf", "rearrange-pdf"],
    options: [
      { key: "autocrop", label: "Auto-detect page edges", type: "toggle", default: true },
      {
        key: "enhance",
        label: "Enhance",
        type: "select",
        default: "color",
        choices: [
          { value: "color", label: "Color, boosted contrast" },
          { value: "gray", label: "Grayscale" },
          { value: "bw", label: "Black & white" },
          { value: "none", label: "Original" },
        ],
      },
    ],
  },

  // ---------- Security ----------
  {
    slug: "sign-pdf",
    name: "Sign PDF",
    headline: "Sign a PDF online",
    tagline: "Draw, type or upload your signature.",
    description:
      "Sign PDF documents online. Draw, type or upload a signature, add initials and dates, and fill in form fields.",
    category: "security",
    icon: Signature,
    runtime: "editor",
    accept: PDF,
    acceptLabel: "a PDF",
    options: [],
    related: ["digital-signature", "flatten-pdf", "protect-pdf"],
    faqs: [
      {
        q: "Is this a legally binding signature?",
        a: "A drawn or typed signature is an electronic signature, which many countries accept for everyday agreements. If you need a certificate-based digital signature that proves who signed and that nothing changed afterwards, use Digitally sign PDF.",
      },
    ],
  },
  {
    slug: "request-signatures",
    name: "Request signatures",
    headline: "Get a PDF signed by others — free",
    tagline: "Send for signature like DocuSign: private links, signing order, audit trail.",
    description:
      "Send a PDF for e-signature free. Place fields for each signer, they sign from a private link with no account, and everyone gets the sealed PDF with a certificate of completion. End-to-end encrypted.",
    category: "security",
    icon: Send,
    runtime: "page",
    href: "/send",
    accept: PDF,
    acceptLabel: "the PDF to be signed",
    options: [],
    related: ["digital-signature", "verify-signatures", "sign-pdf"],
    faqs: [
      {
        q: "How is this different from DocuSign or BoldSign?",
        a: "The workflow is the same — signers in order or in parallel, signature/initials/date/name/text/checkbox fields, reminders, decline, cancel, a certificate of completion with an audit trail, and a tamper-evident seal. The differences: it's free, nobody needs an account, and the document is end-to-end encrypted so our server can't read it.",
      },
      {
        q: "Is my document uploaded?",
        a: "Yes — it has to reach your signers — but only after it's encrypted in your browser. The key is part of each private link (after the #), which browsers never send to the server. Our server stores ciphertext plus the audit trail (timestamps and IP addresses) and deletes everything 30 days after completion. When we email a link for you, it passes through our email provider in transit; copy the links yourself if you'd rather it didn't.",
      },
      {
        q: "Do signers need an account?",
        a: "No. Each signer opens their personal link, adopts a signature (typed, drawn or uploaded), fills in their fields and finishes. Everyone gets the completed PDF.",
      },
      {
        q: "Are these signatures legally valid?",
        a: "They are electronic signatures with a consent step, a certificate of completion and a sealed document, which many jurisdictions accept for most everyday agreements (for example under the US ESIGN Act and EU eIDAS simple electronic signatures). Some documents need stricter forms of signature; check what applies to yours.",
      },
    ],
  },
  {
    slug: "digital-signature",
    name: "Digitally sign PDF",
    headline: "Digitally sign a PDF with your certificate",
    tagline: "Certificate-based (PAdES) signatures from your .p12 / .pfx file.",
    description:
      "Digitally sign PDF files with your own certificate (.p12 / .pfx). PAdES signatures that Adobe Acrobat and other readers can verify, created entirely in your browser.",
    category: "security",
    icon: KeyRound,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["verify-signatures", "sign-pdf", "protect-pdf"],
    options: [
      {
        key: "cert",
        label: "Your certificate (.p12 or .pfx)",
        type: "file",
        accept: ".p12,.pfx,application/x-pkcs12",
        default: null,
        help: "Read in this tab only. It is never uploaded or stored.",
      },
      { key: "password", label: "Certificate password", type: "password", default: "" },
      { key: "visible", label: "Show a visible signature box", type: "toggle", default: true },
      {
        key: "page",
        label: "Signature page",
        type: "select",
        default: "last",
        choices: [
          { value: "last", label: "Last page" },
          { value: "first", label: "First page" },
        ],
        showIf: ["visible", "true"],
      },
      {
        key: "position",
        label: "Position",
        type: "select",
        default: "bottom-right",
        choices: [
          { value: "bottom-right", label: "Bottom right" },
          { value: "bottom-left", label: "Bottom left" },
          { value: "top-right", label: "Top right" },
          { value: "top-left", label: "Top left" },
        ],
        showIf: ["visible", "true"],
      },
      {
        key: "reason",
        label: "Reason (optional)",
        type: "text",
        default: "",
        placeholder: "e.g. I approve this document",
      },
      {
        key: "location",
        label: "Location (optional)",
        type: "text",
        default: "",
        placeholder: "e.g. Chennai, India",
      },
    ],
    faqs: [
      {
        q: "What kind of signature is this?",
        a: "A PAdES (ETSI.CAdES.detached) digital signature with a SHA-256 hash, added as an incremental update so earlier signatures stay valid. Any change to the document afterwards is detected by PDF readers.",
      },
      {
        q: "Where do I get a certificate?",
        a: "From a certificate authority, your employer, or a national e-ID scheme. Export it with its private key as a .p12 or .pfx file. RSA keys are supported. Certificates from an Adobe-trusted (AATL) authority show as trusted in Acrobat; self-signed ones show as signed but with unknown identity.",
      },
      {
        q: "Is my certificate safe?",
        a: "Yes. The certificate file and password are read into this browser tab's memory, used once to sign, and discarded. Nothing is uploaded or stored.",
      },
    ],
  },
  {
    slug: "verify-signatures",
    name: "Validate signatures",
    headline: "Check the digital signatures in a PDF",
    tagline: "See who signed and whether the file changed since.",
    description:
      "Validate PDF digital signatures in your browser: see who signed, when, and whether the document was modified after signing. No upload.",
    category: "security",
    icon: BadgeCheck,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a signed PDF",
    related: ["digital-signature", "sign-pdf", "compare-pdf"],
    options: [],
    faqs: [
      {
        q: "What does the check cover?",
        a: "For every signature it checks that the signed bytes are unchanged and that the cryptographic signature matches the embedded certificate. It does not contact certificate authorities, so trust and revocation status are not checked — that would require sending data to outside servers.",
      },
    ],
  },
  {
    slug: "protect-pdf",
    name: "Protect PDF",
    headline: "Password protect a PDF",
    tagline: "Encrypt a PDF so only people with the password can open it.",
    description:
      "Password protect PDF files with AES encryption. Set an open password and restrict printing, copying and editing.",
    category: "security",
    icon: Lock,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["unlock-pdf", "watermark-pdf", "compress-pdf"],
    options: [
      { key: "password", label: "Password", type: "password", default: "" },
      { key: "noPrint", label: "Block printing", type: "toggle", default: false },
      { key: "noCopy", label: "Block copying text", type: "toggle", default: true },
      { key: "noEdit", label: "Block editing", type: "toggle", default: true },
    ],
  },
  {
    slug: "unlock-pdf",
    name: "Unlock PDF",
    headline: "Remove a PDF password",
    tagline: "Unlock PDFs you know the password to.",
    description:
      "Unlock a PDF by removing its password and restrictions. Enter the password once and download an unprotected copy.",
    category: "security",
    icon: Unlock,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a protected PDF",
    related: ["edit-pdf", "compress-pdf", "merge-pdf"],
    options: [
      {
        key: "password",
        label: "Current password",
        type: "password",
        default: "",
        help: "Leave empty if the file only has edit/print restrictions.",
      },
    ],
  },
  {
    slug: "redact-pdf",
    name: "Redact PDF",
    headline: "Redact text in a PDF",
    tagline: "Permanently remove words, phrases and areas.",
    description:
      "Redact PDF online: permanently remove names, numbers and other sensitive text. The text under each box is deleted from the file while the rest stays selectable. No upload.",
    category: "security",
    icon: EyeOff,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["protect-pdf", "flatten-pdf", "compress-pdf"],
    options: [
      {
        key: "terms",
        label: "Words or phrases to redact",
        type: "text",
        default: "",
        placeholder: "e.g. John Smith, 555-0123",
      },
      {
        key: "regex",
        label: "Regular expression (optional)",
        type: "text",
        default: "",
        placeholder: "e.g. \\b\\d{3}-\\d{2}-\\d{4}\\b",
      },
      { key: "emails", label: "Also redact email addresses", type: "toggle", default: true },
      {
        key: "numbers",
        label: "Also redact long numbers (IDs, cards, phones)",
        type: "toggle",
        default: false,
      },
      {
        key: "sanitize",
        label: "Also remove hidden data (metadata, attachments, scripts)",
        type: "toggle",
        default: true,
      },
    ],
    faqs: [
      {
        q: "Is redaction permanent?",
        a: "Yes. The matching text is deleted from the page content itself — not just covered — and the same words are scrubbed from bookmarks, form values, comments and metadata. Images under a box have those pixels blacked out. The rest of the page stays real, selectable text.",
      },
      {
        q: "How do I know nothing was missed?",
        a: "After redacting, NoPayDF re-reads the result with a separate PDF engine. If the text can still be found on any page, that page alone is converted to an image with the spot blacked out, so it can't leak.",
      },
      {
        q: "Can I redact areas instead of words?",
        a: "Yes. After choosing a file, draw boxes over anything — text, photos, signatures — and apply. Everything under the boxes is removed.",
      },
    ],
  },

  // ---------- Convert from PDF ----------
  {
    slug: "pdf-to-jpg",
    name: "PDF to JPG",
    headline: "Convert PDF to JPG images",
    tagline: "Every page as a high-quality JPG.",
    description:
      "Convert PDF to JPG online. Save every PDF page as a high-quality JPG image at the resolution you choose.",
    category: "convert-from",
    icon: FileImage,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["jpg-to-pdf", "compress-pdf", "pdf-to-png"],
    options: [
      { key: "dpi", label: "Resolution (DPI)", type: "number", default: 150, min: 36, max: 400 },
      { key: "quality", label: "JPG quality (%)", type: "number", default: 85, min: 30, max: 100 },
      pageRange(),
    ],
  },
  {
    slug: "pdf-to-png",
    name: "PDF to PNG",
    headline: "Convert PDF to PNG images",
    tagline: "Lossless PNGs of every page.",
    description:
      "Convert PDF to PNG online. Export PDF pages as sharp, lossless PNG images — perfect for slides and documentation.",
    category: "convert-from",
    icon: FileImage,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["png-to-pdf", "pdf-to-jpg", "crop-pdf"],
    options: [
      { key: "dpi", label: "Resolution (DPI)", type: "number", default: 150, min: 36, max: 400 },
      pageRange(),
    ],
  },
  {
    slug: "pdf-to-tiff",
    name: "PDF to TIFF",
    headline: "Convert PDF to TIFF",
    tagline: "Uncompressed TIFF images for print and archive.",
    description:
      "Convert PDF to TIFF images online. Export each page as a TIFF file for printing, faxing and archival systems.",
    category: "convert-from",
    icon: FileImage,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    related: ["pdf-to-png"],
    options: [
      { key: "dpi", label: "Resolution (DPI)", type: "number", default: 150, min: 36, max: 300 },
      pageRange(),
    ],
  },
  {
    slug: "pdf-to-html",
    name: "PDF to HTML",
    headline: "Convert PDF to HTML",
    tagline: "A clean web page from your PDF.",
    description:
      "Convert PDF to HTML online. Extract text into a clean, responsive HTML page you can publish or edit.",
    category: "convert-from",
    icon: FileCode2,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    options: [],
    related: ["pdf-to-markdown", "pdf-to-txt"],
  },
  {
    slug: "pdf-to-markdown",
    name: "PDF to Markdown",
    headline: "Convert PDF to Markdown",
    tagline: "Headings and paragraphs as .md.",
    description:
      "Convert PDF to Markdown online. Extract headings and paragraphs into a tidy .md file for docs, wikis and AI tools.",
    category: "convert-from",
    icon: FileCode2,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    options: [],
    related: ["markdown-to-pdf", "pdf-to-html"],
  },
  {
    slug: "pdf-to-txt",
    name: "PDF to TXT",
    headline: "Convert PDF to text",
    tagline: "Plain text extracted from every page.",
    description:
      "Convert PDF to TXT online. Extract all text from a PDF into a plain text file, page by page.",
    category: "convert-from",
    icon: FileType,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    options: [{ key: "pageBreaks", label: "Mark page breaks", type: "toggle", default: true }],
    related: ["txt-to-pdf", "ocr-pdf"],
  },
  {
    slug: "pdf-to-epub",
    name: "PDF to EPUB",
    headline: "Convert PDF to EPUB e-book",
    tagline: "Reflowable e-books for any reader.",
    description:
      "Convert PDF to EPUB online. Create a reflowable e-book from your PDF for Kindle, Kobo, Apple Books and other readers.",
    category: "convert-from",
    icon: BookOpen,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    options: [
      {
        key: "title",
        label: "Book title",
        type: "text",
        default: "",
        placeholder: "Defaults to the file name",
      },
      { key: "author", label: "Author", type: "text", default: "" },
    ],
    related: ["pdf-to-markdown"],
  },
  {
    slug: "pdf-to-csv",
    name: "PDF to CSV",
    headline: "Extract PDF tables to CSV",
    tagline: "Detect table rows and columns.",
    description:
      "Convert PDF tables to CSV online. Detect rows and columns in your PDF and download them as a spreadsheet-ready CSV.",
    category: "convert-from",
    icon: Table,
    runtime: "browser",
    accept: PDF,
    acceptLabel: "a PDF",
    options: [pageRange()],
    related: ["ocr-pdf", "pdf-to-txt"],
    faqs: [
      {
        q: "How are tables detected?",
        a: "Text is grouped into rows by its vertical position and split into columns wherever there's a clear horizontal gap. It works best on digital PDFs with simple tables; complex or scanned tables may need manual clean-up.",
      },
    ],
  },

  // ---------- Convert to PDF ----------
  {
    slug: "jpg-to-pdf",
    name: "JPG to PDF",
    headline: "Convert JPG to PDF",
    tagline: "Photos to PDF, one image per page.",
    description:
      "Convert JPG to PDF online. Combine photos and JPEG images into a single PDF with your choice of page size and margins.",
    category: "convert-to",
    icon: Images,
    runtime: "browser",
    accept: "image/jpeg,.jpg,.jpeg",
    acceptLabel: "JPG images",
    multiInput: true,
    related: ["compress-pdf", "pdf-to-jpg", "merge-pdf"],
    options: [],
  },
  {
    slug: "png-to-pdf",
    name: "PNG to PDF",
    headline: "Convert PNG to PDF",
    tagline: "Screenshots and graphics to PDF.",
    description:
      "Convert PNG to PDF online. Put screenshots and PNG graphics into a single PDF document in seconds.",
    category: "convert-to",
    icon: Images,
    runtime: "browser",
    accept: "image/png,.png",
    acceptLabel: "PNG images",
    multiInput: true,
    related: ["compress-pdf", "pdf-to-png", "merge-pdf"],
    options: [],
  },
  {
    slug: "images-to-pdf",
    name: "Images to PDF",
    headline: "Convert images to PDF",
    tagline: "JPG, PNG and WebP into one PDF.",
    description:
      "Convert images to PDF online. Combine JPG, PNG and WebP images into one PDF, choosing page size, orientation and margins.",
    category: "convert-to",
    icon: Images,
    runtime: "browser",
    accept: IMG,
    acceptLabel: "images",
    multiInput: true,
    related: ["compress-pdf", "ocr-pdf", "merge-pdf"],
    options: [],
  },
  {
    slug: "markdown-to-pdf",
    name: "Markdown to PDF",
    headline: "Convert Markdown to PDF",
    tagline: "Beautiful PDFs from .md files.",
    description:
      "Convert Markdown to PDF online. Headings, lists, quotes and code blocks typeset into a clean PDF document.",
    category: "convert-to",
    icon: FileCode2,
    runtime: "browser",
    accept: ".md,.markdown,text/markdown",
    acceptLabel: "Markdown files",
    options: [],
    related: ["pdf-to-markdown", "add-page-numbers", "merge-pdf"],
  },
  {
    slug: "txt-to-pdf",
    name: "TXT to PDF",
    headline: "Convert text to PDF",
    tagline: "Plain text files to PDF.",
    description:
      "Convert TXT to PDF online. Turn plain text files into neatly formatted PDF pages with your choice of font size.",
    category: "convert-to",
    icon: FileType,
    runtime: "browser",
    accept: ".txt,text/plain",
    acceptLabel: "text files",
    options: [
      { key: "mono", label: "Monospaced font", type: "toggle", default: false },
      { key: "size", label: "Font size", type: "number", default: 11, min: 6, max: 24 },
    ],
    related: ["pdf-to-txt", "merge-pdf", "add-page-numbers"],
  },
  {
    slug: "csv-to-pdf",
    name: "CSV to PDF",
    headline: "Convert CSV to PDF",
    tagline: "Data tables to a printable PDF.",
    description:
      "Convert CSV files to PDF tables online. Data is laid out in clean, paginated rows and columns.",
    category: "convert-to",
    icon: Table,
    runtime: "browser",
    accept: ".csv,text/csv",
    acceptLabel: "CSV files",
    options: [],
    related: ["pdf-to-csv", "merge-pdf"],
  },
];

// Image-to-PDF tools share page layout options.
const imageLayout: OptionDef[] = [
  {
    key: "pageSize",
    label: "Page size",
    type: "select",
    default: "fit",
    choices: [
      { value: "fit", label: "Same as image" },
      { value: "a4", label: "A4" },
      { value: "letter", label: "US Letter" },
    ],
  },
  { key: "margin", label: "Margin (mm)", type: "number", default: 0, min: 0, max: 50 },
];

export const TOOLS: ToolEntry[] = draft.map((t) => {
  const options = ["jpg-to-pdf", "png-to-pdf", "images-to-pdf"].includes(t.slug)
    ? imageLayout
    : t.options;
  const steps: ToolEntry["steps"] = t.steps ?? [
    `Drop ${t.acceptLabel} into the box above, or tap to choose${t.slug === "scan-to-pdf" ? " / take photos" : ""}.`,
    t.runtime === "editor"
      ? "Open the file in the editor and make your changes."
      : t.runtime === "page"
        ? "Add the people who need to sign and place their fields on the document."
        : options.length
          ? "Adjust the options to suit your document."
          : "Review the file list — no settings needed.",
    t.runtime === "editor"
      ? "Save to download the finished PDF."
      : t.runtime === "page"
        ? "Send it: each signer gets a private link, and everyone receives the sealed PDF when all have signed."
        : "Click the button and download your result.",
  ];
  const faqs = [
    { q: `How do I use ${t.name}?`, a: `${steps[0]} ${steps[1]} ${steps[2]}` },
    ...(t.faqs ?? []),
    ...(t.runtime === "page" ? [] : [privacyFaq(t.name)]),
    ...(t.runtime !== "browser" || t.multiInput ? [] : [batchFaq(t.name)]),
    {
      q: `Is ${t.name} free?`,
      a: `Yes, ${t.name} is free to use with no watermark and no account required.`,
    },
  ];
  return { ...t, options, steps, faqs };
});

export const getTool = (slug: string) => TOOLS.find((t) => t.slug === slug);
export const relatedTools = (t: ToolEntry) =>
  t.related.map(getTool).filter((x): x is ToolEntry => !!x);
/** Chain targets: tools that accept a PDF as input. */
export const chainTargets = (outputIsPdf: boolean, exclude: string) =>
  TOOLS.filter(
    (t) => outputIsPdf && t.accept.includes("pdf") && !t.multiInput && t.slug !== exclude,
  );
export const defaultOptions = (t: ToolEntry) =>
  Object.fromEntries(t.options.map((o) => [o.key, o.default])) as Record<string, OptionValue>;
