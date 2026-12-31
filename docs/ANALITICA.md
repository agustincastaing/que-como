# Analítica

Qué medimos de la app, por qué y cómo se configura. El objetivo ahora es uno: saber si hay tracción. No hay preguntas de monetización todavía.

Cada evento responde una de estas cinco preguntas:

1. **Activación:** ¿la gente nueva llega de instalar a una semana armada, y de ahí a un carrito mandado a su súper?
2. **Uso:** ¿usan la semana (recetas, cocinar, pocos cambios)?
3. **Retención:** ¿vuelven la semana siguiente y arman otra? (el ritual semanal)
4. **Calidad:** ¿qué se rompe (precios de los súper, carritos que no llegaron completos, errores)?
5. **Señal de PMF:** la pregunta de Sean Ellis.

## Cómo está hecho

- **Mixpanel por HTTP, sin SDK ni código nativo** (`src/lib/analytics/client.ts`). Así viaja por OTA a los builds de TestFlight que ya existen, sin bump de versión ni build nueva. Le pega a `/track` y `/engage` de Mixpanel con un POST de un array JSON, con `ip=0` (sin geolocalización).
- **Catálogo tipado** (`src/lib/analytics/events.ts`): `track("Meal Swapped", { … })` solo acepta eventos del catálogo con sus propiedades; un nombre mal escrito o una propiedad que falta no compila. La tabla de abajo tiene que listar los mismos eventos: un test (`src/lib/analytics/__tests__/docs.test.ts`) falla si uno falta acá.
- **Cola:** los eventos van a una cola en memoria, guardada en AsyncStorage (`que-como:analytics:queue`, a lo sumo 1000; si se pasa, se van los más viejos). Salen en lotes de hasta 50: cada 15 s con la app abierta, en cuanto hay 20 esperando, cuando la app pasa a segundo plano y cuando vuelve. `Cart Sent To Store`, `Handoff Tapped`, `PMF Survey Answered` y `Data Wiped` salen en el momento, sin esperar el lote. Un error de red, un 5xx o un 429 deja el lote para después (espera creciente hasta 60 s); cualquier otro 4xx, o un 200 que dice que el lote no es válido, lo descarta. `/track` rechaza eventos de más de 5 días: los de más de 4,5 días se descartan antes de armar el lote, para que uno viejo no tire abajo a los demás. Nunca tira una excepción ni frena la UI.
- **Sin token no pasa nada:** ni se manda, ni se crea el id anónimo, ni aparece la pregunta de PMF (`isAnalyticsSending()`). El id lo crea el primer arranque que puede mandar, así que su primera apertura cuenta como tal.
- **Para un futuro reporte de errores:** `readAnalyticsEnabled()` (`src/lib/analytics`) lee la elección de Vos desde el almacenamiento sin arrancar la analítica.
- **Dónde se miden las cosas:** en la función que hace la acción (`applySwap`, `commitOnboarding`, `startNextWeek`, `markSentToStore`…), no en el botón, para que una acción con dos botones cuente una vez.

## KPIs

