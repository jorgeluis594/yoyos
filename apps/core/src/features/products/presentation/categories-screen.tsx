import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useFetcher } from "react-router";
import type { TFunction } from "i18next";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { PageHeader } from "@core/app/components/ui/page-header";
import { TextLink } from "@core/app/components/ui/text-link";
import { categoryLimits, type CategoryWithCount } from "@core/src/features/products/domain/category";
import type { CategoryActionBody, CategoryActionResult } from "@core/src/features/products/presentation/category-schemas";

type Dialogs = Readonly<{ kind: "create" }> | Readonly<{ kind: "rename"; category: CategoryWithCount }> | Readonly<{ kind: "delete"; category: CategoryWithCount }>;
type Failure = Extract<CategoryActionResult, { ok: false }>;

/** The text under the field for a rejection the seller can fix; undefined for failures that are not about the name. */
function fieldMessage(t: TFunction, failure: Failure, typed: string): string | undefined {
  switch (failure.code) {
    case "INVALID_CATEGORY_NAME": return failure.reason === "REQUIRED" ? t("productCategories.nameRequired") : t("productCategories.nameTooLong", { max: failure.maxLength ?? categoryLimits.nameLength });
    case "CATEGORY_LIMIT_REACHED": return t("productCategories.companyLimitShort", { max: failure.maximum });
    case "CATEGORY_NAME_TAKEN": return t("productCategories.nameTaken", { name: failure.name ?? typed.trim() });
    case "NOT_SENT": return t("productCategories.notSent");
    default: return undefined;
  }
}

export function CategoriesScreen({ categories }: Readonly<{ categories: readonly CategoryWithCount[] }>) {
  const { t } = useTranslation();
  const fetcher = useFetcher<CategoryActionResult>();
  const [dialog, setDialog] = useState<Dialogs | null>(null);
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState<Readonly<{ text: string; tone: "info" | "warning" }> | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const busy = fetcher.state !== "idle";

  // Each answer is applied once, while rendering (the documented way to adjust state to a changed value without an effect).
  const [applied, setApplied] = useState<CategoryActionResult | undefined>(undefined);
  const result = fetcher.data;
  if (result && result !== applied) {
    setApplied(result);
    if (result.ok) {
      setDialog(null);
      setFailure(null);
      if (result.intent === "create") {
        setHighlighted(result.category.id);
        setNotice({ tone: "info", text: result.kind === "created" ? t("productCategories.created") : t("productCategories.existing", { name: result.category.name }) });
      } else if (result.intent === "rename") { setHighlighted(result.category.id); setNotice({ tone: "info", text: t("productCategories.renamed") }); }
      else { setHighlighted(null); setNotice({ tone: "info", text: t("productCategories.deleted") }); }
    } else if (result.code === "CATEGORY_NOT_FOUND") setDialog(null);
    else if (fieldMessage(t, result, name)) setFailure(result);
    else {
      // In doubt: the route reloads the list (shouldRevalidate); the seller is told to check it.
      setDialog(null);
      setNotice({ tone: "warning", text: t("productCategories.inDoubt") });
    }
  }

  const open = (next: Dialogs) => { setFailure(null); setName(next.kind === "rename" ? next.category.name : ""); setDialog(next); };
  const submit = (body: CategoryActionBody) => { setFailure(null); setNotice(null); fetcher.submit(body, { method: "post", encType: "application/json" }); };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (dialog?.kind === "create") submit({ intent: "create", name });
    else if (dialog?.kind === "rename") submit({ intent: "rename", categoryId: dialog.category.id, name });
  };
  const message = failure ? fieldMessage(t, failure, name) : undefined;
  const retry = failure?.code === "NOT_SENT";

  return <section>
    <nav aria-label={t("productCategories.screenTitle")} className="mb-2 text-sm text-muted-foreground">
      <TextLink asChild><Link to=".." relative="path">{t("productCategories.breadcrumbProducts")}</Link></TextLink> › <span aria-current="page">{t("productCategories.screenTitle")}</span>
    </nav>
    <PageHeader>
      <PageHeader.Heading>
        <PageHeader.Title>{t("productCategories.screenTitle")}<PageHeader.Count>{categories.length}</PageHeader.Count></PageHeader.Title>
      </PageHeader.Heading>
      <PageHeader.Actions><Button onClick={() => open({ kind: "create" })}>{t("productCategories.newCategory")}</Button></PageHeader.Actions>
    </PageHeader>
    {notice && <p role="status" className={`mt-4 text-sm ${notice.tone === "warning" ? "text-destructive" : "text-muted-foreground"}`}>{notice.text}</p>}
    {categories.length === 0
      ? <p className="mt-6 text-sm text-muted-foreground">{t("productCategories.empty")}</p>
      : <ul className="mt-6 divide-y rounded-[var(--radius-control)] border">
        {categories.map((category) => <li key={category.id} data-highlighted={highlighted === category.id || undefined}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 data-[highlighted]:bg-accent">
          <div className="min-w-0 flex-1">
            <p className="break-words font-medium">{category.name}</p>
            <p className="text-sm text-muted-foreground">{category.productCount === 0 ? t("productCategories.noProducts")
              : <TextLink asChild><Link to={{ pathname: "..", search: `?category=${category.id}` }} relative="path">{t("productCategories.productCount", { count: category.productCount })}</Link></TextLink>}</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" aria-label={t("productCategories.renameLabel", { name: category.name })} onClick={() => open({ kind: "rename", category })}>{t("productCategories.rename")}</Button>
            <Button variant="destructive" size="sm" aria-label={t("productCategories.deleteLabel", { name: category.name })} onClick={() => open({ kind: "delete", category })}>{t("productCategories.delete")}</Button>
          </div>
        </li>)}
      </ul>}

    <Dialog open={dialog?.kind === "create" || dialog?.kind === "rename"} onOpenChange={(next) => { if (!next && !busy) setDialog(null); }}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <form onSubmit={onSubmit} noValidate>
          <DialogHeader><DialogTitle>{dialog?.kind === "rename" ? t("productCategories.rename") : t("productCategories.newCategory")}</DialogTitle></DialogHeader>
          <Field className="my-4" data-invalid={Boolean(message)}>
            <FieldLabel htmlFor="category-name">{t("productCategories.nameLabel")}</FieldLabel>
            <Input id="category-name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" autoFocus
              aria-invalid={Boolean(message) && !retry} aria-describedby={message ? "category-name-error" : undefined} />
            {message && <FieldError id="category-name-error">{message}</FieldError>}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setDialog(null)}>{t("productCategories.cancel")}</Button>
            <Button type="submit" disabled={busy}>{retry ? t("productCategories.retry") : t("productCategories.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog open={dialog?.kind === "delete"} onOpenChange={(next) => { if (!next && !busy) setDialog(null); }}>
      <DialogContent className="sm:max-w-md">
        {dialog?.kind === "delete" && <>
          <DialogHeader>
            <DialogTitle>{t("productCategories.deleteTitle", { name: dialog.category.name })}</DialogTitle>
            <DialogDescription>{dialog.category.productCount === 0 ? t("productCategories.deleteBodyEmpty") : t("productCategories.deleteBody", { count: dialog.category.productCount })}</DialogDescription>
          </DialogHeader>
          {failure?.code === "NOT_SENT" && <FieldError>{t("productCategories.notSent")}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setDialog(null)}>{t("productCategories.deleteKeep")}</Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => submit({ intent: "delete", categoryId: dialog.category.id })}>{failure?.code === "NOT_SENT" ? t("productCategories.retry") : t("productCategories.deleteConfirm")}</Button>
          </DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
  </section>;
}
