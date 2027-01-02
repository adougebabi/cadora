import { useUi } from "@/store/ui"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"
import "./sonner.css"

const Toaster = ({ ...props }: ToasterProps) => {
  const theme = useUi((s) => s.theme)

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      offset={{ bottom: "var(--iris-toast-offset)" }}
      mobileOffset={{ bottom: "var(--iris-toast-offset-mobile)", left: "var(--ui-space-20)", right: "var(--ui-space-20)" }}
      icons={{
        success: (
          <CheckIcon className="size-(--ui-icon-md)" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          // Cadora Iris toast: one dark strip with a check, bottom centre (above the phone tab bar).
          "--normal-bg": "var(--iris-toast-bg)",
          "--normal-text": "var(--iris-toast-ink)",
          "--normal-border": "transparent",
          "--border-radius": "var(--ui-radius-inset)",
          "--width": "var(--iris-toast-w)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
