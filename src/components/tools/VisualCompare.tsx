import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { toast } from "sonner";
export function VisualCompare({ files }: { files: File[] }) {
  const [images, setImages] = useState<
    { left: string; right: string; page: number; changed: number }[]
  >([]);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  async function run() {
    setBusy(true);
    try {
      const { visualCompare } = await import("@/platform/visual-compare");
      setImages(await visualCompare(files, setPct));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-6 space-y-4 border-t pt-5">
      <Button variant="outline" disabled={files.length !== 2 || busy} onClick={run}>
        {busy ? "Comparing pages…" : "Visual comparison"}
      </Button>
      {busy && <Progress value={pct} />}
      <div className="space-y-6">
        {images.map((p) => (
          <section key={p.page}>
            <p className="mb-2 text-sm">
              Page {p.page} · {p.changed.toLocaleString()} changed pixels
            </p>
            <div className="grid grid-cols-2 gap-3">
              <img
                src={p.left}
                alt={`Original page ${p.page}, differences highlighted`}
                className="w-full border"
              />
              <img
                src={p.right}
                alt={`Revised page ${p.page}, differences highlighted`}
                className="w-full border"
              />
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
