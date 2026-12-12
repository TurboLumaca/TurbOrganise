"use client";

import * as React from "react";
import { Command as CommandPrimitive } from "cmdk";
import { Search } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./dialog";

function Command({ className, ...props }: React.ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      className={`flex h-full w-full flex-col overflow-hidden text-app-text [&_[cmdk-group-heading]]:jv-label [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:text-app-text3 ${className || ""}`}
      {...props}
    />
  );
}

function CommandDialog({
  open,
  onOpenChange,
  children,
  filter,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
  filter?: (value: string, search: string) => number;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="neu-anim-content neu-panel overflow-hidden p-0 sm:max-w-lg" showClose={false}>
        <DialogTitle className="sr-only">Ricerca</DialogTitle>
        <DialogDescription className="sr-only">Cerca pagine e apri le viste dell&apos;app</DialogDescription>
        <Command className="[&_[cmdk-input-wrapper]_svg]:size-5" filter={filter}>{children}</Command>
      </DialogContent>
    </Dialog>
  );
}

function CommandInput({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Input>) {
  return (
    <div className="flex items-center gap-2 px-4 py-3.5" cmdk-input-wrapper="">
      <Search className="size-4 shrink-0 text-app-text3" aria-hidden />
      <CommandPrimitive.Input
        className={`neu-inset-sm flex h-9 w-full rounded-full px-4 text-sm outline-none placeholder:text-app-text3 disabled:cursor-not-allowed disabled:opacity-45 ${className || ""}`}
        {...props}
      />
    </div>
  );
}

function CommandList({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      className={`max-h-80 overflow-y-auto overflow-x-hidden px-2 pb-2 scroll-py-2 ${className || ""}`}
      {...props}
    />
  );
}

function CommandEmpty(props: React.ComponentProps<typeof CommandPrimitive.Empty>) {
  return (
    <CommandPrimitive.Empty
      className="py-8 text-center text-sm text-app-text3"
      {...props}
    />
  );
}

function CommandGroup({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      className={`overflow-hidden py-1 text-app-text ${className || ""}`}
      {...props}
    />
  );
}

function CommandSeparator({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Separator>) {
  return (
    <CommandPrimitive.Separator className={`mx-2 my-1 h-px bg-app-border ${className || ""}`} {...props} />
  );
}

function CommandItem({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Item>) {
  return (
    <CommandPrimitive.Item
      className={`neu-menu-item relative flex cursor-pointer select-none items-center gap-2 rounded-lg px-3 py-2 text-sm outline-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-app-text3 ${className || ""}`}
      {...props}
    />
  );
}

const CommandShortcut = ({ className, ...props }: React.ComponentProps<"span">) => (
  <span
    className={`neu-badge ml-auto tracking-wide jv-num ${className || ""}`}
    {...props}
  />
);

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandSeparator,
  CommandItem,
  CommandShortcut,
};
