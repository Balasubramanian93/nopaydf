export function Logo() {
  return (
    <span className="flex items-center gap-2">
      <svg viewBox="0 0 24 24" className="size-6" aria-hidden>
        <path d="M5 2h10l4 4v16H5z" className="fill-primary" />
        <path d="M15 2v4h4" className="fill-primary-foreground/40" />
        <path
          d="M8 12h8M8 15h8M8 18h5"
          className="stroke-primary-foreground"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
      <span className="font-display text-xl leading-none tracking-tight">NoPayDF</span>
    </span>
  );
}
