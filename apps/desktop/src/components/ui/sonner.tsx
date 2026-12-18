import { Toaster as Sonner, type ToasterProps } from "sonner";
import { useTheme } from "@/lib/theme";

/** Toasts in glass, following the app theme. */
export function Toaster(props: ToasterProps) {
  const { resolved } = useTheme();
  return (
    <Sonner
      theme={resolved}
      position="bottom-center"
      offset={20}
      gap={8}
      toastOptions={{
        classNames: {
          toast: "glass !rounded-2xl !text-sm !text-foreground !bg-[var(--glass-bg)] !border-[var(--glass-border)]",
          description: "!text-muted-foreground",
          actionButton: "!bg-primary !text-primary-foreground !rounded-lg",
          cancelButton: "!bg-muted !text-foreground !rounded-lg",
        },
      }}
      {...props}
    />
  );
}
