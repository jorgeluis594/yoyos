// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { chooseChannel, chooseContentType, emptyDraft, type SocialPublicationDraft } from "@core/src/features/social-publications/presentation/social-publication-draft";
import { SocialPublicationForm } from "@core/src/features/social-publications/presentation/social-publication-form";
import type { SocialPublicationOutcome } from "@core/src/features/social-publications/presentation/social-publication-outcome";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const publicationId = id(900);
const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
const now = { day: "2026-12-01", time: "09:15" };
const hrefs = { list: "/list", publication: (publication: string) => `/publications/${publication}` };
const named = (count: number) => Array.from({ length: count }, (_, index) => ({ id: id(index + 1), name: `Producto ${String(index + 1).padStart(2, "0")}` }));

type Props = Partial<Parameters<typeof SocialPublicationForm>[0]>;

describe("SocialPublicationForm", () => {
  let root: Root | undefined;
  let router: ReturnType<typeof createMemoryRouter>;
  let catalog: { id: string; name: string }[];

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    catalog = named(5);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      items: catalog.map((product) => ({ ...product, hidden: false, variantCount: 1, activeVariantCount: 1, minSalePrice: null, hasDifferentPrices: false, totalStock: 1 })),
      page: 1, pageSize: 20, total: catalog.length }), { status: 200 })));
  });
  afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; vi.unstubAllGlobals(); });

  async function mount(props: Props = {}) {
    const form = (current: Props) => <I18nextProvider i18n={i18n}>
      <SocialPublicationForm mode="create" publicationId={publicationId} initial={emptyDraft(now)} today={now.day} busy={null} outcome={null} hrefs={hrefs}
        onSubmit={vi.fn()} {...current} /></I18nextProvider>;
    router = createMemoryRouter([{ path: "/form", element: form(props) }, { path: "/list", element: <p>La lista</p> }], { initialEntries: ["/form"] });
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(<RouterProvider router={router} />));
  }
  const text = () => (document.body.textContent ?? "").replace(/\s/g, " ");
  const radio = (name: string) => [...document.querySelectorAll<HTMLElement>("[role=radio]")].find((candidate) => candidate.textContent?.trim() === name)!;
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent?.trim()) === name);
  const field = (label: string) => {
    const found = [...document.querySelectorAll("label")].find((candidate) => candidate.textContent?.trim() === label);
    return found ? document.getElementById(found.getAttribute("for")!) as HTMLInputElement : null;
  };
  const click = (element: Element | undefined | null) => act(async () => { (element as HTMLElement).click(); });
  const type = (input: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const leave = (input: HTMLInputElement) => act(async () => { input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); input.dispatchEvent(new FocusEvent("blur")); });
  const chips = () => [...document.querySelectorAll("button")].filter((candidate) => candidate.getAttribute("aria-label")?.startsWith("Quitar "));
  const drafted = (build: (draft: SocialPublicationDraft) => SocialPublicationDraft) => build(emptyDraft(now));

  test("choosing WhatsApp shows Estado selected, only Vistas among the metrics and no duration", async () => {
    await mount();
    expect(document.body.textContent).not.toContain("Tipo");
    await click(radio("WhatsApp"));
    expect(radio("Estado").getAttribute("aria-checked")).toBe("true");
    expect(field("Vistas")).not.toBeNull();
    expect(field("Guardados")).toBeNull();
    expect(field("Compartidos")).toBeNull();
    expect(field("Horas")).toBeNull();
    expect(text()).not.toContain("Un reel es Video");
  });

  test("shows the network options with a check mark on the chosen one and the hint under the type", async () => {
    await mount();
    expect([...document.querySelectorAll("[role=radiogroup]")].map((group) => group.getAttribute("aria-label"))).toEqual(["Red"]);
    expect([...document.querySelectorAll("[role=radio]")].map((candidate) => candidate.textContent?.trim())).toEqual(["TikTok", "Instagram", "WhatsApp", "Facebook"]);
    await click(radio("TikTok"));
    expect([...document.querySelectorAll("[role=radio]")].map((candidate) => candidate.textContent?.trim()).slice(4)).toEqual(["Live", "Video", "Foto"]);
    expect(text()).toContain("Un reel es Video. Un carrusel es Foto.");
    expect(radio("TikTok").querySelector("svg[data-check]")).not.toBeNull();
  });

  test("labels the time Hora de inicio for a live and Hora otherwise", async () => {
    await mount({ initial: drafted((draft) => chooseContentType(chooseChannel(draft, "tiktok"), "live")) });
    expect(field("Hora de inicio")).not.toBeNull();
    expect(text()).toContain("Hora de Perú. La hora en que empezó el live, no en la que terminó.");
    expect(field("Hora")).toBeNull();
    await click(radio("Video"));
    expect(field("Hora")).not.toBeNull();
    expect(field("Hora de inicio")).toBeNull();
    expect(text()).toContain("Hora de Perú.");
    expect(field("Horas")).toBeNull();
  });

  test("starts with the default day and a 24-hour time field", async () => {
    await mount();
    expect(field("Fecha")?.value).toBe("2026-12-01");
    expect(field("Fecha")?.type).toBe("date");
    expect(field("Hora")?.value).toBe("09:15");
    expect(field("Hora")?.type).toBe("text");
  });

  test("moves between networks with the arrow keys", async () => {
    await mount();
    await act(async () => radio("TikTok").focus());
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      radio("TikTok").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.activeElement).toBe(radio("Instagram"));
    expect(radio("Instagram").getAttribute("aria-checked")).toBe("true");
  });

  test("keeps 35 saves when switching Instagram Video to Facebook and back", async () => {
    await mount({ initial: drafted((draft) => chooseContentType(chooseChannel(draft, "instagram"), "video")) });
    await type(field("Guardados")!, "35");
    await click(radio("Facebook"));
    expect(field("Guardados")).toBeNull();
    await click(radio("Instagram"));
    expect(field("Guardados")?.value).toBe("35");
  });

  test("shows 8 chips and Ver los 23 productos with 23 products, and Ver menos expands and collapses", async () => {
    await mount({ initial: { ...emptyDraft(now), products: named(23) } });
    expect(chips()).toHaveLength(8);
    expect(button("Ver los 23 productos")).toBeDefined();
    await click(button("Ver los 23 productos"));
    expect(chips()).toHaveLength(23);
    expect(button("Ver los 23 productos")).toBeUndefined();
    expect(button("Ver menos")).toBeDefined();
    await click(button("Ver menos"));
    expect(chips()).toHaveLength(8);
    expect(button("Ver los 23 productos")).toBeDefined();
    expect(button("Ver menos")).toBeUndefined();
  });

  test("shows 8 chips and Ver los 9 productos with 9 products, and 8 products need no button", async () => {
    await mount({ initial: { ...emptyDraft(now), products: named(9) } });
    expect(chips()).toHaveLength(8);
    await click(button("Ver los 9 productos"));
    expect(chips()).toHaveLength(9);
    expect(button("Ver menos")).toBeDefined();
    act(() => root!.unmount()); root = undefined; document.body.innerHTML = "";
    await mount({ initial: { ...emptyDraft(now), products: named(8) } });
    expect(chips()).toHaveLength(8);
    expect(button("Ver los 8 productos")).toBeUndefined();
    expect(button("Ver menos")).toBeUndefined();
  });

  test("shows the chips alphabetically and removes one with its button", async () => {
    await mount({ initial: { ...emptyDraft(now), products: [{ id: id(1), name: "Polo" }, { id: id(2), name: "Casaca Denver" }] } });
    expect(chips().map((chip) => chip.getAttribute("aria-label"))).toEqual(["Quitar Casaca Denver", "Quitar Polo"]);
    await click(button("Quitar Polo"));
    expect(chips().map((chip) => chip.getAttribute("aria-label"))).toEqual(["Quitar Casaca Denver"]);
  });

  test("unticking in the picker removes the chip", async () => {
    await mount({ initial: { ...emptyDraft(now), products: named(1) } });
    expect(chips()).toHaveLength(1);
    await click(button("Agregar productos"));
    expect(document.querySelectorAll("[role=checkbox]")).toHaveLength(5);
    expect(document.querySelector("[role=checkbox]")?.getAttribute("aria-checked")).toBe("true");
    await click(document.querySelector("[role=checkbox]"));
    expect(chips()).toHaveLength(0);
    await click(document.querySelectorAll("[role=checkbox]")[2]);
    expect(chips().map((chip) => chip.getAttribute("aria-label"))).toEqual(["Quitar Producto 03"]);
  });

  test("reopening the picker shows the three chosen products ticked and Listo · 3 elegidos", async () => {
    await mount({ initial: { ...emptyDraft(now), products: named(3) } });
    await click(button("Agregar productos"));
    expect([...document.querySelectorAll("[role=checkbox]")].map((box) => box.getAttribute("aria-checked"))).toEqual(["true", "true", "true", "false", "false"]);
    expect(button("Listo · 3 elegidos")).toBeDefined();
    await click(button("Listo · 3 elegidos"));
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(chips()).toHaveLength(3);
  });

  test("rewrites 90 in Minutos as 1 h 30 min when leaving the field", async () => {
    await mount({ initial: drafted((draft) => chooseContentType(chooseChannel(draft, "tiktok"), "live")) });
    await type(field("Minutos")!, "90");
    await leave(field("Minutos")!);
    expect(field("Horas")?.value).toBe("1");
    expect(field("Minutos")?.value).toBe("30");
  });

  test("shows the message under the field and does not send when something is wrong", async () => {
    const onSubmit = vi.fn();
    await mount({ onSubmit });
    await click(button("Registrar publicación"));
    expect(text()).toContain("Elige la red.");
    expect(onSubmit).not.toHaveBeenCalled();
    await click(radio("TikTok"));
    await click(button("Registrar publicación"));
    expect(text()).toContain("Elige el tipo.");
    await click(radio("Live"));
    await type(field("Horas")!, "1,5");
    await type(field("Vistas")!, "1.2k");
    await click(button("Registrar publicación"));
    expect(text()).toContain("Ingresa horas y minutos enteros.");
    expect(text()).toContain("Escribe el número completo, solo con cifras. Ej.: 1200.");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(field("Horas")?.getAttribute("aria-invalid")).toBe("true");
  });

  test("sends the built request with the publication id", async () => {
    const onSubmit = vi.fn();
    await mount({ onSubmit });
    await click(radio("WhatsApp"));
    await type(field("Vistas")!, "1 200");
    await click(button("Registrar publicación"));
    expect(onSubmit).toHaveBeenCalledWith({
      id: publicationId, channel: "whatsapp", contentType: "story", startedOn: "2026-12-01", startedTime: "09:15", durationMinutes: null,
      viewCount: 1200, saveCount: null, shareCount: null, productIds: [],
    });
  });

  const failedSave = async () => { await click(button("Registrar publicación")); };
  const submitWithEnter = () => act(async () => { document.querySelector("form")!.requestSubmit(); });

  test("clears Indica la fecha y la hora once Hora is corrected after a failed save", async () => {
    await mount({ initial: drafted((draft) => chooseChannel(draft, "whatsapp")) });
    await type(field("Hora")!, "25:00");
    await failedSave();
    expect(text()).toContain("Indica la fecha y la hora.");
    expect(field("Hora")?.getAttribute("aria-invalid")).toBe("true");
    await type(field("Hora")!, "20:00");
    expect(text()).not.toContain("Indica la fecha y la hora.");
    expect(field("Hora")?.getAttribute("aria-invalid")).toBeNull();
  });

  test("clears the date and time message when leaving Hora rewrites 2000 as 20:00 after a failed save", async () => {
    await mount({ initial: drafted((draft) => chooseChannel(draft, "whatsapp")) });
    await type(field("Hora")!, "25:00");
    await failedSave();
    await type(field("Hora")!, "2000");
    expect(text()).toContain("Indica la fecha y la hora.");
    await leave(field("Hora")!);
    expect(field("Hora")?.value).toBe("20:00");
    expect(text()).not.toContain("Indica la fecha y la hora.");
  });

  test("clears the duration message once Minutos is corrected after a failed save", async () => {
    await mount({ initial: drafted((draft) => chooseContentType(chooseChannel(draft, "tiktok"), "live")) });
    await type(field("Horas")!, "0");
    await type(field("Minutos")!, "0");
    await failedSave();
    expect(text()).toContain("La duración va de 1 minuto a 24 horas.");
    await type(field("Minutos")!, "30");
    expect(text()).not.toContain("La duración va de 1 minuto a 24 horas.");
    expect(field("Minutos")?.getAttribute("aria-invalid")).toBeNull();
  });

  test("pressing Enter with 2000 in Hora sends 20:00", async () => {
    const onSubmit = vi.fn();
    await mount({ onSubmit, initial: drafted((draft) => chooseChannel(draft, "whatsapp")) });
    await type(field("Hora")!, "2000");
    await submitWithEnter();
    expect(text()).not.toContain("Indica la fecha y la hora.");
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ startedTime: "20:00" }));
    expect(field("Hora")?.value).toBe("20:00");
  });

  test("pressing Enter with 90 in Minutos sends 90 minutes and shows 1 h 30 min", async () => {
    const onSubmit = vi.fn();
    await mount({ onSubmit, initial: drafted((draft) => chooseContentType(chooseChannel(draft, "tiktok"), "live")) });
    await type(field("Minutos")!, "90");
    await submitWithEnter();
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ durationMinutes: 90 }));
    expect(field("Horas")?.value).toBe("1");
    expect(field("Minutos")?.value).toBe("30");
  });

  test("keeps a really invalid time as typed when pressing Enter", async () => {
    const onSubmit = vi.fn();
    await mount({ onSubmit, initial: drafted((draft) => chooseChannel(draft, "whatsapp")) });
    await type(field("Hora")!, "2500");
    await submitWithEnter();
    expect(field("Hora")?.value).toBe("2500");
    expect(text()).toContain("Indica la fecha y la hora.");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test("shows the future start message under the time field", async () => {
    const outcome: SocialPublicationOutcome = { kind: "notice", messageKey: "form.futureStart", target: "start" };
    await mount({ outcome });
    const time = field("Hora")!;
    const message = [...document.querySelectorAll("[role=alert]")].find((alert) => alert.textContent === "Esa hora todavía no llega. Solo se registra lo que ya publicaste.");
    expect(message).toBeDefined();
    expect(time.getAttribute("aria-describedby")).toContain(message!.id);
    expect(message!.parentElement!.contains(time)).toBe(true);
    expect(message!.parentElement!.contains(field("Fecha"))).toBe(false);
    expect(time.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(time);
  });

  test("tells the route when the seller changes the start, and not when the start is left alone", async () => {
    const onStartChange = vi.fn();
    await mount({ onStartChange });
    await type(field("Hora")!, field("Hora")!.value);
    expect(onStartChange).not.toHaveBeenCalled();
    await type(field("Hora")!, "08:00");
    expect(onStartChange).toHaveBeenCalledTimes(1);
  });

  test("shows a notice above the actions with its link, announced", async () => {
    const outcome: SocialPublicationOutcome = { kind: "notice", messageKey: "outcome.alreadyExists", target: "form", link: { kind: "view-publication", publicationId, labelKey: "outcome.viewPublication" } };
    await mount({ outcome });
    const alert = [...document.querySelectorAll("[role=alert]")].find((candidate) => candidate.textContent?.includes("Esta publicación ya se registró."))!;
    expect(alert).toBeDefined();
    const link = alert.parentElement!.querySelector("a")!;
    expect(link.textContent).toBe("Ver publicación");
    expect(link.getAttribute("href")).toBe(`/publications/${publicationId}`);
  });

  test("while saving, every action is disabled and the pressed one reads Registrando…, Guardando… or Eliminando…", async () => {
    const edit = { ...emptyDraft(now), products: named(1) };
    await mount({ busy: "saving" });
    expect(button("Registrando…")?.disabled).toBe(true);
    expect(button("Cancelar")?.disabled).toBe(true);
    expect(button("Agregar productos")?.disabled).toBe(true);
    act(() => root!.unmount()); root = undefined; document.body.innerHTML = "";
    await mount({ mode: "edit", initial: edit, busy: "saving", onDelete: vi.fn() });
    expect(button("Guardando…")?.disabled).toBe(true);
    expect(button("Eliminar publicación")?.disabled).toBe(true);
    act(() => root!.unmount()); root = undefined; document.body.innerHTML = "";
    await mount({ mode: "edit", initial: edit, busy: "deleting", onDelete: vi.fn() });
    expect(button("Eliminando…")?.disabled).toBe(true);
    expect(button("Guardar cambios")?.disabled).toBe(true);
    expect(button("Cancelar")?.disabled).toBe(true);
  });

  test("leaving the form with changes asks ¿Descartar cambios? and Seguir editando keeps every value", async () => {
    await mount();
    await click(radio("TikTok"));
    await click(radio("Live"));
    await type(field("Vistas")!, "1200");
    await click(button("Cancelar"));
    expect(text()).toContain("¿Descartar cambios?");
    expect(text()).toContain("Se perderán los cambios que no guardaste.");
    expect(router.state.location.pathname).toBe("/form");
    await click(button("Seguir editando"));
    expect(document.querySelector("[role=alertdialog], [role=dialog]")).toBeNull();
    expect(field("Vistas")?.value).toBe("1200");
    expect(radio("TikTok").getAttribute("aria-checked")).toBe("true");
    await click(button("Cancelar"));
    await click(button("Descartar"));
    expect(router.state.location.pathname).toBe("/list");
  });

  test("leaving the form without changes does not ask", async () => {
    await mount();
    await click(button("Cancelar"));
    expect(text()).not.toContain("¿Descartar cambios?");
    expect(router.state.location.pathname).toBe("/list");
  });

  test("an edit without changes shows Guardar cambios disabled with No hay cambios por guardar", async () => {
    const initial = drafted((draft) => ({ ...chooseContentType(chooseChannel(draft, "instagram"), "photo"), viewCount: "1200" }));
    await mount({ mode: "edit", initial, onDelete: vi.fn() });
    expect(button("Guardar cambios")?.disabled).toBe(true);
    expect(text()).toContain("No hay cambios por guardar.");
    await type(field("Vistas")!, "1300");
    expect(button("Guardar cambios")?.disabled).toBe(false);
    expect(text()).not.toContain("No hay cambios por guardar.");
    await type(field("Vistas")!, "1 200");
    expect(button("Guardar cambios")?.disabled).toBe(true);
  });

  test("an edit saves the request without an id and offers Eliminar publicación apart", async () => {
    const onSubmit = vi.fn();
    const initial = drafted((draft) => chooseContentType(chooseChannel(draft, "whatsapp"), "story"));
    await mount({ mode: "edit", initial, onSubmit, onDelete: vi.fn() });
    expect(button("Registrar publicación")).toBeUndefined();
    await type(field("Vistas")!, "10");
    await click(button("Guardar cambios"));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ viewCount: 10 }));
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("id");
  });

  test("asks before deleting and deletes from the dialog", async () => {
    const onDelete = vi.fn();
    const initial = { ...drafted((draft) => chooseContentType(chooseChannel(draft, "tiktok"), "live")), day: "2026-11-30", time: "20:00" };
    await mount({ mode: "edit", initial, onDelete });
    await click(button("Eliminar publicación"));
    expect(text()).toContain("¿Eliminar esta publicación?");
    expect(text()).toContain("TikTok · Live del 30 nov, 20:00. No se puede deshacer.");
    expect(onDelete).not.toHaveBeenCalled();
    await click(button("Conservar publicación"));
    expect(onDelete).not.toHaveBeenCalled();
    await click(button("Eliminar publicación"));
    await click([...document.querySelectorAll("[role=dialog] button")].find((candidate) => candidate.textContent === "Eliminar publicación"));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  test("a failed delete shows No se pudo eliminar under Eliminar publicación in a live region and keeps the form", async () => {
    const outcome: SocialPublicationOutcome = { kind: "notice", messageKey: "outcome.deleteFailed", target: "delete" };
    const initial = drafted((draft) => ({ ...chooseContentType(chooseChannel(draft, "whatsapp"), "story"), viewCount: "40" }));
    await mount({ mode: "edit", initial, outcome, onDelete: vi.fn() });
    const message = [...document.querySelectorAll("*")].find((element) => element.children.length === 0 && element.textContent === "No se pudo eliminar. Revisa tu conexión e inténtalo otra vez.")!;
    expect(message.closest("[aria-live], [role=alert]")).not.toBeNull();
    const remove = button("Eliminar publicación")!;
    expect(remove.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(field("Vistas")?.value).toBe("40");
  });

  test("reads in Portuguese", async () => {
    await i18n.changeLanguage("pt");
    try {
      await mount();
      expect(text()).toContain("Rede");
    } finally { await i18n.changeLanguage("es"); }
  });
});
