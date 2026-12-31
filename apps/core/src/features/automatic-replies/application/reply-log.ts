export type Logger = Readonly<Record<"info" | "warn" | "error", (fields: Readonly<Record<string, unknown>>, message: string) => void>>;
