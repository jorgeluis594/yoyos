import { useState } from "react";
import { Dialog } from "radix-ui";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { cn } from "@core/app/lib/utils";
import { Button } from "@core/app/components/ui/button";
import { SelectPortalContainer } from "@core/app/components/ui/select";

export const Sheet = Dialog.Root;
export const SheetTrigger = Dialog.Trigger;
export const SheetClose = Dialog.Close;

const sides = {
  right: "inset-y-0 right-0 h-full max-w-sm border-l data-[state=open]:slide-in-from-right-10",
  bottom: "inset-x-0 bottom-0 max-h-[90dvh] rounded-t-lg border-t data-[state=open]:slide-in-from-bottom-10",
};

/** `container` portals the sheet inside a themed subtree instead of `body`, so it inherits that subtree's tokens. */
export function SheetContent({ title, description, container, side = "right", children, ...props }: { title: string; description: string; container?: HTMLElement | null; side?: keyof typeof sides; children: React.ReactNode }
  & Pick<React.ComponentProps<typeof Dialog.Content>, "onOpenAutoFocus" | "onCloseAutoFocus">) {
  const { t } = useTranslation();
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  return <Dialog.Portal container={container}>
    <Dialog.Overlay className="fixed inset-0 z-50 bg-foreground/20 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
    <Dialog.Content ref={setContent} className={cn("fixed z-50 flex w-full flex-col bg-background text-foreground shadow-lg outline-none data-[state=open]:animate-in", sides[side])} {...props} {...(description ? {} : { "aria-describedby": undefined })}>
      <header className={cn("flex justify-between gap-4 border-b", side === "bottom" ? "shrink-0 items-center py-2 pr-2 pl-4" : "items-start p-5")}>
        <div className="flex flex-col gap-1"><Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>{description && <Dialog.Description className="text-sm text-muted-foreground">{description}</Dialog.Description>}</div>
        <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label={t("common.close")}><X aria-hidden="true" /></Button></Dialog.Close>
      </header>
      <SelectPortalContainer.Provider value={content}>{children}</SelectPortalContainer.Provider>
    </Dialog.Content>
  </Dialog.Portal>;
}
