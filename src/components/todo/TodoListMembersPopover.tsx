import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { isClientId } from "@convex/shared/clientId";
import { Users } from "lucide-react";
import { useQuery } from "convex/react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useT } from "@/hooks";
import type { TodoListMember } from "@/types";

type TodoListMembersPopoverProps = {
  listId: Id<"todoLists">;
  memberCount: number;
  showLabel?: boolean;
};

export function TodoListMembersPopover({
  listId,
  memberCount,
  showLabel,
}: TodoListMembersPopoverProps) {
  const [open, setOpen] = useState(false);
  const t = useT();
  const members = useQuery(
    api.queries.todoLists.members,
    open ? { listId } : "skip",
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="mobile"
          type="button"
          // The server does not know a list made offline yet.
          disabled={isClientId(listId)}
          className={
            showLabel
              ? "w-full justify-start"
              : "gap-1 px-2 text-xs text-muted-foreground"
          }
          aria-label={t.lists.showMembers(memberCount)}
        >
          <Users />
          <span>
            {showLabel ? t.lists.showMembers(memberCount) : memberCount}
          </span>
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={10}
        className="max-h-80 w-60 max-w-[calc(100vw-2rem)] overflow-y-auto p-0"
      >
        {members === undefined ? (
          <div className="px-4 py-4 text-sm text-muted-foreground">
            {t.lists.loadingMembers}
          </div>
        ) : members.length === 0 ? (
          <div className="px-4 py-4 text-sm text-muted-foreground">
            {t.lists.noMembers}
          </div>
        ) : (
          <div className="flex flex-col gap-1 px-3 py-3">
            {members.map((member) => (
              <div key={member.userId} className="rounded-2xl px-3">
                <p className="wrap-anywhere text-sm font-medium text-foreground">
                  {formatMemberName(member)}
                </p>
              </div>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function formatMemberName(member: TodoListMember) {
  const fullName = [member.firstName, member.lastName]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(" ");

  return fullName || member.firstName || member.lastName || "-";
}
