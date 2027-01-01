import { api } from "@convex/_generated/api";
import { isClientId } from "@convex/shared/clientId";
import { useMutation } from "convex/react";
import { Link2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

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
  const [isCreating, setIsCreating] = useState(false);
  const [manualLink, setManualLink] = useState("");
  const createInvite = useMutation(api.mutations.todoInvites.create);

  const handleGenerateInvite = async () => {
    clearError();
    setIsCreating(true);
    try {
      const invite = await createInvite({ listId: list._id });
      const link = new URL(`/invite/${invite.token}`, window.location.origin)
        .href;
      try {
        await navigator.clipboard.writeText(link);
        toast.success(t.lists.inviteCopied);
      } catch {
        setManualLink(link);
      }
    } catch (error) {
      showError(error);
    } finally {
      setIsCreating(false);
    }
  };

  const label = isCreating ? t.lists.generatingInvite : t.lists.copyInvite;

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
              disabled={!isOnline || isClientId(list._id) || isCreating}
              onClick={() => void handleGenerateInvite()}
              aria-label={label}
              className="shrink-0 text-foreground/85"
            >
              <Link2 className="size-[18px]" />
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
