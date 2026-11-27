// Typed registry: every tool and command registers here. The tool rail,
// shortcuts, command palette (and later the tools hub / SDK) read from it.
import type { LucideIcon } from "lucide-react";
import {
  MousePointer2,
  Highlighter,
  Underline,
  Strikethrough,
  Waves,
  PenLine,
  Square,
  Circle,
  Minus,
  MoveUpRight,
  MessageSquareQuote,
  StickyNote,
  Type,
  Stamp,
  Ruler,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  RotateCw,
  RotateCcw,
  Trash2,
  Copy,
  FilePlus2,
  Download,
  Layers,
  FolderOpen,
  Search,
  FileOutput,
  Combine,
  Signature,
  PenTool,
  CalendarDays,
  ImagePlus,
  Link2,
  TextCursorInput,
  SquareCheck,
  CircleDot,
  SquareChevronDown,
  RectangleHorizontal,
  PencilLine,
  Heading,
  ListOrdered,
  Barcode,
  Droplets,
} from "lucide-react";
import { useEditor, type ToolId } from "@/store/editor";
import { mergeFiles, openFiles, pageOps, pickFiles, save, extractSelected } from "./actions";

export interface ToolDef {
  id: ToolId;
  label: string;
  icon: LucideIcon;
  shortcut?: string | undefined;
  group: "select" | "edit" | "markup" | "draw" | "comment" | "sign" | "form";
}
export interface CommandDef {
  id: string;
  label: string;
  icon: LucideIcon;
  shortcut?: string;
  group: string;
  run(): void;
}

const registry = { tools: [] as ToolDef[], commands: [] as CommandDef[] };
export const registerTool = (t: ToolDef) => {
  registry.tools.push(t);
};
export const registerCommand = (c: CommandDef) => {
  registry.commands.push(c);
};
export const getTools = () => registry.tools;
export const getCommands = () => registry.commands;

const s = () => useEditor.getState();
const zoomBy = (f: number) =>
  useEditor.setState((x) => ({
    fit: null,
    zoom: Math.min(5, Math.max(0.25, +(x.zoom * f).toFixed(2))),
  }));

(
  [
    ["select", "Select / fill forms", MousePointer2, "v", "select"],
    ["edit-text", "Edit existing text", PencilLine, "e", "edit"],
    ["image", "Insert / edit image", ImagePlus, "i", "edit"],
    ["link", "Link", Link2, "j", "edit"],
    ["highlight", "Highlight", Highlighter, "h", "markup"],
    ["underline", "Underline", Underline, "u", "markup"],
    ["strikeout", "Strikethrough", Strikethrough, "k", "markup"],
    ["squiggly", "Squiggly", Waves, "q", "markup"],
    ["ink", "Freehand", PenLine, "p", "draw"],
    ["rect", "Rectangle", Square, "r", "draw"],
    ["ellipse", "Ellipse", Circle, "o", "draw"],
    ["line", "Line", Minus, "l", "draw"],
    ["arrow", "Arrow", MoveUpRight, "a", "draw"],
    ["measure", "Measure distance", Ruler, "m", "draw"],
    ["callout", "Callout", MessageSquareQuote, "c", "comment"],
    ["note", "Sticky note", StickyNote, "n", "comment"],
    ["freetext", "Free text", Type, "t", "comment"],
    ["stamp", "Stamp", Stamp, "s", "comment"],
    ["sign", "Signature", Signature, "g", "sign"],
    ["initials", "Initials", PenTool, "x", "sign"],
    ["date", "Date stamp", CalendarDays, "d", "sign"],
    ["field-text", "Text field", TextCursorInput, undefined, "form"],
    ["field-checkbox", "Checkbox", SquareCheck, undefined, "form"],
    ["field-radio", "Radio button", CircleDot, undefined, "form"],
    ["field-dropdown", "Dropdown", SquareChevronDown, undefined, "form"],
    ["field-button", "Button", RectangleHorizontal, undefined, "form"],
  ] as const
).forEach(([id, label, icon, shortcut, group]) =>
  registerTool({ id, label, icon, shortcut, group }),
);