| KPI | Cómo se calcula |
|---|---|
| **North star** | Hogares que mandan un carrito a su súper en la semana: usuarios únicos por semana con `Cart Sent To Store` (sin filtrar por `first_for_plan`: los únicos ya cuentan un hogar una vez). |
| **North star secundaria** | Planificadores activos por semana: usuarios únicos con `Plan Generated`, `Next Week Planned` o `Cart Viewed`. |
| **Embudo de activación** (gente nueva, ventana de 7 días) | `App Opened` (`is_first_open`) → `Onboarding Started` → `Onboarding Completed` → `Plan Generated` (`is_first_plan`) → `Cart Viewed` → `Cart Sent To Store`. Abandono por paso: `Onboarding Step Viewed` por `step`. |
| **Tiempo de onboarding** | Mediana de `duration_s` de `Onboarding Completed` (meta de PRODUCT.md: menos de 2 minutos). |
| **Aceptación de la semana** | `Meal Swapped` / (`Plan Generated` + `Next Week Planned`), es decir, cambios por semana armada (meta: pocos). `plan_id` en `Meal Swapped` permite verlo por semana. |
| **Tab Recetas** | Solo entre quienes la tienen (`app_version` y `update_id` desde la que la trae), por semana. **Le sirve** (el número principal): usuarios únicos con `Recipe Viewed` y `source` = library o search / únicos con `Recipe Library Viewed`; meta: 60 %. **Llega:** únicos con `Recipe Library Viewed` / únicos con `App Opened`; meta: 40 %. **Vuelven:** de los que abrieron una receta desde ahí, cuántos lo hacen otra vez la semana siguiente. Las metas son una primera vara, sin historia atrás. De contexto, únicos con cualquier `Recipe Viewed` / únicos con `App Opened`: también lo mueven la semana y los avisos. Búsquedas sin nada: `Recipe Library Searched` con `results` = 0. |
| **Rechazo por plato** | Por id de receta: (`Meal Swapped` con ese `from_recipe` y `from_picked` = false + `Recipe Removed`) / veces que aparece en `recipes` de `Plan Generated`, `Next Week Planned` (`mode` = new), `Week Rebuilt` y `Onboarding Step Edited`. Solo casas con `allergens_count` = 0, arriba y abajo (las otras no mandan `recipes`). Se lee con unas 100 semanas propuestas, y sumando platos parecidos (proteína, tipo): uno solo sale en pocas semanas. |
| **Más verdura / menos carne roja** | Usuarios únicos con `Onboarding Completed` con `more_veg` o `less_red_meat` = true / usuarios únicos con `Onboarding Completed` que traiga `more_veg` (los de una versión que ya lo tiene). Se mira con 60 personas: con menos de 10 % se rediseña o se saca; con 25 % anduvo. Los cambios de plato de quienes lo prenden se miran, no deciden. |
| **Retención** | D1 y D7: primer evento `App Opened` con `is_first_open` = true, vuelta `App Opened`. W1 y W4: primer evento `Plan Generated` con `is_first_plan` = true, vuelta `Next Week Planned`, `Cart Viewed` o `Recipe Viewed`. |
| **Calidad del carrito** | `Handoff Follow-Up Answered` con `answer` = all contra missing; `added` y `failed` de `Cart Sent To Store`. |
| **Compra en persona** | Usuarios únicos con `Shopping List Used` con `ticking_s` ≥ 60 (cinco tildes en unos segundos es probar) / usuarios únicos con `Cart Viewed` que traiga `picked` (los de una versión con la lista). Se mira con 60 personas: funcionó si 12 o más abren la lista (sin contar `source` = add) y 6 o más la usan así. |
| **Sumar cosas a mano** | Usuarios únicos con `List Item Added` / usuarios únicos con `Cart Viewed`, en las versiones que lo tienen (1.0.5 en adelante). Funcionó con 5 de 50. |
| **Dónde se cae el sitio del súper** | De los usuarios con `Store Site Step` = opened, el paso más avanzado de cada uno sin contar closed (que manda todo el que cierra), por súper. Solo opened o page_failed: el sitio no terminó de cargar (los `seconds` de closed dicen cuánto esperó; en Android, sin red, puede salir igual page_loaded); page_loaded y signed_out sin load_tapped: no inició sesión. `Handoff Tapped` sin opened es que se fueron en la hoja anterior. |
| **Salud de los súper** | Por súper y por día: usuarios únicos con `Store Fetch Failed` con `background` = false / usuarios únicos con `Cart Viewed` en ese súper (los dos son el súper que la persona tiene elegido). Las fallas con `background` = true son los carritos de comparación de fondo: se miran aparte, como conteo, sin tasa. No contar eventos: un súper caído se reintenta cada 30 s, y el evento sale a lo sumo una vez cada 10 minutos por súper, tipo y `background`. |
| **PMF** | muy / (muy + algo + nada) en `PMF Survey Answered`; «no_uso» queda fuera del denominador. La vara clásica es 40 % o más. |

**Teléfonos internos:** el id anónimo se ve en Vos, en la línea de la versión (en production, mantené apretada la versión para verla). Con los ids de tus teléfonos y los de los testers armá un cohort «interno» en Mixpanel y excluilo de los KPIs.

## Super propiedades

