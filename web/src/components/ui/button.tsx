import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-(--ui-radius-control) border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:border-border disabled:bg-(--ui-disabled-surface) disabled:text-(--ui-disabled-ink) aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "border-primary-border bg-primary text-primary-foreground hover:bg-(--ui-primary-hover)",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground ",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "border-destructive bg-(--ui-danger-surface) text-destructive hover:bg-destructive/15",
        link: "text-primary-ink underline-offset-4 hover:underline",
      },
      size: {
        default: "h-(--ui-action-size) gap-2 px-3",
        xs: "h-(--ui-action-size) gap-2 px-3",
        sm: "h-(--ui-action-size) gap-2 px-3",
        lg: "h-(--ui-action-size) gap-2 px-3",
        icon: "size-(--ui-icon-size)",
        "icon-regular": "size-(--ui-action-size)",
        "icon-xs": "size-(--ui-icon-size)",
        "icon-sm": "size-(--ui-icon-size)",
        "icon-lg": "size-(--ui-icon-size)",
        touch: "h-(--ui-action-size) gap-2 px-3",
        "icon-touch": "size-(--ui-icon-size)",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  disabledReason,
  unstyled = false,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants> & { disabledReason?: string; unstyled?: boolean }) {
  return (
    <ButtonPrimitive
      data-slot="button"
      data-icon-only={(!unstyled && size?.startsWith("icon")) || undefined}
      data-disabled-reason={disabledReason}
      className={unstyled ? className : cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
