// Framework-agnostic document model shared by editor, tools hub and SDK.
export type AnnotationKind =
  | "highlight"
  | "underline"
  | "strikeout"
  | "squiggly"
  | "ink"
  | "rect"
  | "ellipse"
  | "line"
  | "arrow"
  | "callout"
  | "note"
  | "freetext"
  | "stamp"
  | "measure"
  | "image"
  | "field"
  | "link"
  | "textedit";

export type Rect = { x: number; y: number; w: number; h: number };
export type FieldType = "text" | "checkbox" | "radio" | "dropdown" | "button";
export type StandardFamily = "Helvetica" | "Times" | "Courier";

export interface FieldProps {
  type: FieldType;
  name: string;
  required: boolean;
  defaultValue: string; // text / selected option / "true" for checkbox
  options: string[]; // dropdown choices
  /** radio: this widget's export value */
  option?: string | undefined;
  /** button caption */
  label?: string | undefined;
}

export interface TextEditProps {
  original: string;
  fontName: string; // real font name from the PDF
  family: StandardFamily;
  bold: boolean;
  italic: boolean;
  /** true when the original font is one of the standard PDF fonts */
  fontAvailable: boolean;
}

/** Coordinates are PDF points in the unrotated page frame, origin top-left. */
export interface Annotation {
  id: string;
  kind: AnnotationKind;
  color: string; // hex
  width: number; // stroke width pt
  rect: Rect;
  points?: { x: number; y: number }[] | undefined; // ink path or line endpoints
  text?: string | undefined;
  fontSize?: number | undefined;
  /** image: data URL currently shown (after crop) */
  src?: string | undefined;
  /** image: uncropped original data URL */
  origSrc?: string | undefined;
  /** image: crop insets as fractions of the original (0..1) */
  crop?: { l: number; t: number; r: number; b: number } | undefined;
  /** image: clockwise rotation in degrees */
  rotation?: number | undefined;
  role?: "signature" | "initials" | "image" | undefined;
  /** area painted white underneath (replaced image / edited text) */
  cover?: Rect | undefined;
  field?: FieldProps | undefined;
  /** link: external URL */
  href?: string | undefined;
  /** link: internal destination page id */
  targetPageId?: string | undefined;
  /** link came from the source file (original is stripped on save) */
  imported?: boolean | undefined;
  textEdit?: TextEditProps | undefined;
}

/** Existing AcroForm widget detected in the source PDF (read-only metadata). */
export interface FormWidget {
  id: string;
  name: string; // fully qualified field name
  type: FieldType | "signature";
  rect: Rect;
  initial: string | boolean;
  options: string[];
  /** radio/checkbox export value of this widget */
  exportValue?: string | undefined;
  multiline?: boolean | undefined;
  readOnly?: boolean | undefined;
}

export interface PageRef {
  id: string;
  /** null = blank inserted page */
  srcId: string | null;
  srcIndex: number;
  /** extra rotation applied by the user (multiples of 90) */
  rotation: number;
  /** native size in points (unrotated) */
  width: number;
  height: number;
  /** /Rotate already present in source */
  baseRotation: number;
  annotations: Annotation[];
  widgets?: FormWidget[] | undefined;
}

export type DecorationType = "header" | "footer" | "pagenum" | "bates" | "watermark";
export type HAlign = "left" | "center" | "right";

export interface Decoration {
  id: string;
  type: DecorationType;
  /** header/footer/pagenum template; watermark text. Tokens: {page} {total} {date} {file} */
  text: string;
  align: HAlign;
  /** pagenum/bates vertical placement */
  vertical: "top" | "bottom";
  fontSize: number;
  color: string;
  /** "all" or explicit page ids */
  pages: "all" | string[];
  // bates
  prefix?: string | undefined;
  start?: number | undefined;
  digits?: number | undefined;
  // watermark
  image?: string | undefined;
  opacity?: number | undefined;
  angle?: number | undefined;
}

export interface DocSnapshot {
  pages: PageRef[];
}

export const uid = () => Math.random().toString(36).slice(2, 10);

/** Form value key: field names are unique per source file only. */
export const formKey = (srcId: string | null, name: string) => `${srcId ?? "new"}:${name}`;
