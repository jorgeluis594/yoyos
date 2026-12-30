const es = {
  inStoreScan: {
    open: "Escanear código", title: "Escanear código", aim: "Apunta al código del producto.", several: "Apunta a un solo código.", done: "Listo",
    soldOut: "{{name}} está agotado.", deactivated: "{{name}} está desactivado y no se vende.",
    unknown: "No existe un producto con el código {{code}}.", failed: "No pudimos buscar el código {{code}}. Escanéalo de nuevo.",
    permission: "Para escanear, permite que Yoyos use la cámara.", allow: "Permitir cámara", settings: "Abrir ajustes",
    cameraFailed: "No pudimos abrir la cámara.",
    howMany: "¿Cuántas unidades?", confirm: "Confirmar", cancel: "Cancelar", review: "Revisa la cantidad de {{name}}.",
  },
};

const ptBR: typeof es = {
  inStoreScan: {
    open: "Escanear código", title: "Escanear código", aim: "Aponte para o código do produto.", several: "Aponte para um só código.", done: "Pronto",
    soldOut: "{{name}} está esgotado.", deactivated: "{{name}} está desativado e não é vendido.",
    unknown: "Não existe um produto com o código {{code}}.", failed: "Não foi possível buscar o código {{code}}. Escaneie novamente.",
    permission: "Para escanear, permita que o Yoyos use a câmera.", allow: "Permitir câmera", settings: "Abrir configurações",
    cameraFailed: "Não foi possível abrir a câmera.",
    howMany: "Quantas unidades?", confirm: "Confirmar", cancel: "Cancelar", review: "Revise a quantidade de {{name}}.",
  },
};

export const translations = { es, "pt-BR": ptBR } as const;