Van en todos los eventos: `platform`, `os_version`, `app_version`, `build_number`, `channel` (el canal de expo-updates, o «development»), `runtime_version`, `update_id` (8 caracteres, o «embedded»), `days_since_first_open`, `onboarded`, `current_store` (el súper en uso, con onboarding hecho; el `store` de un evento es el súper del que habla), `household_size` (adultos + chicos, con onboarding hecho) y `weeks_planned` (semanas armadas en este teléfono, con un contador propio: el historial solo guarda 8).

Además, las de Mixpanel: `time` (ms), `$insert_id` (al azar, para deduplicar), `distinct_id` (el id anónimo; sin `$device_id`, porque nunca identificamos a nadie y así eventos y perfil se unen por el mismo id), `$os`, `$app_version_string`. Sin ubicación: se manda `ip=0`. Cuando exista el token, revisá en *Live View* que un evento y su perfil tengan el mismo `distinct_id`.

**Perfil de usuario** (`/engage`): `first_seen` (una sola vez), `adults`, `kids`, `diet`, `more_veg` y `less_red_meat` («Más verdura» y «Menos carne roja», true o false), `allergens_count`, `budget_weekly`, `store`, `days`, `meals` (almuerzo, cena o ambas), `cooking_time`, `leftovers` (cocinan de más para el almuerzo siguiente), `reminders_enabled`, `wallet_issuers_count`, `weeks_planned` y `last_cart_sent_at`. Se actualiza al terminar o editar el onboarding y cuando cambian.

## Eventos

### Ciclo de vida

| Evento | Cuándo | Propiedades | Dónde |
|---|---|---|---|
| `App Opened` | Arranque en frío (con el estado ya cargado) y al volver de segundo plano después de 30 minutos o más | `is_first_open`, `source` (cold, foreground, reset: después de «Borrar mis datos», para que el id nuevo abra el embudo antes de su onboarding), `has_plan` | `features/app/boot.ts`, `lib/wipe.ts` |
| `Notification Opened` | Tocan un aviso local | `kind` (planear, comprar, lista, freezer, cocinar, ultimo, promo-pedido; meal, plan-next, promo-dia, other en avisos programados por una versión anterior) | `lib/notifications.ts` |

### Activación

| Evento | Cuándo | Propiedades | Dónde |
|---|---|---|---|
| `Welcome Viewed` | Se ve la bienvenida (no la redirección de quien ya tiene semana) | — | `onboarding/Welcome.tsx` |
| `Onboarding Started` | «Empezar» en la bienvenida | — | `onboarding/analytics.ts` |
| `Onboarding Step Viewed` | Se muestra cada paso (primera vez, no al editar desde Vos) | `step`, `index`, `total` | `onboarding/Onboarding.tsx` |
| `Onboarding Step Completed` | «Continuar» (o «Saltear») avanza | `step`, `index`, `skipped`, `duration_ms`, y la respuesta del paso sin datos personales (adults/kids, days/meals, budget_weekly, allergens_count, diet, disliked_count, issuers_count, store) | `onboarding/Onboarding.tsx` |
| `Onboarding Step Back` | Vuelven un paso | `step`, `index` | `onboarding/Onboarding.tsx` |
| `Onboarding Blocked` | Aparece el motivo que apaga «Continuar», o una validación lo rechaza | `step`, `reason` (no_meal, no_recipes, no_store: no eligieron súper, invalid) | `onboarding/Onboarding.tsx` |
| `Onboarding Completed` | `commitOnboarding` | `duration_s`, `is_first`, y el resumen del perfil (las mismas claves que el perfil de usuario, más `household_size`) | `onboarding/commit.ts` |
| `Onboarding Step Edited` | `saveEditedStep` desde Vos | `step`, `week_rebuilt`; si rearmó la semana, también `plan_id` y `recipes` (los platos que quedaron) | `onboarding/commit.ts` |
| `Plan Generated` | La semana se guarda (`goToPlan`) | `is_first_plan`, `with_prices`, `duration_ms`, `meals_count`, `days`, `estimated_total`, `budget_weekly`, `over_budget`, `recipes` (los platos que propone, por id), `plan_id` | `plan/Generating.tsx` |
| `Plan Generation Failed` | Cada tropiezo de «Armando», en el orden en que pasan: tarda más de lo normal (slow), los precios no llegan (failed) y la persona elige «Ver la semana sin precios» (no_prices). Una misma semana puede mandar dos o tres: se cuentan por `reason`, no como fallas separadas | `reason` (slow, failed, no_prices) | `plan/Generating.tsx` |

