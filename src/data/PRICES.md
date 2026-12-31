# Cómo se calibraron los precios (`estPriceArs`)

Los precios de `ingredients.json` son estimaciones de góndola por **pack** (o por kg en los productos `soldByWeight`). Sirven como respaldo cuando no hay precios en vivo.

## Fuente y fecha

- **Fecha de calibración:** 2026-10-29.
- **Fuente:** API pública de catálogo de Carrefour Argentina (VTEX, sin login):
  `https://www.carrefour.com.ar/api/catalog_system/pub/products/search?ft=<término>&_from=0&_to=4`,
  leyendo `items[0].sellers[0].commertialOffer.Price`.
- Se consultaron más de 100 términos genéricos (leche, arroz, fideos, harina, huevos, carnes por kg, verduras por kg, enlatados, lácteos, tapas, pan, etc.).

## Cómo se pasaron a precio del catálogo

1. **Marcas blancas y primeras marcas baratas primero.** Para cada ingrediente se tomó el precio típico de la opción genérica o de segunda marca, no el más caro de la góndola.
   Ejemplos observados el 2026-10-29:
   - Leche entera 1 L: $1.940 (sachet) a $2.860 (larga vida) → $2.400.
   - Arroz largo fino 1 kg: $1.899 a $2.400 → $2.100.
   - Harina 000 1 kg: $1.039 a $1.250 → $1.150.
   - Huevos blancos x12: $4.310 → $4.300.
   - Puré de tomate 520 g: $859 a $1.529 → $1.300.
   - Tapas de empanadas x12: $1.625 → $1.700.
   - Tapas de pascualina x2: $1.811 a $2.509 → $2.000.
   - Pan rallado 500 g: $1.429 a $1.549 → $1.500.
   - Manteca 200 g: $3.750. Crema de leche 200 ml: $2.137 a $3.690 → $2.850.
2. **Productos por kg** (`soldByWeight: true`, pack 1000 g): se usó el precio por kg publicado.
   Papa $3.290 a $3.990, cebolla $3.999, zanahoria $1.990, zapallo anco $3.890, tomate $4.999 a $5.999, berenjena $4.299, brócoli $4.599, batata $4.899, nalga $16.990, bife de chorizo $24.500+, pechuga $7.290, muslo $4.890 (pata muslo con hueso $5.200), bondiola de cerdo $10.500, queso cremoso $13.260 a $16.610, muzzarella $18.730.
3. **Productos sin dato directo** (se estimaron escalando contra los vecinos del mismo rubro, ver abajo).

## Estimados sin verificación directa

Se escalaron de forma consistente con el resto, así que conviene revisarlos cuando haya precios en vivo:

- `tofu` ($4.800 por 300 g), `leche-coco` ($3.800 por 400 ml) y `arroz-arborio` ($8.000 por 500 g; Carrefour mostraba $8.950 por 500 g de una marca premium sin TACC).
- `merluza-filet` ($20.000/kg): entre el medallón ($12.100/kg) y el filet empanado a la romana ($20.499/kg) y el filet natural congelado ($24.000/kg equivalente).
- `salmon-filet` ($43.000/kg): filet de salmón rosado Mercado del Mar $42.999/kg.
- `chorizo-colorado` ($17.990/kg), `jamon-cocido` ($32.000/kg) y `panceta-ahumada` ($29.000/kg): precios de mostrador publicados por Carrefour.
- `carne-estofado` ($13.990/kg): roast beef de novillo publicado a $13.990/kg.
- `carne-picada` ($10.500/kg): picada de novillo $9.500/kg y picada especial $12.990/kg.
- Hierbas (`perejil`, `albahaca`, `cebolla-verdeo`, `acelga`, `espinaca`) y `ajo`: precio del atado/cabeza dividido en un pack en gramos aproximado.

## Regla de consistencia

- Si un producto se vende por peso en mostrador (carne, fiambre, verdura, quesos), `pack` es 1000 g y el precio es por kg.
- Si se vende por envase (lácteos, enlatados, secos), `pack` es el envase estándar más común y el precio es el del envase.
- Los precios se mueven rápido: tratarlos como orden de magnitud para ordenar `costTier` y presupuestar, no como cotización exacta.

## `costTier` de recetas

Se calculó con estos precios: costo por porción (cantidades × precio por unidad de pack).
- Tier 1 (económico): menos de ≈ $2.700 por porción.
- Tier 2 (medio): de ≈ $2.700 a ≈ $4.300.
- Tier 3 (premium): más de ≈ $4.300.

## Recalibración con precios en vivo (2026-10-29)

`node scripts/calibrate-prices.mjs --write` resolvió un pack de cada ingrediente en Coto, Carrefour, Día y Jumbo con `resolveCart` (el mismo código que corre en el teléfono), normalizó cada producto elegido al tamaño de pack del catálogo y tomó la mediana (mínimo 2 súper; solo cambia si difiere más de 10 %). Cambiaron 48 precios. Dos outliers se fijaron a mano: chorizo colorado ($ 21.000/kg; la mediana se iba a chorizo riojano premium) y leche de coco ($ 5.200; solo 2 muestras, una era otro producto).

Correr de nuevo cada mes: la inflación ronda 2 % mensual.

## Desde diciembre de 2026: estimados semanales

Estos valores son el piso que viaja en cada OTA. La app usa antes el feed semanal que publica la Raspberry Pi (`estimates/v1.json`, mismo método que `calibrate-prices.mjs`, con ±35 % por semana como máximo): ver `services/promos/README.md`, «Salud de súpers». Un feed nuevo se usa desde el próximo arranque, así que la primera sesión de quien instala corre con estos valores: conviene recalibrarlos cada tanto.
