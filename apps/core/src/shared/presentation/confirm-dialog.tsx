import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";

export function ConfirmDialog({ title, description, confirm, cancel, onConfirm, onCancel }: Readonly<{
  title: string; description: string; confirm: string; cancel: string; onConfirm: () => void; onCancel: () => void;
}>) {
  return <Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>{cancel}</Button>
        <Button type="button" onClick={onConfirm}>{confirm}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
