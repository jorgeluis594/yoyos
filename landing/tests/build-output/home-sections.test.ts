import type { HTMLElement } from "node-html-parser";
import { describe, expect, test } from "vitest";
import { headingLevels, readPage } from "./html";

const text = (node: HTMLElement | null | undefined): string => node?.text.replace(/\s+/g, " ").trim() ?? "";

const home = (variant: "minimal" | "full") => readPage(variant, "index.html");

describe("hero", () => {
  test("shows the H1, the lead, the proof line, the five pillars, the price, the WhatsApp CTA and the call link literally", () => {
    const hero = home("full").querySelector("#inicio");
    expect(text(hero?.querySelector("h1"))).toBe("El sistema para emprendedores que venden por redes sociales");
    expect(text(hero?.querySelector(".lead"))).toBe("Lleva el control de tu negocio y vende más por redes, sin cuaderno ni Excel.");
    expect(text(hero?.querySelector(".proof"))).toBe("Sabes qué vendiste, quién te pagó y qué falta entregar.");
    expect(hero?.querySelectorAll("ul.pillars > li").map(text)).toEqual(["Pedidos", "Cobros", "Envíos", "Facturación", "Publicaciones"]);
    expect(text(hero?.querySelector(".offer"))).toBe("Gratis hasta 50 pedidos al mes Al pasar de 50, S/ 50 al mes + IGV. Sin comisión por pedido.");
    const chat = hero?.querySelector('[data-event="whatsapp_click"]');
    expect(text(chat)).toBe("Escríbenos por WhatsApp");
    expect(chat?.getAttribute("data-location")).toBe("hero");
    expect(chat?.getAttribute("href")).toContain("https://wa.me/51912345678");
    const call = hero?.querySelector('[data-event="call_click"]');
    expect(text(call)).toBe("¿Prefieres hablar? Llámanos");
    expect(call?.getAttribute("data-location")).toBe("hero");
    expect(call?.getAttribute("href")).toBe("tel:+51912345678");
    expect(hero?.querySelectorAll("svg").every((icon) => icon.getAttribute("aria-hidden") === "true")).toBe(true);
  });

  test("has a single WhatsApp call to action and never names TikTok LIVE", () => {
    const hero = home("minimal").querySelector("#inicio");
    expect(hero?.querySelectorAll('[data-event="whatsapp_click"]')).toHaveLength(1);
    expect(hero?.querySelectorAll("a")).toHaveLength(2);
    expect(text(hero)).not.toContain("TikTok LIVE");
  });

  test("draws the Yoyos screen on the phone with the sold, paid and pending figures as text", () => {
    const phone = home("minimal").querySelector("#inicio .phone");
    expect(phone?.getAttribute("role")).toBe("group");
    expect(phone?.getAttribute("aria-label")).toBe("Pantalla de Yoyos con el resumen de la semana");
    expect(phone?.querySelectorAll(".stat").map((stat) => [text(stat.querySelector("dt")), text(stat.querySelector("dd"))])).toEqual([
      ["Vendido", "S/ 1,250"],
      ["Pagado", "S/ 980"],
      ["Por entregar", "6 pedidos"],
    ]);
    expect(phone?.querySelectorAll("img")).toHaveLength(0);
  });

  test("shows «Agenda una demo» to #demo only when the demo form is enabled", () => {
    const demoLinks = (variant: "minimal" | "full") =>
      home(variant).querySelectorAll("#inicio a").filter((link) => text(link) === "Agenda una demo");
    expect(demoLinks("minimal")).toHaveLength(0);
    const [demo, ...rest] = demoLinks("full");
    expect(rest).toHaveLength(0);
    expect(demo?.getAttribute("href")).toBe("#demo");
    expect(demo?.getAttribute("data-event")).toBe("demo_form_open");
    expect(demo?.getAttribute("data-location")).toBe("hero");
  });

  test("renders the packed box as the only photo: an eager, high-priority AVIF and WebP picture with its literal alt", () => {
    const hero = home("minimal").querySelector("#inicio");
    const [box, ...rest] = hero?.querySelectorAll("picture") ?? [];
    expect(rest).toHaveLength(0);
    expect(box?.querySelectorAll("source").map((source) => source.getAttribute("type"))).toEqual(["image/avif", "image/webp"]);
    const img = box?.querySelector("img");
    expect(img?.getAttribute("alt")).toBe(
      "La zapatilla ya empacada en su caja, con el rótulo de Yoyos del pedido #1001: Zapatilla Negra Clásica, talla 42, S/ 179.00",
    );
    expect(img?.getAttribute("fetchpriority")).toBe("high");
    expect(img?.getAttribute("loading")).toBe("eager");
    expect(img?.getAttribute("width")).toBeTruthy();
    expect(img?.getAttribute("height")).toBeTruthy();
    expect(hero?.querySelector('[role="img"]')).toBeNull();
  });

  test("preloads the AVIF candidates with an href taken from the imagesrcset and the picture's sizes", () => {
    const preload = home("minimal").querySelector('link[rel="preload"][as="image"]');
    expect(preload?.getAttribute("fetchpriority")).toBe("high");
    expect(preload?.getAttribute("type")).toBe("image/avif");
    const urls = (preload?.getAttribute("imagesrcset") ?? "").split(",").map((candidate) => candidate.trim().split(" ")[0]);
    expect(urls.length).toBeGreaterThan(1);
    expect(urls).toContain(preload?.getAttribute("href"));
    const avif = home("minimal").querySelector('#inicio picture source[type="image/avif"]');
    expect(preload?.getAttribute("imagesrcset")).toBe(avif?.getAttribute("srcset"));
    expect(preload?.getAttribute("imagesizes")).toBe(avif?.getAttribute("sizes"));
  });
});

