import * as React from "react";

const VARIANTS = {
  neutral: "neu-badge",
  accent: "neu-badge font-semibold",
  amber: "neu-badge",
} as const;

function badgeVariants({ variant, className }: { variant?: keyof typeof VARIANTS | null; className?: string } = {}) {
  return ["inline-flex items-center gap-1 whitespace-nowrap", VARIANTS[variant ?? "neutral"], className].filter(Boolean).join(" ");
}

function Badge({
  className,
  variant,
  accent,
  amberInk,
  ...props
}: React.ComponentProps<"span"> & { variant?: keyof typeof VARIANTS | null; accent?: boolean; amberInk?: boolean }) {
  const style: React.CSSProperties = {};
  if (accent) {
    style.color = "var(--neu-accent)";
    style.background = "var(--neu-accent-soft)";
    style.boxShadow = "none";
  }
  if (amberInk) {
    style.color = "var(--app-amber-ink)";
  }
  return <span className={badgeVariants({ variant, className })} style={style} {...props} />;
}

export { Badge, badgeVariants };
