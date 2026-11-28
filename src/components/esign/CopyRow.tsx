import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function CopyRow({ value, open }: { value: string; open?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex gap-2">
      <Input
        readOnly
        value={value}
        className="font-mono text-xs"
        onFocus={(e) => e.currentTarget.select()}
      />
      <Button
        variant="outline"
        size="icon"
        aria-label="Copy link"
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }}
      >
        {done ? <Check /> : <Copy />}
      </Button>
      {open && (
        <Button variant="outline" size="icon" aria-label="Open link" asChild>
          <a href={value} target="_blank" rel="noreferrer">
            <ExternalLink />
          </a>
        </Button>
      )}
    </div>
  );
}