describe("problem", () => {
  test("shows the H2, the five bullets and the closing sentence", () => {
    const section = home("minimal").querySelector("#problema");
    expect(text(section?.querySelector("h2"))).toBe("¿Vendes por redes y llevas todo en el chat, el cuaderno o el Excel?");
    expect(section?.querySelectorAll("li").map(text)).toEqual([
      "Copias cada pedido a mano en el cuaderno o el Excel.",
      "Te mandan capturas y tienes que adivinar qué producto era.",
      "Pides la dirección y el distrito una y otra vez.",
      "Revisas mil capturas de Yape para saber quién ya pagó.",
      "Escribes cada rótulo a mano antes de ir a la agencia.",
    ]);
    expect(text(section?.querySelector(".closing"))).toBe("Vender ya es bastante trabajo. Lo demás déjalo en orden.");
  });
});

describe("includes", () => {
  test("shows the H2 and the five pillars as H3 cards with one line each", () => {
    const section = home("minimal").querySelector("#incluye");
    expect(text(section?.querySelector("h2"))).toBe("Qué incluye");
    expect(section?.querySelectorAll("li").map((card) => [text(card.querySelector("h3")), text(card.querySelector("p"))])).toEqual([
      ["Pedidos", "Desde la foto que te mandan por WhatsApp."],
      ["Cobros", "Yape, Plin o transferencia, y sabes quién te pagó."],
      ["Envíos", "Shalom, Olva o recojo, con rótulos impresos."],
      ["Facturación", "Boletas y facturas electrónicas con tu RUC."],
      ["Publicaciones", "Qué publicación te vende más."],
    ]);
  });
});

describe("catalog", () => {
  test("shows the H2, the lead that places it under Pedidos, the five real themes by name and the checkout points on the tape", () => {
    const section = home("minimal").querySelector("#catalogo");
    expect(text(section?.querySelector("h2"))).toBe("Tu catálogo, con el estilo de tu marca");
    expect(text(section?.querySelector(".head p"))).toBe(
      "Es parte de Pedidos: tus clientes también piden solos desde un link con tus productos, buscador y carrito. Elige uno de cinco estilos y ponle tu logo.",
    );
    expect(section?.querySelectorAll(".theme-name").map(text)).toEqual(["Clásico", "Boutique", "Antojo", "Suave", "Noche"]);
    expect(section?.querySelectorAll("picture img").map((img) => img.getAttribute("alt"))).toEqual(
      ["Clásico", "Boutique", "Antojo", "Suave", "Noche"].map(
        (theme) => `Catálogo de la tienda demo Zapatillas Lima Store en el estilo ${theme}, con buscador y cuatro productos`,
      ),
    );
    expect(section?.querySelectorAll("picture img").every((img) => img.getAttribute("loading") === "lazy")).toBe(true);
    expect(section?.querySelectorAll(".checkout li").map(text)).toEqual([
      "Tu cliente compra sin crear cuenta",
      "Ve el envío según su distrito",
      "Paga con Yape, Plin o transferencia",
    ]);
  });
});

describe("home structure", () => {
  const order = ["inicio", "problema", "incluye", "catalogo"];

  test("renders the anchors and H2 headings of the content structure in order", () => {
    const page = home("minimal");
    const sections = page.querySelectorAll("main > section").map((section) => section.getAttribute("id"));
    expect(sections.filter((id) => id && order.includes(id))).toEqual(order);
    expect(page.querySelectorAll("main h2").map(text).slice(0, 3)).toEqual([
      "¿Vendes por redes y llevas todo en el chat, el cuaderno o el Excel?",
      "Qué incluye",
      "Tu catálogo, con el estilo de tu marca",
    ]);
    expect(page.querySelectorAll("main h1")).toHaveLength(1);
  });

  test("skips no heading level through the sections from hero to features", () => {
    const levels = headingLevels(home("minimal"));
    expect(levels[0]).toBe(1);
    levels.slice(1).forEach((level, index) => expect(level - levels[index]!).toBeLessThanOrEqual(1));
  });

  test("no screenshot is left as a provisional placeholder", () => {
    expect(home("minimal").querySelectorAll("main .screenshot.provisional")).toHaveLength(0);
    expect(home("minimal").querySelectorAll("main .screenshot picture img")).toHaveLength(0);
    expect(home("minimal").text).not.toContain("Imagen provisional");
  });

  test("without a login URL «Ingresar» is absent from header and footer, and with it both link to it", () => {
    const loginLinks = (variant: "minimal" | "full") =>
      home(variant).querySelectorAll("header a, footer a").filter((link) => text(link) === "Ingresar");
    expect(loginLinks("minimal")).toHaveLength(0);
    expect(loginLinks("full").map((link) => link.getAttribute("href"))).toEqual([
      "https://app.example.test/login",
      "https://app.example.test/login",
    ]);
  });
});
