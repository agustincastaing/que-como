// What the app says about itself, in one place: the privacy text shown in Vos (and published as
// site/privacidad.html, generated from this file by scripts/legal-page.mjs) and how to reach us.

/** Shown in Vos › Ayuda y contacto and in the policy. null hides the row (never ship a build like that). */
export const SUPPORT_EMAIL: string | null = "agustincastaing@gmail.com";
/** The same policy on the web: the URL App Store Connect asks for. null until it's hosted. */
export const PRIVACY_URL: string | null = "https://agustincastaing.github.io/que-como/privacidad.html";
export const LEGAL_UPDATED = "31 de diciembre de 2026";

export const NOT_AFFILIATED =
  "Qué Como no está asociada con los supermercados, bancos ni billeteras que muestra. Sus nombres y logos son de sus dueños, y los precios y promociones salen de sus páginas públicas: pueden cambiar.";

export interface LegalSection {
  title: string;
  body: string[];
}

export const PRIVACY: LegalSection[] = [
  {
    title: "En pocas palabras",
    body: [
      "Qué Como no tiene cuentas ni te pide nombre, mail o teléfono. Lo que contestás y la semana que armamos se guardan en tu teléfono.",
      "Para saber si la app sirve, medimos de forma anónima cómo se usa (qué pasos se completan, si algo falla). Lo podés apagar en Vos › Compartir datos de uso.",
      "No vendemos datos, no mostramos publicidad y no te seguimos entre apps o sitios.",
    ],
  },
  {
    title: "Qué se guarda en tu teléfono",
    body: [
      "Tus respuestas (cuántos son, días y comidas, presupuesto, dieta, lo que no pueden o no quieren comer, tiempo para cocinar, súper, código postal si lo pusiste y los bancos o billeteras que marcaste, sin números de tarjeta ni de cuenta), la semana armada, la lista de compras (también lo que le sumás a mano), lo que ya tenés en casa, las semanas anteriores y tus preferencias de la app.",
      "Lo que marcás como alergia o celiaquía es información de salud: se queda en el teléfono y solo se usa para elegir recetas y productos.",
    ],
  },
  {
    title: "Qué sale del teléfono",
    body: [
      "Precios: para armar la lista, tu teléfono le pregunta directo a la página del súper elegido (Coto, Carrefour, Día, Jumbo, Disco, Vea, ChangoMás o La Anónima) por cada ingrediente. El súper recibe esas búsquedas, tu código postal si lo pusiste y tu dirección IP, como cuando entrás a su sitio; en Coto pasan por el buscador que usa su página (Constructor.io). Para comparar precios, la app consulta también, en segundo plano, a otros dos súper.",
      "Promociones: la app baja una lista pública de promociones bancarias de un servidor nuestro. Ese pedido no lleva nada tuyo más que la dirección IP, como cualquier pedido en internet; no la usamos para identificarte.",
      "Carrito: si llevás la lista a Coto, Jumbo, Disco, Vea o La Anónima, se abre la página del súper dentro de la app. Si entrás con tu cuenta, tu usuario y tu contraseña quedan en el súper: Qué Como no los lee ni los guarda. Solo carga en el carrito los productos de tu lista (y saca los que había cargado antes y ya no están) y cuenta cuántos entraron. Con los demás súper se abre su sitio con el carrito ya armado.",
      "Actualizaciones: la app consulta al servicio de actualizaciones de Expo si hay una versión nueva. Ese pedido lleva la versión de la app y un identificador anónimo de la instalación, que no está unido a tu identidad.",
      "Datos de uso: si «Compartir datos de uso» está prendido (viene prendido y lo apagás en Vos), la app manda a Mixpanel, el servicio de medición que usamos, eventos anónimos: qué pasos del comienzo se completaron, que se armó una semana y con qué platos (si no marcaste alergias ni celiaquía), que se cambió un plato o se llevó la lista a un súper, qué recetas se abren, cuántos platos aparecen cuando buscás en Recetas, y errores de la app. También va un resumen de tus respuestas que no te identifica (cuántos son en casa, cómo comen, el presupuesto semanal, cuántos días y qué comidas planean, el tiempo para cocinar y el súper elegido) y, cuando abrís una promoción, de qué banco o billetera es. Van con un identificador al azar de esta instalación, que no está unido a tu nombre, tu mail ni tu teléfono, y le pedimos a Mixpanel que no use tu dirección IP para ubicarte. No mandamos tu código postal, lo que escribís, datos de tarjetas ni cuáles son las alergias o la celiaquía de tu casa (solo cuántas marcaste). Con el interruptor apagado no sale nada. Al borrar tus datos, el identificador cambia por uno nuevo.",
      "Avisos: los recordatorios se programan en el teléfono. No usamos notificaciones enviadas desde un servidor.",
    ],
  },
  {
    title: "Cómo borrar tus datos",
    body: [
      "En Vos › Borrar mis datos se borra todo lo que la app guardó en el teléfono y se cancelan los avisos. Desinstalar la app tiene el mismo efecto. Como no hay cuenta, no queda nada con tu nombre en otro lado: los datos de uso ya enviados son anónimos y no se pueden unir a vos.",
      "La sesión que hayas iniciado en la página de un súper (Coto, Jumbo, Disco o Vea) es de ese súper: después de borrar tus datos, la app abre su página sin esa sesión.",
    ],
  },
  {
    title: "Alergias, sin TACC y precios",
    body: [
      "La información sobre alérgenos y sin TACC es orientativa: sale de las recetas y de los nombres de los productos. Revisá siempre la etiqueta y el logo oficial en el envase. Qué Como no reemplaza el consejo de un profesional de la salud.",
      "Los precios y las promociones son los que publica cada súper o banco en el momento de la consulta y pueden cambiar. El precio final es el del súper.",
      NOT_AFFILIATED,
    ],
  },
  {
    title: "Menores",
    body: ["Qué Como está pensada para personas adultas que organizan la comida de su casa. No está dirigida a menores de 13 años ni junta datos de ellos."],
  },
  {
    title: "Cambios y contacto",
    body: ["Si esta política cambia, la versión nueva se publica acá con su fecha. Tenés derecho a acceder, rectificar y suprimir tus datos personales (Ley 25.326); como están en tu teléfono, lo hacés desde la app."],
  },
];
