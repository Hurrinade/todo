import { Menu, PanelLeft } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useSidebar } from "@/components/ui/sidebar";
import { useT } from "@/hooks";
import { cn } from "@/lib/utils";

type TodoSidebarTogglePlacement = "floating" | "sidebar";

type TodoSidebarToggleProps = {
  placement: TodoSidebarTogglePlacement;
  className?: string;
};

export function TodoSidebarToggle({
  placement,
  className,
}: TodoSidebarToggleProps) {
  const { isMobile, open, openMobile, toggleSidebar } = useSidebar();
  const isOpen = isMobile ? openMobile : open;
  const t = useT();
  const shouldShow = placement === "sidebar" ? isOpen : !isOpen;

  if (!shouldShow) {
    return null;
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-mobile"
      onClick={toggleSidebar}
      aria-label={isOpen ? t.lists.closeSidebar : t.lists.openSidebar}
      className={cn("text-muted-foreground hover:text-foreground", className)}
    >
      {isMobile ? <Menu className="size-[18px]" /> : <PanelLeft />}
    </Button>
  );
}