### Uso

| Evento | Cuándo | Propiedades | Dónde |
|---|---|---|---|
| `Meal Swapped` | `applySwap` | `plan_id`, `from_recipe`, `to_recipe`, `from_picked` (el que se va lo había elegido la persona: no es un rechazo nuestro), `day`, `meal`, `source` (row, menu, recipe), `price_delta` (solo con precios del súper, no estimados) | `plan/actions.ts` |
| `Swap Undone` | «Deshacer» de un cambio | — | `plan/actions.ts` |
| `Recipe Removed` | «No proponerlo más», o «Deshacer» sobre un plato recién sumado en Vos o en la receta | `recipe_id`, `source` (menu, swap, vos, recipe) | `plan/removed.ts` |
| `Recipe Restored` | Un plato sacado vuelve: desde «Platos que sacaste» en Vos, desde la receta o con «Deshacer» | `recipe_id` | `plan/removed.ts` |
| `Recipe Viewed` | Se abre la receta (no el vistazo del long press) | `recipe_id`, `from_plan`, `source` (library: desde la tab Recetas; search: desde su buscador; sin valor: desde la semana o un aviso) | `recipe/RecipeScreen.tsx` |
| `Week Rebuilt` | `regenerateWeek` | `plan_id`, `recipes` (los platos que propone, desde hoy) | `plan/actions.ts` |
| `Next Week Planned` | `startNextWeek`, por «Planear la que viene» o «Repetir» | `mode` (new, repeat), `weeks_planned`, `plan_id`, `recipes` (los platos que propone) | `plan/actions.ts` |
| `Cooking Mode Started` | Prenden el modo cocina | `recipe_id` | `recipe/RecipeScreen.tsx` |
| `Recipe Cooked` | Tildan el último paso | `recipe_id`, `steps` | `recipe/RecipeScreen.tsx` |
| `Recipe Shared` | Se abre la hoja de compartir de una receta | `recipe_id` | `recipe/share.ts` |
| `Recipe Library Viewed` | Entran a la tab Recetas, o vuelven a ella desde una receta (contar usuarios únicos) | — | `library/LibraryScreen.tsx` |
| `Recipe Library Searched` | Buscan en Recetas y dejan de escribir por un segundo. Nunca lo que escribieron | `results` (cuántos platos encontró; 0 = falta algo en el catálogo o en el buscador) | `library/LibraryScreen.tsx` |

### Carrito y súper

