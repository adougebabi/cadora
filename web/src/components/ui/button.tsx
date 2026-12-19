import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const buttonVariants = cva(
  "group/button inline-flex w-auto shrink-0 items-center justify-center rounded-lg border border-(color:--ui-transparent) bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 enabled:active:not-aria-[haspopup]:translate-y-px disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        primary: "",
        danger: "",
        default: "border-primary-border bg-primary text-primary-foreground hover:bg-primary/80",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--ui-surface-3),var(--ui-ink-1)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-primary-ink underline-offset-4 hover:underline",
      },
      size: {
        md: "",
        responsive: "",
        default:
          "h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        header: "relative h-(--btn-sm-height) min-w-11 gap-1 rounded-(--btn-sm-radius) border-(--border-default) bg-(--ui-transparent) px-(--btn-sm-px) text-[13px] hover:bg-(--press-bg-subtle) enabled:active:translate-y-0 dark:border-(--border-default) dark:bg-(--ui-transparent) dark:hover:bg-(--press-bg-subtle) [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "h-8",
        "icon-regular": "h-(--ui-control-h) [@media(max-width:768px)]:h-(--ui-control-h-touch) pointer-coarse:h-(--ui-control-h-touch)",
        "icon-xs":
          "h-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "h-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg",
        "icon-lg": "h-9",
        // Touch sizes: 44px targets for phone layouts (frontend-spec §3.2).
        touch: "h-11 gap-2 px-4 text-[15px] [&_svg:not([class*='size-'])]:size-[18px]",
        "icon-touch": "h-11 [&_svg:not([class*='size-'])]:size-5",
      },
    },
    compoundVariants: [
      { size: ["icon", "icon-regular", "icon-xs", "icon-sm", "icon-lg", "icon-touch"], class: "aspect-square" },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = variant === "secondary" ? "md" : "default",
  disabledReason,
  unstyled = false,
  iconOnly = false,
  loading = false,
  disabled,
  focusableWhenDisabled,
  'aria-busy': ariaBusy,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants> & {
  disabledReason?: string
  unstyled?: boolean
  iconOnly?: boolean
  loading?: boolean
}) {
  // Existing callers still use the legacy variants and sizes during migration.
  const standard = !unstyled && variant !== "link" &&
    (size === "md" || size === "sm" || size === "responsive" || variant === "primary" || variant === "danger")
  const semanticVariant = variant === "default" ? "primary"
    : variant === "outline" ? "secondary"
      : variant === "destructive" ? "danger"
        : variant

  return (
    <ButtonPrimitive
      data-slot="button"
      data-icon-only={(!unstyled && (iconOnly || size?.startsWith("icon"))) || undefined}
      data-compact-header-action={size === "header" || undefined}
      data-disabled-reason={disabledReason}
      data-button-variant={standard ? semanticVariant : undefined}
      data-button-size={standard ? (size === "sm" ? "sm" : "md") : undefined}
      data-button-responsive={standard && size === "responsive" ? "" : undefined}
      data-button-loading={standard && loading ? "" : undefined}
      className={unstyled || standard ? className : cn(buttonVariants({ variant, size, className }))}
      disabled={disabled || loading}
      focusableWhenDisabled={focusableWhenDisabled || (loading && !disabled)}
      aria-busy={loading ? true : ariaBusy}
      {...props}
    />
  )
}

export { Button, buttonVariants }
