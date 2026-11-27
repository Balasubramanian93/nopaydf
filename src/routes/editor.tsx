import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import {
  TopBar,
  ToolRail,
  CommandPalette,
  PasswordDialog,
  useShortcuts,
} from "@/components/editor/Chrome";
import { LeftPanel } from "@/components/editor/LeftPanel";
import { RightPanel } from "@/components/editor/RightPanel";
import { Viewer } from "@/components/editor/Viewer";
import { DecorationDialog, SignatureDialog } from "@/components/editor/Dialogs";
import { mergeFiles, openFiles } from "@/editor/actions";
import { useEditor } from "@/store/editor";
import { useHandoff } from "@/tools/handoff";

export const Route = createFileRoute("/editor")({
  head: () => ({
    meta: [
      { title: "Editor — NoPayDF" },
      {
        name: "description",
        content:
          "Open, fill, sign, edit, annotate, reorder, merge and split PDFs privately in your browser.",
      },
      { property: "og:title", content: "NoPayDF Editor" },
      {
        property: "og:description",
        content: "A private, in-browser PDF workspace: fill, sign, edit and annotate.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: EditorPage,
});

function EditorPage() {
  const [dark, setDark] = useState(false);
  const [palette, setPalette] = useState(false);
  const openPalette = useCallback(() => setPalette(true), []);
  useShortcuts(openPalette);
  const hasDoc = useEditor((s) => s.docs.length > 0);

  useEffect(() => {
    const handed = useHandoff.getState().take();
    if (handed.length) openFiles(handed);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    return () => document.documentElement.classList.remove("dark");
  }, [dark]);

  return (
    <div
      className="flex h-screen flex-col overflow-hidden bg-background text-foreground"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) (e.altKey ? mergeFiles : openFiles)(e.dataTransfer.files);
      }}
    >
      <TopBar dark={dark} setDark={setDark} openPalette={openPalette} />
      <div className="flex min-h-0 flex-1">
        <ToolRail />
        {hasDoc && <LeftPanel />}
        <main className="min-w-0 flex-1">
          <Viewer />
        </main>
        {hasDoc && (
          <div className="hidden lg:block">
            <RightPanel />
          </div>
        )}
      </div>
      <CommandPalette open={palette} setOpen={setPalette} />
      <PasswordDialog />
      <SignatureDialog />
      <DecorationDialog />
    </div>
  );
}
