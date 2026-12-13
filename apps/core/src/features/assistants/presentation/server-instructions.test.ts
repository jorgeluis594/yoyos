import { describe, expect, test } from "vitest";
import { serverInstructions } from "@core/src/features/assistants/presentation/server-instructions";
import type { ToolModule } from "@core/src/features/assistants/presentation/tool-module";

const readOnly = { scopes: ["orders:read", "products:read", "product_photos:read"] } as const;
const writer = { scopes: [...readOnly.scopes, "products:write"] } as const;
const normalized = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

describe("serverInstructions", () => {
  test("tells the agent to answer in the owner's language and to keep store data unchanged", () => {
    const text = serverInstructions([], readOnly);
    expect(normalized(text)).not.toContain("en espanol");
    expect(text).toContain("en el idioma en que te escriba el dueño");
    expect(text).toContain("Los textos de las herramientas vienen escritos siempre en un solo idioma (español): tradúcelos al idioma del dueño");
    expect(text).toMatch(/nombres de productos, combinaciones, valores, SKU, enlaces, montos, fechas y números de pedido.*sin cambiarlos/);
  });

  test("appends the paragraph of every module after the general instructions", () => {
    const module = { instructions: "Párrafo del módulo." } as ToolModule;
    expect(serverInstructions([module], readOnly).endsWith("\n\nPárrafo del módulo.")).toBe(true);
  });

  test("tells a read-only connection how to grant the permission in the instructions", () => {
    const text = serverInstructions([], readOnly);
    expect(text).toContain("no tiene permiso para cambiar productos");
    expect(text).toContain("«Permitir que cambie tus productos»");
    expect(text).toContain("Yoyos → Ajustes → Asistentes de IA");
    expect(text).toContain("solo lee");
  });

  test("does not tell a connection with the permission that it only reads", () => {
    const text = serverInstructions([], writer);
    expect(text).not.toContain("no tiene permiso para cambiar productos");
    expect(text).not.toContain("solo lee");
    expect(text).toContain("con el permiso de quien la administra, cambia sus productos");
  });

  test("tells every connection how to reconnect after a not-authorized answer", () => {
    for (const access of [readOnly, writer]) {
      const text = serverInstructions([], access);
      expect(text).toContain("Si Yoyos responde que no estás autorizado");
      expect(text).toContain("las fotos de los productos de la tienda");
      expect(text).toContain("nunca lo presentes como necesario para volver a conectar");
    }
  });

  test("instructions never assume the owner's gender", () => {
    // The general paragraph predates this change and its pinned wording names the owner; what is added after it must not.
    const extra = [readOnly, writer].flatMap((access) => serverInstructions([], access).split("\n\n").slice(1)).join(" ");
    expect(serverInstructions([], writer).split("\n\n")[0]).toContain("quien la administra");
    expect(extra).not.toMatch(/dueñ[oa]|\b(él|ella|ellos|ellas)\b|\bpropietari[oa]\b|\bel (dueño|administrador)\b|\bla administradora\b/i);
    expect(extra).toContain("quien administra la tienda");
  });
});
