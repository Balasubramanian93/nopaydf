// In-memory handoff of files between tools ("Continue with…") and into the editor.
import { create } from "zustand";

interface Handoff {
  files: File[];
  from: string | null;
  put(files: File[], from: string): void;
  take(): File[];
}
export const useHandoff = create<Handoff>((set, get) => ({
  files: [],
  from: null,
  put: (files, from) => set({ files, from }),
  take: () => {
    const f = get().files;
    set({ files: [], from: null });
    return f;
  },
}));
