import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { ChevronLeft, ScanBarcode } from "lucide-react";
import { Button } from "@core/app/components/ui/button";
import { Input } from "@core/app/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@core/app/components/ui/select";
import { cn } from "@core/app/lib/utils";

type Person = Readonly<{ id: string; name: string }>;
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((word) => word.charAt(0)).join("").toUpperCase();

/** «Caja abierta», which leads to the register; nothing is said of its state while it is not known. */
export function RegisterLink({ state, href }: Readonly<{ state: "open" | "closed" | "unknown"; href: string }>) {
  const { t } = useTranslation();
  return <Button asChild variant="ghost" className="min-h-touch gap-2 text-[0.9375rem]"><Link to={href}>
    <span aria-hidden="true" className={cn("size-2 rounded-full", state === "open" ? "bg-[var(--success)]" : state === "closed" ? "bg-destructive" : "bg-muted-foreground")} />
    {t(`inStoreSale.register.state.${state}`)}</Link></Button>;
}

export function SellerSelect({ seller, sellers, invalid, disabled, onSeller }: Readonly<{
  seller: Person; sellers: readonly Person[]; invalid: boolean; disabled: boolean; onSeller: (id: string) => void;
}>) {
  const { t } = useTranslation();
  return <Select items={sellers.map((item) => ({ value: item.id, label: item.name }))} value={seller.id} disabled={disabled} onValueChange={(value) => { if (value) onSeller(String(value)); }}>
    <SelectTrigger aria-label={t("inStoreSale.seller.label")} aria-invalid={invalid || undefined}
      className={cn("min-h-touch w-auto max-w-full min-w-0 gap-2 bg-transparent px-2 text-[0.9375rem] hover:bg-muted disabled:bg-transparent", !invalid && "border-transparent")}>
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">{initials(seller.name)}</span>
      <span className="min-w-0 truncate"><span className="text-muted-foreground md:max-xl:sr-only">{t("inStoreSale.seller.label")}: </span><span className="font-medium">{seller.name}</span></span>
    </SelectTrigger>
    <SelectContent>{sellers.map((item) => <SelectItem key={item.id} value={item.id} className="min-h-touch">{item.name}</SelectItem>)}</SelectContent>
  </Select>;
}

/** The bar of the full screen: the way out, the search and, where there is room, the register and the seller. */
export function SaleTopBar({ home, back, search, branch, children }: Readonly<{
  home: string;
  /** While charging the way out is the sale; `null` in the sale. */
  back: Readonly<{ onBack: () => void; disabled: boolean }> | null;
  search: ReactNode;
  branch: ReactNode;
  children: ReactNode;
}>) {
  const { t } = useTranslation();
  return <header className="flex shrink-0 flex-wrap items-center gap-x-2 border-b bg-card px-2 text-card-foreground md:px-4">
    <div className="flex min-h-16 min-w-0 flex-1 items-center gap-2 md:gap-4">
      {back ? <Button type="button" variant="ghost" className="min-h-touch gap-2 text-[0.9375rem]" disabled={back.disabled} onClick={back.onBack}>
        <ChevronLeft aria-hidden="true" className="size-5" />{t("inStoreSale.charge.back")}</Button>
        : <Button asChild variant="ghost" className="min-h-touch min-w-touch gap-2 text-[0.9375rem]"><Link to={home}>
          <ChevronLeft aria-hidden="true" className="size-5" /><span className="max-md:sr-only">{t("inStoreSale.leave.exit")}</span></Link></Button>}
      {search}
    </div>
    {children}
    {branch && <div className="flex w-full pb-1 max-md:px-2 md:justify-end xl:w-auto xl:pb-0 empty:hidden">{branch}</div>}
  </header>;
}

export function SaleSearch({ inputRef, text, onText, onCode, onDown, phone }: Readonly<{
  phone: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  text: string;
  onText: (text: string) => void;
  /** Enter by hand looks the text up as a code, which covers slow readers and codes shorter than a burst. */
  onCode: (code: string) => void;
  /** ↓ goes to the products. */
  onDown: () => void;
}>) {
  const { t } = useTranslation();
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") { event.preventDefault(); onDown(); }
    if (event.key !== "Enter" || !text.trim()) return;
    event.preventDefault();
    onText("");
    onCode(text.trim());
  };
  return <div className="relative min-w-0 flex-1 md:max-w-120">
    <Input ref={inputRef} id="in-store-search" type="text" enterKeyHint="search" autoComplete="off" aria-label={t("inStoreSale.search.label")} placeholder={t(phone ? "inStoreSale.search.short" : "inStoreSale.search.label")}
      className="h-touch pr-12 placeholder:truncate focus-visible:border-primary" value={text} onChange={(event) => onText(event.target.value)} onKeyDown={onKeyDown} />
    <ScanBarcode aria-hidden="true" className="pointer-events-none absolute top-1/2 right-4 size-5 -translate-y-1/2 text-muted-foreground" />
  </div>;
}
