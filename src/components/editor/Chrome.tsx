import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useActiveDoc, useEditor, type ViewMode } from "@/store/editor";
import { getCommands, getTools, formatShortcut, matchShortcut } from "@/editor/registry";
import { openFiles, pickFiles, save, setPasswordPrompt } from "@/editor/actions";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  ChevronLeft,
  ChevronRight,
  Command as CmdIcon,
  Download,
  Moon,
  Plus,
  Redo2,
  Sun,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
  RotateCw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Logo } from "@/components/site/Logo";

export function TopBar({
  dark,
  setDark,
  openPalette,
}: {
  dark: boolean;
  setDark(v: boolean): void;
  openPalette(): void;
}) {
  const { docs, activeId, zoom, fit, viewMode, set } = useEditor();
  const doc = useActiveDoc();
  const st = useEditor.getState;
  const run = (id: string) =>
    getCommands()
      .find((c) => c.id === id)
      ?.run();
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b bg-panel px-2">
      <Link to="/" className="flex items-center gap-2 px-2" aria-label="NoPayDF home">
        <Logo />
      </Link>
      <nav
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        aria-label="Open documents"
      >
        {docs.map((d) => (
          <div
            key={d.id}
            className={cn(
              "group flex max-w-48 items-center gap-1 rounded-md px-2.5 py-1 text-sm",
              d.id === activeId
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:bg-accent/60",
            )}
          >
            <button className="truncate" onClick={() => st().setActive(d.id)}>
              {d.dirty && "• "}
              {d.name}
            </button>
            <button
              aria-label={`Close ${d.name}`}
              onClick={() => st().closeDoc(d.id)}
              className="opacity-60 hover:opacity-100"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ))}
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={() => pickFiles(openFiles)}
          aria-label="Open PDF"
        >
          <Plus className="size-4" />
        </Button>
      </nav>
      {doc && (
        <div className="hidden items-center gap-1 xl:flex">
          <IconBtn label="Undo (⌘Z)" onClick={() => run("undo")} disabled={!doc.past.length}>
            <Undo2 />
          </IconBtn>
          <IconBtn label="Redo (⌘⇧Z)" onClick={() => run("redo")} disabled={!doc.future.length}>
            <Redo2 />
          </IconBtn>
          <div className="mx-1 h-5 w-px bg-border" />
          <IconBtn label="Previous page" onClick={() => st().goTo(doc.current - 1)}>
            <ChevronLeft />
          </IconBtn>
          <span className="w-16 text-center text-xs tabular-nums text-muted-foreground">
            {doc.current + 1} / {doc.pages.length}
          </span>
          <IconBtn label="Next page" onClick={() => st().goTo(doc.current + 1)}>
            <ChevronRight />
          </IconBtn>
          <div className="mx-1 h-5 w-px bg-border" />
          <IconBtn label="Zoom out" onClick={() => run("zoom-out")}>
            <ZoomOut />
          </IconBtn>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="w-16 text-xs tabular-nums">
                {fit ? (fit === "width" ? "Width" : "Page") : `${Math.round(zoom * 100)}%`}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onClick={() => set("fit", "width")}>Fit width</DropdownMenuItem>
              <DropdownMenuItem onClick={() => set("fit", "page")}>Fit page</DropdownMenuItem>
              {[0.5, 1, 1.5, 2].map((z) => (
                <DropdownMenuItem
                  key={z}
                  onClick={() => {
                    set("fit", null);
                    set("zoom", z);
                  }}
                >
                  {z * 100}%
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <IconBtn label="Zoom in" onClick={() => run("zoom-in")}>
            <ZoomIn />
          </IconBtn>
          <IconBtn label="Rotate view" onClick={() => run("rotate-view")}>
            <RotateCw />
          </IconBtn>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="text-xs capitalize">
                {viewMode.replace("-", " ")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {(["single", "continuous", "two-page"] as ViewMode[]).map((m) => (
                <DropdownMenuItem key={m} className="capitalize" onClick={() => set("viewMode", m)}>
                  {m.replace("-", " ")}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      <div className="flex items-center gap-1">
        <IconBtn label="Command palette (⌘K)" onClick={openPalette}>
          <CmdIcon />
        </IconBtn>
        <IconBtn label={dark ? "Light mode" : "Dark mode"} onClick={() => setDark(!dark)}>
          {dark ? <Sun /> : <Moon />}
        </IconBtn>
        {doc && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm">
                <Download className="size-4" />
                Save
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => save(false)}>
                Download with editable annotations
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => save(true)}>Download flattened</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </header>
  );
}

function IconBtn({
  label,
  children,
  ...p
}: {
  label: string;
  children: React.ReactNode;
  onClick(): void;
  disabled?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 [&_svg]:size-4"
          aria-label={label}
          {...p}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

const GROUP_META: Record<string, string> = {
  select: "Select",
  edit: "Edit",
  markup: "Markup",
  draw: "Draw",
  comment: "Comment",
  sign: "Sign",
  form: "Forms",
};

export function ToolRail() {
  const tool = useEditor((s) => s.tool);
  const set = useEditor((s) => s.set);
  const tools = getTools();
  const groups = [...new Set(tools.map((t) => t.group))];
  const [last, setLast] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div
      className="flex w-[72px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-r bg-panel py-3"
      role="toolbar"
      aria-label="Tools"
      aria-orientation="vertical"
    >
      {groups.map((g) => {
        const items = tools.filter((t) => t.group === g);
        const activeHere = items.find((t) => t.id === tool);
        const shown = activeHere ?? items.find((t) => t.id === last[g]) ?? items[0]!;
        const pick = (id: typeof tool) => {
          set("tool", id);
          setLast((l) => ({ ...l, [g]: id }));
          setOpen(null);
        };
        const btn = (
          <button
            aria-label={items.length > 1 ? `${GROUP_META[g]} tools` : shown.label}
            aria-pressed={!!activeHere}
            onClick={() => (items.length === 1 ? pick(shown.id) : setOpen(open === g ? null : g))}
            className={cn(
              "relative flex w-[60px] flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              activeHere && "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary",
            )}
          >
            <shown.icon className="size-[18px]" />
            <span className="leading-none">{GROUP_META[g]}</span>
            {items.length > 1 && (
              <span className="absolute bottom-1 right-1.5 size-0 border-l-[4px] border-t-[4px] border-l-transparent border-t-current opacity-50" />
            )}
          </button>
        );
        if (items.length === 1)
          return (
            <Tooltip key={g}>
              <TooltipTrigger asChild>{btn}</TooltipTrigger>
              <TooltipContent side="right">
                {shown.label} <kbd className="ml-1 opacity-60">{shown.shortcut?.toUpperCase()}</kbd>
              </TooltipContent>
            </Tooltip>
          );
        return (
          <Popover key={g} open={open === g} onOpenChange={(v) => setOpen(v ? g : null)}>
            <PopoverTrigger asChild>{btn}</PopoverTrigger>
            <PopoverContent side="right" align="start" className="w-60 p-1.5">
              <p className="px-2 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {GROUP_META[g]}
              </p>
              {items.map((t) => (
                <button
                  key={t.id}
                  onClick={() => pick(t.id)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-muted",
                    tool === t.id && "bg-primary/10 text-primary",
                  )}
                >
                  <t.icon className="size-4" />
                  <span className="flex-1">{t.label}</span>
                  {t.shortcut && (
                    <kbd className="rounded border bg-muted px-1.5 text-[10px] text-muted-foreground">
                      {t.shortcut.toUpperCase()}
                    </kbd>
                  )}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        );
      })}
    </div>
  );
}

export function CommandPalette({ open, setOpen }: { open: boolean; setOpen(v: boolean): void }) {
  const cmds = getCommands();
  const groups = [...new Set(cmds.map((c) => c.group))];
  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput placeholder="Type a command or tool…" />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        {groups.map((g) => (
          <CommandGroup key={g} heading={g}>
            {cmds
              .filter((c) => c.group === g)
              .map((c) => (
                <CommandItem
                  key={c.id}
                  onSelect={() => {
                    setOpen(false);
                    c.run();
                  }}
                >
                  <c.icon className="size-4" />
                  {c.label}
                  {c.shortcut && <CommandShortcut>{formatShortcut(c.shortcut)}</CommandShortcut>}
                </CommandItem>
              ))}
          </CommandGroup>
        ))}
        <CommandGroup heading="Tools">
          {getTools().map((t) => (
            <CommandItem
              key={t.id}
              onSelect={() => {
                setOpen(false);
                useEditor.getState().set("tool", t.id);
              }}
            >
              <t.icon className="size-4" />
              {t.label}
              <CommandShortcut>{t.shortcut?.toUpperCase()}</CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

export function useShortcuts(openPalette: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest("input, textarea, [contenteditable]");
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        return openPalette();
      }
      const st = useEditor.getState();
      if (!typing) {
        if ((e.key === "Delete" || e.key === "Backspace") && st.selectedAnnot) {
          e.preventDefault();
          return st.deleteAnnotation(st.selectedAnnot);
        }
        if (e.key === "Escape") {
          st.set("selectedAnnot", null);
          return st.set("tool", "select");
        }
        const d = st.docs.find((x) => x.id === st.activeId);
        if (d && (e.key === "PageDown" || e.key === "ArrowRight") && !e.metaKey) {
          e.preventDefault();
          return st.goTo(d.current + 1);
        }
        if (d && (e.key === "PageUp" || e.key === "ArrowLeft") && !e.metaKey) {
          e.preventDefault();
          return st.goTo(d.current - 1);
        }
      }
      for (const c of getCommands()) {
        if (
          c.shortcut &&
          (!typing || c.shortcut.startsWith("mod")) &&
          matchShortcut(e, c.shortcut)
        ) {
          e.preventDefault();
          return c.run();
        }
      }
      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const t = getTools().find((x) => x.shortcut === e.key.toLowerCase());
        if (t) st.set("tool", t.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openPalette]);
}

export function PasswordDialog() {
  const [req, setReq] = useState<{
    name: string;
    retry: boolean;
    resolve(v: string | null): void;
  } | null>(null);
  const [pw, setPw] = useState("");
  useEffect(() => {
    setPasswordPrompt(
      (name, retry) =>
        new Promise((resolve) => {
          setPw("");
          setReq({ name, retry, resolve });
        }),
    );
  }, []);
  const close = (v: string | null) => {
    req?.resolve(v);
    setReq(null);
  };
  return (
    <Dialog open={!!req} onOpenChange={(o) => !o && close(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Password required</DialogTitle>
          <DialogDescription>
            {req?.retry
              ? "That password didn't work. Try again."
              : `"${req?.name}" is protected. Enter its password to open it.`}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            close(pw);
          }}
          className="space-y-4"
        >
          <Input
            type="password"
            autoFocus
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            aria-label="Password"
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => close(null)}>
              Cancel
            </Button>
            <Button type="submit">Unlock</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
