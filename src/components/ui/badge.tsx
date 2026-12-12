import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

const badgeVariants = cva("inline-flex items-center gap-1 whitespace-nowrap", {
  variants: {
    variant: {
      neutral: "neu-badge",
      accent: "neu-badge font-semibold",
      amber: "neu-badge",
    },
  },
  defaultVariants: { variant: "neutral" },
});

function Badge({
  className,
  variant,
  accent,
  amberInk,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { accent?: boolean; amberInk?: boolean }) {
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