| Evento | Cuándo | Propiedades | Dónde |
|---|---|---|---|
| `Cart Viewed` | Una vez por visita a Compras, cuando los precios se asientan (o a los 8 s, con lo que haya) | `store`, `lines`, `not_found`, `total`, `budget_weekly`, `over_budget`, `estimated`, `picked` (tildados en la lista para comprar en persona; un evento sin esta propiedad es de una versión que no la tenía) | `cart/CartView.tsx` |
| `Store Switched` | Cambian de súper: selector, promo o el paso «súper» desde Vos | `from`, `to`, `source` (picker, promo, onboarding) | `cart/StorePickerSheet.tsx`, `promos/PromoSheet.tsx`, `onboarding/commit.ts` |
| `Stores Compared` | Abren «Cambiar de súper» (no la comparación silenciosa de fondo) | `stores_ok`, `stores_loading` (los que seguían cargando al abrir: con 0 y 0, no había precios), `cheapest`, `savings_vs_current` | `cart/CartView.tsx` |
| `Product Chosen` | Eligen un producto a mano | `ingredient_id`, `store` | `cart/CartView.tsx` |
| `Item Marked At Home` | Tildan «ya tengo» | `ingredient_id` | `cart/CartView.tsx` |
| `List Shared` | Comparten o copian la lista | `method` (share, copy, copy_missing), `store` | `cart/CartView.tsx`, `cart/sheets.tsx`, `cart/FollowUp.tsx` |
| `Shopping List Opened` | Se abre «Ir al súper con la lista» | `store`, `source` (cart; handoff: desde la hoja de «Llevar»; add: desde «Sumar otras cosas», a escribir y no a comprar), `lines`, `picked` (sin lo sumado a mano) | `cart/ShoppingScreen.tsx` |
| `Shopping List Used` | Una vez por visita a esa lista, al quinto producto tildado (o al último, si faltaban menos) | `store`, `lines`, `picked`, `min_since_plan` (minutos desde que se armó la semana), `ticking_s` (del primer tilde de la visita a este: segundos es probar, minutos es comprar); ni lo sumado a mano ni sus tildes cuentan | `cart/ShoppingScreen.tsx` |
| `List Item Added` | Suman algo a mano en «Otras cosas» | `source` (typed, suggested), `suggestion` (el id fijo de la sugerencia tocada; null si lo escribieron, aunque coincida con una), `extras` (cuántas cosas a mano quedan en la lista). Nunca lo que escribieron | `cart/Extras.tsx` |
| `Handoff Tapped` | «Llevar al carrito de …» | `store`, `outcome` (proceeded, blocked_pending, blocked_store_down, risk_sheet) | `cart/CartView.tsx` |
| `Store Site Step` | Hasta dónde llega una visita al sitio del súper dentro de la app (Coto, Jumbo, Disco, Vea, La Anónima); cada paso, una vez por visita y en el momento | `store`, `step` (opened, page_failed, page_loaded, signed_out y signed_in: solo Coto, que pide cuenta; load_tapped, login_required, load_resumed, interrupted, loaded, nothing_added, closed), `seconds` (desde que se abrió) | `cart/store-cart.tsx` |
| `Cart Sent To Store` | La lista sale hacia el carrito del súper (qué significa en cada método, abajo) | `store`, `method` (vtex_link, vtex_in_app, coto_in_app, cencosud_in_app, laanonima_in_app), `lines`, `added`, `failed`, `total`, `first_for_plan` (el primer carrito de esa semana; copiar o compartir la lista no cuenta) | `lib/analytics/props.ts` (`markSentToStore`), llamado desde `cart/CartView.tsx`, `cart/sheets.tsx` y `cart/store-cart.tsx` |
| `Handoff Follow-Up Answered` | «¿Llegó todo al carrito?» | `store`, `answer` (all, missing, later, dismissed) | `cart/FollowUp.tsx` |
| `Store Fetch Failed` | Un pedido de precios a un súper vence o pierde líneas (uno por pedido, no por línea; a lo sumo uno por súper, tipo y `background` cada 10 minutos) | `store`, `kind` (timeout, lines_failed, down), `failed_lines`, `lines` (las del pedido), `background` (comparación de fondo) | `lib/cart-client.ts` |

### Promos y avisos

| Evento | Cuándo | Propiedades | Dónde |
|---|---|---|---|
| `Best Day Viewed` | Se ve la tarjeta del mejor día (una vez por semana y estado, por sesión) | `status` | `promos/BestDayCard.tsx` |
| `Promo Opened` | Se abre el detalle de una promo | `store`, `issuer` | `promos/PromoSheet.tsx` |
| `Wallet Saved` | Se guardan los medios de pago (onboarding o Vos) | `issuers_count` | `onboarding/commit.ts` |
| `Reminders Offer Shown` | Semana (o la hoja de «¿Llegó todo?») muestra la oferta de avisos, una vez por sesión y `surface`. En `semana_list` puede quedar más abajo, sin llegar a verse | `surface` (semana_top, semana_list, follow_up) | `reminders/RemindersOffer.tsx` |
| `Reminders Offer Answered` | Contestan la oferta de avisos | `accepted`, `permission` (granted, denied, undetermined), `surface` (semana_top, semana_list, follow_up) | `reminders/RemindersOffer.tsx` |
| `Reminders Toggled` | El switch de avisos en Vos | `enabled` | `vos/VosScreen.tsx` |

### Otros

| Evento | Cuándo | Propiedades | Dónde |
|---|---|---|---|
| `Error Screen Shown` | Se monta la pantalla de error | `scope` | `recovery/ErrorFallback.tsx` |
| `Data Wiped` | «Borrar mis datos», antes de cambiar el id | `source` (vos, error_screen) | `lib/wipe.ts` |
| `PMF Survey Shown` | Se muestra la pregunta de PMF | — | `pmf/PmfCard.tsx` |
| `PMF Survey Answered` | La contestan | `answer` (muy, algo, nada, no_uso) | `lib/pmf-survey.ts` |

