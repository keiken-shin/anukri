"use client"

import {
  CircleCheck,
  Info,
  Loader,
  CircleX,
  TriangleAlert,
} from "@/components/icons"
import { useSettingsStore } from "@/stores/settingsStore"
import { useUiStore } from "@/stores/uiStore"
import { Toaster as Sonner, type ToasterProps } from "sonner"

const Toaster = ({ ...props }: ToasterProps) => {
  const theme = useSettingsStore((s) => s.settings.theme)
  // In the middle of the page, not of the window, so it clears the chat's name.
  const collapsed = useUiStore((s) => s.sidebarCollapsed)

  return (
    <Sonner
      theme={theme}
      className="toaster group"
      icons={{
        success: <CircleCheck className="size-4" />,
        info: <Info className="size-4" />,
        warning: <TriangleAlert className="size-4" />,
        error: <CircleX className="size-4" />,
        loading: <Loader className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
          fontFamily: "var(--font-sans)",
          marginLeft: collapsed ? 28 : 120,
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
