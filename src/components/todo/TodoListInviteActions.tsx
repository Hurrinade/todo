import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { Check, Link2 } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useT } from "@/hooks";
import { useNetworkStore, useTodoErrorStore } from "@/stores";
import type { TodoListSummary } from "@/types";

export function TodoListInviteActions({ list }: { list: TodoListSummary }) {
  const isOnline = useNetworkStore((state) => state.isOnline);
  const clearError = useTodoErrorStore((state) => state.clearErrorMessage);
  const showError = useTodoErrorStore((state) => state.setUnknownErrorMessage);
  const t = useT();
  const [status, setStatus] = useState<"idle" | "creating" | "copied">("idle");
  const [manualLink, setManualLink] = useState("");
  const createInvite = useMutation(api.mutations.todoInvites.create);

  useEffect(() => {
    if (status !== "copied") {
      return;
    }
    const timeout = window.setTimeout(() => {
      setStatus("idle");
    }, 2000);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [status]);

  const handleGenerateInvite = async () => {
    clearError();
    setStatus("creating");
    try {
      const invite = await createInvite({ listId: list._id });
      const link = new URL(`/invite/${invite.token}`, window.location.origin)
        .href;
      try {
        await navigator.clipboard.writeText(link);
        setStatus("copied");
      } catch {
        setManualLink(link);
        setStatus("idle");
      }
    } catch (error) {
      showError(error);
      setStatus("idle");
    }
  };

  const label =
    status === "creating"
      ? t.lists.generatingInvite
      : status === "copied"
        ? t.lists.inviteCopied
        : t.lists.copyInvite;

  return (
    <Popover
      open={Boolean(manualLink)}
      onOpenChange={(open) => {
        if (!open) {
          setManualLink("");
        }
      }}
    >
      <Tooltip>
        <PopoverAnchor asChild>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-mobile"
              disabled={!isOnline || status === "creating"}
              onClick={() => void handleGenerateInvite()}
              aria-label={label}
              className="shrink-0 text-foreground/85"
            >
              {status === "copied" ? (
                <Check className="size-4 text-success" />
              ) : (
                <Link2 className="size-[18px]" />
              )}
              <span className="sr-only" role="status">
                {label}
              </span>
            </Button>
          </TooltipTrigger>
        </PopoverAnchor>
        <TooltipContent sideOffset={8}>{label}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="max-w-[calc(100vw-2rem)]">
        <label htmlFor="manual-invite-link">{t.lists.copyInviteManually}</label>
        <Input
          id="manual-invite-link"
          readOnly
          value={manualLink}
          onFocus={(event) => {
            event.target.select();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