### Qué significa `Cart Sent To Store`

La compra en sí no se ve: pasa en el sitio del súper. Lo más cerca es `Handoff Follow-Up Answered` con `answer` = all («Sí, ya está»).

- **`vtex_link`** (Carrefour, Día, Changomas; hasta el 9/12/2026 también Jumbo, Disco y Vea, donde el carrito llegaba vacío): se abrió en Safari o en la app del súper un link `https://<súper>/checkout/cart/add?sku=…&qty=…&seller=…` (`buildVtexCartLink`, `lib/stores/vtex.ts`). Al cargar, VTEX suma esos productos al carrito anónimo. Lo que sabemos es que el sistema abrió el link; que VTEX los haya agregado no lo vemos. `added` = productos en el link, `failed` = los que no encontramos en ese súper.
- **`vtex_in_app`**: lo mismo, pero el sistema no tomó el link y se abrió en el navegador dentro de la app.
- **`coto_in_app`**: en el WebView de Coto, la app agrega cada producto con un POST al carrito y cuenta como agregado solo el que Coto confirma (respuesta OK sin `codigoError`, `buildCotoInjection` en `lib/stores/coto.ts`). Sale cuando termina una carga con al menos uno agregado; `added` y `failed` son los que Coto confirmó y rechazó.

- **`cencosud_in_app`** (Jumbo, Disco, Vea): en el WebView del súper, la app manda la lista al carrito anónimo (`buildCencosudInjection` en `lib/stores/cencosud.ts`) y cuenta como agregado lo que el súper responde que quedó en el carrito, con la cantidad pedida.

## La pregunta de PMF

«¿Cómo te sentirías si ya no pudieras usar Qué Como?» → «Muy decepcionado/a» · «Algo decepcionado/a» · «Nada decepcionado/a» · «Ya no la uso». Una sola vez por instalación, en una tarjeta al final de Semana (no un modal), solo después de una semana de verdad: dos semanas armadas, o un carrito mandado y una semana desde la primera apertura. «Ahora no» la pospone 14 días; contestar la cierra para siempre. Nunca junto con la oferta de avisos (al final de la semana hay una sola oferta por vez), ni con la analítica apagada, ni en un bundle sin token. Lógica en `src/lib/pmf-survey.ts` (con tests), tarjeta en `src/features/pmf/PmfCard.tsx`.

## Privacidad

- **Anónimo.** Un id al azar que se crea en el primer arranque (sin IDFA, sin cuenta, sin el permiso de rastreo de Apple). `distinct_id` es ese id (sin `$device_id`).
- **Nunca se manda:** texto libre, código postal, nombres, productos escritos por la persona, datos de tarjetas, cuáles son las alergias o la celiaquía (es dato de salud: solo va `allergens_count`, y si hay alguna no va `recipes`: una semana entera sin gluten la delata; por lo mismo, `Recipe Viewed` no dice si el plato estaba fuera de lo que esa casa come, ni `Recipe Library Viewed` cuántos había afuera) ni la IP para ubicar a nadie (`ip=0`). Sí: ids de recetas, ingredientes, súper y bancos, la dieta, cantidades, rangos y montos.
- **Se puede apagar.** Vos › App › «Compartir datos de uso» (prendido por defecto). Apagado no sale nada y la cola se borra.
- **«Borrar mis datos»** manda `Data Wiped`, espera hasta 1,5 s a que salga y después cambia el id anónimo y la fecha de primera apertura: el teléfono pasa a ser un usuario nuevo, que manda en el momento `App Opened` con `source` = reset e `is_first_open` = true. Si no hay red, `Data Wiped` queda en la cola con el id viejo y sale después. La elección de «Compartir datos de uso» **sobrevive al borrado**: está en `que-como-keep:analytics-opt-out`, fuera del prefijo `que-como:` que borra `wipeAll` (`src/lib/storage.ts` › `SURVIVES_WIPE`). Quien dijo que no, no vuelve a ser medido por borrar sus datos.
- **En desarrollo (`__DEV__`) y sin token no sale nada.**
- **Solo manda el canal `production`.** Los builds de TestFlight (canal `preview`) y los builds sin canal no mandan eventos, para que los teléfonos de prueba no se mezclen con los números reales (`SENDING_CHANNELS` en `src/lib/analytics/client.ts`). Tampoco crean el id anónimo ni muestran la pregunta de PMF.

