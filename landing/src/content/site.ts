import type { PageSeo } from "@landing/src/lib/seo";

export const brandName = "Yoyos";
export const skipLinkLabel = "Ir al contenido";

export const navLinks = [
  { label: "Catálogo", anchor: "catalogo" },
  { label: "Precio", anchor: "precio" },
  { label: "Preguntas", anchor: "preguntas" },
] as const;

export const privacyContent = { title: "Política de privacidad" } as const;
export const termsContent = { title: "Términos de uso" } as const;
export const accountDeletionContent = { title: "Eliminar tu cuenta de Yoyos" } as const;

export const ctaLabels = {
  whatsapp: "Escríbenos por WhatsApp",
  call: "Llámanos",
  demo: "Agenda una demo",
  login: "Ingresar",
} as const;

export const headerContent = {
  logoAlt: "Yoyos",
  menu: { label: "Menú", open: "Abrir menú", close: "Cerrar menú" },
  callAriaLabel: (phoneDisplay: string) => `Llamar a Yoyos al ${phoneDisplay}`,
} as const;

export const footerContent = {
  logoAlt: "Yoyos",
  tagline: "El sistema para emprendedores que venden por redes sociales en Perú.",
  product: {
    title: "Producto",
    links: [
          { label: "Catálogo", anchor: "catalogo" },
      { label: "Precio", anchor: "precio" },
      { label: "Preguntas", anchor: "preguntas" },
    ],
  },
  guides: { title: "Guías" },
  contact: {
    title: "Contacto",
    whatsapp: "WhatsApp",
    call: "Llámanos",
    email: (email: string) => `Correo: ${email}`,
  },
  socialLabels: { tiktok: "TikTok", instagram: "Instagram" },
  legal: { privacy: "Política de privacidad", terms: "Términos de uso" },
  copyright: "© 2026 Yoyos. Hecho en Perú.",
  trademarks: "WhatsApp, Shalom, Olva, Yape y Plin son marcas de sus respectivos dueños.",
} as const;

const ogImage = {
  path: "/og/yoyos-1200x630.png",
  alt: "Yoyos, el sistema para emprendedores que venden por redes sociales: pedidos, cobros, envíos, facturación y publicaciones",
  width: 1200,
  height: 630,
} as const;

const homeTitle = "Sistema para emprendedores que venden por redes sociales | Yoyos";
const homeDescription =
  "Lleva el control de tu negocio y vende más por redes, sin cuaderno ni Excel: pedidos, cobros con Yape y Plin, envíos, boletas y facturas. Hecho para Perú.";
const privacyTitle = "Política de privacidad | Yoyos";
const privacyDescription =
  "Cómo Yoyos trata los datos que nos dejas en la web, en TikTok y por WhatsApp: para qué los usamos, cuánto los guardamos y cómo ejercer tus derechos.";
const termsTitle = "Términos de uso | Yoyos";
const termsDescription =
  "Condiciones de Yoyos: gratis hasta 50 pedidos al mes; al pasar de 50, S/ 50 al mes + IGV. Tu cuenta, uso aceptable, responsabilidad y contacto.";
const accountDeletionTitle = "Eliminar tu cuenta | Yoyos";
const accountDeletionDescription =
  "Cómo pedir a Yoyos que elimine tu cuenta o tu negocio: qué indicar, cómo comprobamos tu identidad, qué se borra y en qué plazo.";
const notFoundTitle = "Esta página no existe | Yoyos";
const notFoundDescription = "Puede que el link esté mal escrito o que la página se haya movido.";

export const pageSeo = {
  home: {
    path: "/",
    title: homeTitle,
    description: homeDescription,
    socialTitle: homeTitle,
    twitterTitle: homeTitle,
    twitterDescription: homeDescription,
    image: ogImage,
    indexable: true,
  },
  privacy: {
    path: "/privacidad",
    title: privacyTitle,
    description: privacyDescription,
    socialTitle: privacyTitle,
    twitterTitle: privacyTitle,
    twitterDescription: privacyDescription,
    image: ogImage,
    indexable: true,
  },
  terms: {
    path: "/terminos",
    title: termsTitle,
    description: termsDescription,
    socialTitle: termsTitle,
    twitterTitle: termsTitle,
    twitterDescription: termsDescription,
    image: ogImage,
    indexable: true,
  },
  accountDeletion: {
    path: "/eliminar-cuenta",
    title: accountDeletionTitle,
    description: accountDeletionDescription,
    socialTitle: accountDeletionTitle,
    twitterTitle: accountDeletionTitle,
    twitterDescription: accountDeletionDescription,
    image: ogImage,
    indexable: true,
  },
  notFound: {
    path: "/404",
    title: notFoundTitle,
    description: notFoundDescription,
    socialTitle: notFoundTitle,
    twitterTitle: notFoundTitle,
    twitterDescription: notFoundDescription,
    image: ogImage,
    indexable: false,
  },
} as const satisfies Record<string, PageSeo>;
