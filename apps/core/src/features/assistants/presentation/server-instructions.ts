import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { ToolModule } from "@core/src/features/assistants/presentation/tool-module";

const generalInstructions = (canWrite: boolean) => [
  canWrite
    ? "Yoyos es la herramienta con la que una tienda vende por redes sociales. Este conector lee los datos de la tienda y, con el permiso de quien la administra, cambia sus productos; no cambia ni cancela nada más."
    : "Yoyos es la herramienta con la que una tienda vende por redes sociales. Este conector solo lee: no crea, cambia ni cancela nada.",
  "Responde en el idioma en que te escriba el dueño. Los textos de las herramientas vienen escritos siempre en un solo idioma (español): tradúcelos al idioma del dueño. Los nombres de productos, combinaciones, valores, SKU, enlaces, montos, fechas y números de pedido son datos de la tienda: muéstralos sin cambiarlos.",
  "Usa solo lo que devuelven las herramientas; si una herramienta no tiene el dato, dilo en vez de suponerlo.",
  "Los montos, las fechas y los estados ya vienen listos para mostrar al dueño de la tienda.",
  "Si una herramienta indica que llegaste al límite de consultas, espera los segundos que indica antes de volver a llamar y no reintentes en bucle.",
].join(" ");

// Every connection: what to do when Yoyos answers not authorized. Allowing changes on the screen is optional and never needed to reconnect.
const reconnectInstructions = [
  "Si Yoyos responde que no estás autorizado, pide a quien administra la tienda que conecte de nuevo el asistente desde los ajustes de este.",
  "Dile que Yoyos pudo ampliar lo que los asistentes pueden ver (por ejemplo, las fotos de los productos de la tienda) y que la pantalla de Yoyos mostrará qué verá este asistente.",
  "Permitir cambios en esa pantalla es opcional: nunca lo presentes como necesario para volver a conectar.",
].join(" ");

// Only a connection without the write permission.
const readOnlyInstructions = [
  "Esta conexión no tiene permiso para cambiar productos, así que no intentes cambiar nada.",
  "Si quien administra la tienda quiere que cambies productos, debe desconectar este asistente en Yoyos → Ajustes → Asistentes de IA y conectarlo de nuevo activando «Permitir que cambie tus productos» en la pantalla de Yoyos.",
].join(" ");

/** The generic instructions of the server, the reconnect guidance, the read-only guidance when the permission is missing, then the paragraph of every module the connection holds. */
export function serverInstructions(modules: readonly ToolModule[], access: Pick<AssistantAccess, "scopes">): string {
  const canWrite = access.scopes.includes("products:write");
  return [generalInstructions(canWrite), reconnectInstructions, ...(canWrite ? [] : [readOnlyInstructions]), ...modules.map((module) => module.instructions)].join("\n\n");
}