### Etiqueta de privacidad de la App Store

En App Store Connect › Privacidad de la app, declarar:

- **Datos de uso › Interacción con el producto:** se usan para *Analítica*. No vinculados a la identidad. No se usan para rastreo.
- **Identificadores › ID del dispositivo** (el id anónimo al azar): se usa para *Analítica*. No vinculado a la identidad. No se usa para rastreo.
- **Otros datos** (el resumen del hogar: integrantes, dieta, presupuesto, días, súper; y el banco de la promo abierta): se usan para *Analítica*. No vinculados a la identidad. No se usan para rastreo.
- **Diagnóstico › Otros datos de diagnóstico** (`Error Screen Shown`, `Store Fetch Failed`): se usan para *Analítica*. No vinculados a la identidad. No se usan para rastreo.

Con `ip=0` no hay ubicación, ni aproximada: no hace falta declararla.

No hace falta `NSUserTrackingUsageDescription` ni el pedido de ATT: no hay IDFA ni cruce con datos de terceros.

## Configurar el token

El cliente lee dos variables, que Metro mete en el bundle al compilar:

| Variable | Para qué |
|---|---|
| `EXPO_PUBLIC_MIXPANEL_TOKEN` | El token del proyecto de Mixpanel (Settings › Project settings). No es un secreto: viaja en la app. Sin él no se manda nada. |
| `EXPO_PUBLIC_MIXPANEL_API_HOST` | Opcional. `https://api.mixpanel.com` por defecto; `https://api-eu.mixpanel.com` si el proyecto se creó con residencia de datos en la UE (con el host equivocado, Mixpanel descarta los eventos). |

Como variables de entorno de EAS, para preview y production (el mismo valor en los dos: `pnpm update:prod` republica en production el bundle que se probó en preview, con las variables de preview; el token no distingue TestFlight de la App Store, así que solo el canal `production` manda eventos):

```sh
pnpm exec eas env:create --name EXPO_PUBLIC_MIXPANEL_TOKEN --value <token> --environment preview --environment production --visibility plaintext
```

(En eas-cli 27, `env:create` avisa que está deprecado; `eas env:set` lleva los mismos flags y además actualiza el valor si ya existe.)

- Los OTA las toman solos: `scripts/update-ota.sh` corre `eas update --environment <preview|production>`.
- Las builds también: los perfiles de `eas.json` dicen su `environment` (sin eso, EAS usa `production` para una build `distribution: store`, también la de preview).
- Después de crearla, el próximo merge a `staging` publica un OTA con el token. Los builds del canal `production` empiezan a mandar al recibirlo; los de TestFlight (canal `preview`) no mandan nunca.

## Ver los eventos en desarrollo

En `__DEV__` no sale nada: cada evento se escribe en la consola de Metro como `[analytics] <evento> { …propiedades }` (y `[analytics] $set` para el perfil). Sirve para revisar que un evento sale una vez y con lo que tiene que llevar.

Para probar contra Mixpanel de verdad: una build de perfil `production` (la de TestFlight con perfil `preview` y una build de release local no mandan: no están en el canal `production`). En Mixpanel, *Events* muestra los eventos en vivo.

## Tests

- `src/lib/analytics/__tests__/client.test.ts`: la cola, los lotes, lo que se guarda, qué se reintenta y qué se descarta, el opt-out, el id que rota y que no sale nada sin token ni en desarrollo.
- `src/lib/analytics/__tests__/client-http.test.ts`: el cliente contra un server HTTP local, con el formato que espera Mixpanel.
- `src/lib/analytics/__tests__/instrumentation.test.ts`: las acciones clave emiten su evento.
- `src/lib/analytics/__tests__/docs.test.ts`: este documento lista todos los eventos del catálogo.
- `src/lib/__tests__/pmf-survey.test.ts`: cuándo se puede hacer la pregunta de PMF.