[
  {
    id: "open",
    label: "Open PDF…",
    icon: FolderOpen,
    shortcut: "mod+o",
    group: "File",
    run: () => pickFiles(openFiles),
  },
  {
    id: "workflows",
    label: "PDF workflows",
    icon: Layers,
    group: "File",
    run: () => {
      window.location.href = "/workflows";
    },
  },
  {
    id: "save",
    label: "Save / download",
    icon: Download,
    shortcut: "mod+s",
    group: "File",
    run: () => save(false),
  },
  {
    id: "save-flat",
    label: "Save flattened",
    icon: Layers,
    shortcut: "mod+shift+s",
    group: "File",
    run: () => save(true),
  },
  {
    id: "undo",
    label: "Undo",
    icon: Undo2,
    shortcut: "mod+z",
    group: "Edit",
    run: () => s().undo(),
  },
  {
    id: "redo",
    label: "Redo",
    icon: Redo2,
    shortcut: "mod+shift+z",
    group: "Edit",
    run: () => s().redo(),
  },
  {
    id: "find",
    label: "Find in document",
    icon: Search,
    shortcut: "mod+f",
    group: "Edit",
    run: () => {
      s().set("leftPanel", "search");
      s().set("searchOpen", true);
    },
  },
  {
    id: "zoom-in",
    label: "Zoom in",
    icon: ZoomIn,
    shortcut: "mod+=",
    group: "View",
    run: () => zoomBy(1.2),
  },
  {
    id: "zoom-out",
    label: "Zoom out",
    icon: ZoomOut,
    shortcut: "mod+-",
    group: "View",
    run: () => zoomBy(1 / 1.2),
  },
  {
    id: "rotate-view",
    label: "Rotate view",
    icon: RotateCw,
    shortcut: "mod+r",
    group: "View",
    run: () => s().set("viewRotation", (s().viewRotation + 90) % 360),
  },
  {
    id: "page-rotate-cw",
    label: "Rotate page clockwise",
    icon: RotateCw,
    shortcut: "]",
    group: "Pages",
    run: () => pageOps.rotate(90),
  },
  {
    id: "page-rotate-ccw",
    label: "Rotate page counter-clockwise",
    icon: RotateCcw,
    shortcut: "[",
    group: "Pages",
    run: () => pageOps.rotate(-90),
  },
  {
    id: "page-duplicate",
    label: "Duplicate page",
    icon: Copy,
    shortcut: "mod+d",
    group: "Pages",
    run: () => pageOps.duplicate(),
  },
  {
    id: "page-blank",
    label: "Insert blank page",
    icon: FilePlus2,
    group: "Pages",
    run: () => pageOps.insertBlank(),
  },
  {
    id: "page-delete",
    label: "Delete page(s)",
    icon: Trash2,
    shortcut: "mod+backspace",
    group: "Pages",
    run: () => pageOps.remove(),
  },
  {
    id: "page-extract",
    label: "Extract page(s)",
    icon: FileOutput,
    group: "Pages",
    run: () => extractSelected(),
  },
  {
    id: "merge",
    label: "Merge another PDF…",
    icon: Combine,
    group: "Pages",
    run: () => pickFiles(mergeFiles),
  },
  {
    id: "header-footer",
    label: "Add header / footer…",
    icon: Heading,
    group: "Page marks",
    run: () => s().set("decorDialog", { type: "header" }),
  },
  {
    id: "page-numbers",
    label: "Add page numbers…",
    icon: ListOrdered,
    group: "Page marks",
    run: () => s().set("decorDialog", { type: "pagenum" }),
  },
  {
    id: "bates",
    label: "Add Bates numbering…",
    icon: Barcode,
    group: "Page marks",
    run: () => s().set("decorDialog", { type: "bates" }),
  },
  {
    id: "watermark",
    label: "Add watermark…",
    icon: Droplets,
    group: "Page marks",
    run: () => s().set("decorDialog", { type: "watermark" }),
  },
].forEach(registerCommand);

export function matchShortcut(e: KeyboardEvent, sc: string) {
  const parts = sc.split("+");
  const key = parts.at(-1)!;
  const mod = parts.includes("mod"),
    shift = parts.includes("shift");
  if (mod !== (e.metaKey || e.ctrlKey)) return false;
  if (mod && shift !== e.shiftKey) return false;
  const k = e.key.toLowerCase();
  return k === key || (key === "=" && k === "+");
}

export const formatShortcut = (sc?: string) =>
  sc
    ?.split("+")
    .map((p) =>
      p === "mod" ? "⌘" : p === "shift" ? "⇧" : p === "backspace" ? "⌫" : p.toUpperCase(),
    )
    .join("");
