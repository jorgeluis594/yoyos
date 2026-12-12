import type { TFunction } from "i18next";
import type { EditorRow } from "@shared/product-variants";
import type { RowView } from "@core/src/features/products/presentation/product-editor-model";

/** What the panel of «Precio y stock» edits: every selectable variant, one opened row, or the ticked rows. */
export type Selection = Readonly<{ kind: "all" } | { kind: "one"; ref: string } | { kind: "ticked"; refs: readonly string[] }>;
export const allSelection: Selection = { kind: "all" };

/** A row that «All» covers and that can be ticked: not marked for removal and active. */
export const isSelectable = (view: RowView): boolean => view.removal === null && view.row.status === "active";

/** The rows the panel edits. An opened row is edited alone even when inactive; «All» and ticks cover only selectable rows. */
export function panelTargets(views: readonly RowView[], selection: Selection): readonly RowView[] {
  if (selection.kind === "one") return views.filter((view) => view.row.ref === selection.ref && view.removal === null);
  const selectable = views.filter(isSelectable);
  return selection.kind === "all" ? selectable : selectable.filter((view) => selection.refs.includes(view.row.ref));
}

/** Ticking or unticking one row: no ticks left goes back to «All». */
export function toggleTick(selection: Selection, ref: string, checked: boolean): Selection {
  const ticked = selection.kind === "ticked" ? selection.refs : [];
  const refs = checked ? [...ticked.filter((candidate) => candidate !== ref), ref] : ticked.filter((candidate) => candidate !== ref);
  return refs.length === 0 ? allSelection : { kind: "ticked", refs };
}

/** A stable key of the selection: the panel starts over (notes, typed values) when it changes. */
export const selectionKey = (selection: Selection): string =>
  selection.kind === "all" ? "all" : selection.kind === "one" ? `one:${selection.ref}` : `ticked:${selection.refs.join(",")}`;

export type PanelValue = number | string | null;
export type ValueGroup = Readonly<{ value: PanelValue; labels: readonly string[] }>;

/** The values a field holds in the targets, grouped in order of first appearance. One group means the field shows that value. */
export function groupValues(targets: readonly RowView[], read: (row: EditorRow) => PanelValue): readonly ValueGroup[] {
  const groups = new Map<PanelValue, string[]>();
  for (const view of targets) {
    const value = read(view.row);
    groups.set(value, [...groups.get(value) ?? [], view.label]);
  }
  return [...groups].map(([value, labels]) => ({ value, labels }));
}

const join = (language: string, parts: readonly string[]) => new Intl.ListFormat(language, { style: "long", type: "conjunction" }).format(parts);
/** From this many variants on, values are counted instead of named. */
const namedLimit = 4;
const maxGroups = 3;

/** «13 en Crudo · 0 en Negro» under a field whose values differ; from 4 variants, «S/ 29.00 en 4 variantes · S/ 31.00 en 2 variantes». */
export function valuesText(t: TFunction, groups: readonly ValueGroup[], format: (value: PanelValue) => string): string {
  const total = groups.reduce((sum, group) => sum + group.labels.length, 0);
  if (total < namedLimit) return groups.flatMap((group) => group.labels.map((label) => t("productEditor.panel.valueIn", { value: format(group.value), label }))).join(" · ");
  const shown = groups.slice(0, maxGroups).map((group) => t("productEditor.panel.valueInMany", { value: format(group.value), count: group.labels.length }));
  return [...shown, ...groups.length > maxGroups ? [t("productEditor.panel.otherValues")] : []].join(" · ");
}

/** «Reemplaza S/ 29.00 en Negro y S/ 31.00 en Verde.», counted from 4 variants on like `valuesText`. */
export function replacesText(t: TFunction, language: string, groups: readonly ValueGroup[], format: (value: PanelValue) => string): string {
  const total = groups.reduce((sum, group) => sum + group.labels.length, 0);
  const parts = total < namedLimit
    ? groups.flatMap((group) => group.labels.map((label) => t("productEditor.panel.valueIn", { value: format(group.value), label })))
    : groups.map((group) => t("productEditor.panel.valueInMany", { value: format(group.value), count: group.labels.length }));
  return t("productEditor.panel.replaces", { values: join(language, parts) });
}

/** The panel title of ticked rows: «Negro y Verde», «S / Rojo, M / Rojo y L / Rojo»; from 4 on, «4 variantes». */
export function tickedTitle(t: TFunction, language: string, labels: readonly string[]): string {
  return labels.length < namedLimit ? join(language, labels) : t("productEditor.panel.variantCount", { count: labels.length });
}

/** How the chosen photos of several variants stand: the same, some without one, or different. */
export function photoNote(t: TFunction, language: string, targets: readonly RowView[]): string {
  const ids = new Set(targets.map((view) => view.row.photoId));
  if (ids.size === 1) return t("productEditor.panel.photoSame", { count: targets.length });
  const withPhoto = targets.filter((view) => view.row.photoId !== null);
  if (ids.size > 2 || withPhoto.length === targets.length) return t("productEditor.panel.photoDifferent");
  const rest = targets.length - withPhoto.length;
  const named = targets.length < namedLimit ? join(language, withPhoto.map((view) => view.label)) : String(withPhoto.length);
  return `${t("productEditor.panel.photoSome", { count: withPhoto.length, labels: named })}; ${t("productEditor.panel.photoRest", { count: rest })}`;
}

/** The selection as the rows stand now: an opened row that was removed, or ticks that are no longer selectable, fall back to «All». */
export function currentSelection(views: readonly RowView[], selection: Selection): Selection {
  if (selection.kind === "one") return views.some((view) => view.row.ref === selection.ref && view.removal === null) ? selection : allSelection;
  if (selection.kind === "all") return selection;
  const selectable = new Set(views.filter(isSelectable).map((view) => view.row.ref));
  const refs = selection.refs.filter((ref) => selectable.has(ref));
  return refs.length === 0 ? allSelection : refs.length === selection.refs.length ? selection : { kind: "ticked", refs };
}
