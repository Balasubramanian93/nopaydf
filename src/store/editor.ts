import { create } from "zustand";
import type {
  Annotation,
  AnnotationKind,
  Decoration,
  DecorationType,
  FieldType,
  PageRef,
} from "@/engine/types";
import { uid } from "@/engine/types";

export type ToolId =
  | "select"
  | Exclude<AnnotationKind, "field" | "textedit">
  | "sign"
  | "initials"
  | "date"
  | "edit-text"
  | `field-${FieldType}`;

/** A click that needs a dialog before the annotation can be placed. */
export interface PendingPlacement {
  tool: "sign" | "initials";
  pageId: string;
  x: number;
  y: number;
  fit?: { x: number; y: number; w: number; h: number };
}
export type ViewMode = "single" | "continuous" | "two-page";
export type FitMode = "width" | "page" | null;

export interface OpenDoc {
  id: string;
  name: string;
  primarySrc: string;
  pages: PageRef[];
  past: PageRef[][];
  future: PageRef[][];
  current: number;
  selected: string[];
  dirty: boolean;
  /** values typed into the file's existing form fields */
  formValues: Record<string, string | boolean>;
  decorations: Decoration[];
}

export interface SearchHit {
  pageId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface State {
  docs: OpenDoc[];
  activeId: string | null;
  tool: ToolId;
  color: string;
  strokeWidth: number;
  zoom: number;
  fit: FitMode;
  viewMode: ViewMode;
  viewRotation: number;
  selectedAnnot: string | null;
  searchOpen: boolean;
  query: string;
  hits: SearchHit[];
  hitIndex: number;
  leftPanel: "pages" | "outline" | "search";
  scrollRequest: number; // bump to trigger scroll to current page
  pending: PendingPlacement | null;
  decorDialog: { type: DecorationType; editId?: string } | null;

  addDoc(
    doc: Omit<
      OpenDoc,
      "past" | "future" | "current" | "selected" | "dirty" | "formValues" | "decorations"
    >,
  ): void;
  setFormValue(key: string, v: string | boolean): void;
  upsertDecoration(d: Decoration): void;
  removeDecoration(id: string): void;
  closeDoc(id: string): void;
  setActive(id: string): void;
  set<K extends keyof State>(k: K, v: State[K]): void;
  /** Push undoable change to active doc's pages */
  commit(fn: (pages: PageRef[]) => PageRef[]): void;
  undo(): void;
  redo(): void;
  goTo(index: number): void;
  setCurrentQuiet(index: number): void;
  toggleSelect(pageId: string, additive: boolean): void;
  addAnnotation(pageId: string, a: Omit<Annotation, "id">): string;
  updateAnnotation(pageId: string, id: string, patch: Partial<Annotation>): void;
  deleteAnnotation(id: string): void;
}

const clone = (p: PageRef[]) =>
  p.map((x) => ({
    ...x,
    annotations: x.annotations.map((a) => ({ ...a, field: a.field && { ...a.field } })),
  }));

export const useEditor = create<State>((setS, get) => {
  const patchActive = (fn: (d: OpenDoc) => OpenDoc) =>
    setS((s) => ({ docs: s.docs.map((d) => (d.id === s.activeId ? fn(d) : d)) }));
  return {
    docs: [],
    activeId: null,
    tool: "select",
    color: "#e5484d",
    strokeWidth: 2,
    zoom: 1,
    fit: "width",
    viewMode: "continuous",
    viewRotation: 0,
    selectedAnnot: null,
    searchOpen: false,
    query: "",
    hits: [],
    hitIndex: 0,
    leftPanel: "pages",
    scrollRequest: 0,
    pending: null,
    decorDialog: null,

    addDoc: (doc) =>
      setS((s) => ({
        docs: [
          ...s.docs,
          {
            ...doc,
            past: [],
            future: [],
            current: 0,
            selected: [],
            dirty: false,
            formValues: {},
            decorations: [],
          },
        ],
        activeId: doc.id,
        hits: [],
        query: "",
      })),
    closeDoc: (id) =>
      setS((s) => {
        const docs = s.docs.filter((d) => d.id !== id);
        return { docs, activeId: s.activeId === id ? (docs.at(-1)?.id ?? null) : s.activeId };
      }),
    setFormValue: (key, v) =>
      patchActive((d) => ({ ...d, dirty: true, formValues: { ...d.formValues, [key]: v } })),
    upsertDecoration: (dec) =>
      patchActive((d) => ({
        ...d,
        dirty: true,
        decorations: d.decorations.some((x) => x.id === dec.id)
          ? d.decorations.map((x) => (x.id === dec.id ? dec : x))
          : [...d.decorations, dec],
      })),
    removeDecoration: (id) =>
      patchActive((d) => ({
        ...d,
        dirty: true,
        decorations: d.decorations.filter((x) => x.id !== id),
      })),
    setActive: (id) => setS({ activeId: id, hits: [], selectedAnnot: null }),
    set: (k, v) => setS({ [k]: v } as Partial<State>),
    commit: (fn) =>
      patchActive((d) => {
        const next = fn(clone(d.pages));
        return {
          ...d,
          past: [...d.past.slice(-99), d.pages],
          future: [],
          pages: next,
          dirty: true,
          current: Math.min(d.current, Math.max(0, next.length - 1)),
        };
      }),
    undo: () =>
      patchActive((d) =>
        d.past.length
          ? {
              ...d,
              pages: d.past.at(-1)!,
              past: d.past.slice(0, -1),
              future: [d.pages, ...d.future],
            }
          : d,
      ),
    redo: () =>
      patchActive((d) =>
        d.future.length
          ? { ...d, pages: d.future[0]!, future: d.future.slice(1), past: [...d.past, d.pages] }
          : d,
      ),
    goTo: (i) => {
      patchActive((d) => ({ ...d, current: Math.max(0, Math.min(d.pages.length - 1, i)) }));
      setS((s) => ({ scrollRequest: s.scrollRequest + 1 }));
    },
    setCurrentQuiet: (i) => patchActive((d) => (d.current === i ? d : { ...d, current: i })),
    toggleSelect: (pageId, additive) =>
      patchActive((d) => ({
        ...d,
        selected: additive
          ? d.selected.includes(pageId)
            ? d.selected.filter((x) => x !== pageId)
            : [...d.selected, pageId]
          : [pageId],
      })),
    addAnnotation: (pageId, a) => {
      const id = uid();
      get().commit((pages) =>
        pages.map((p) =>
          p.id === pageId ? { ...p, annotations: [...p.annotations, { ...a, id }] } : p,
        ),
      );
      return id;
    },
    updateAnnotation: (pageId, id, patch) =>
      get().commit((pages) =>
        pages.map((p) =>
          p.id === pageId
            ? {
                ...p,
                annotations: p.annotations.map((a) => (a.id === id ? { ...a, ...patch } : a)),
              }
            : p,
        ),
      ),
    deleteAnnotation: (id) => {
      get().commit((pages) =>
        pages.map((p) => ({ ...p, annotations: p.annotations.filter((a) => a.id !== id) })),
      );
      setS({ selectedAnnot: null });
    },
  };
});

export const useActiveDoc = () => useEditor((s) => s.docs.find((d) => d.id === s.activeId) ?? null);
