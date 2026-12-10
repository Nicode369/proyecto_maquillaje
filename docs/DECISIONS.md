# Decisiones técnicas y de diseño (con su por qué)

Para no re-descubrir por qué el código es así. Stack/convenciones básicas en `AGENTS.md`.

## Base de datos y conexión

- **App usa el pooler** (`DATABASE_URL` vía `astro:env/server` en `src/lib/db.ts`).
  El host **directo** (`DATABASE_URL_UNPOOLED`) dio timeout (ETIMEDOUT) una vez →
  para scripts de limpieza/consulta usar **también el pooler**.
- Scripts (`db:init`/`db:seed`/respaldo/restauración) usan
  `DATABASE_URL_UNPOOLED ?? DATABASE_URL`; los npm scripts cargan `.env` con
  `node --env-file-if-exists=.env`.
- `gastos` **no tiene columna `activo`** (soft-delete solo en `productos`).
- `::float8`/`::int`/`::text` en todo SQL (Neon devuelve strings sin cast).
- `sql.transaction` solo en `createVenta` (venta + items + stock en un solo paso).

## Entornos (.env y .env.demo)

- **Separados por archivo y por modo**, no con `.env.local`:
  - `.env` → producción / local con datos reales (`npm run dev`).
  - `.env.demo` → demo (base ficticia + `DEMO_MODE=true`; `npm run dev:demo`,
    que ejecuta `astro dev --mode demo`).
  - En Vercel cada proyecto tiene sus propias variables; `DEMO_MODE` y
    `DEMO_RESET_DATABASE_URL` **solo** en el proyecto demo.
- `.env.local` es solo para overrides de la máquina y está ignorado por git;
  **nunca** se usa para alternar demo/producción (antes lo hacía y provocó el
  incidente del secreto expuesto).
- Plantillas versionadas: `.env.example` (producción) y `.env.demo.example`
  (demo). Los archivos reales nunca se commitean.
- El reset del demo es **manual** y no usa GitHub Actions: se hace con el botón
  “Restaurar demo” del panel o con `npm run demo:reset -- --confirm`. Se eliminó
  el workflow (antes con cron cada 6 h) para evitar notificaciones de Actions; los
  deploys los maneja Vercel con su integración de Git.

## Integridad de datos y errores

- **Stock atómico**: `productos.stock` tiene `CHECK (stock >= 0)`. La venta descuenta
  sin `WHERE stock >= cantidad`; si otra venta dejó el stock corto, el CHECK aborta
  **toda** la transacción (antes la venta se guardaba y el `UPDATE` no descontaba nada).
  La violación del CHECK se traduce a **409** con mensaje claro (probado con dos ventas
  simultáneas: una 302, otra 409 y stock correcto).
- **Anular/reactivar en una sola sentencia**: CTE que actualiza la venta y, solo si
  cambió de estado (`NOT anulada` / `anulada`), ajusta el stock con `RETURNING`.
  Un doble click ya no restaura/descuenta dos veces.
- **Abonos sin sobrepago**: `pg_advisory_xact_lock(hashtext(venta_id))` serializa los
  abonos de una misma venta y el `INSERT ... SELECT` revalida el saldo dentro de la
  transacción. Antes la validación quedaba fuera del INSERT (carrera con doble submit).
- **Fechas**: `src/lib/fechas.ts` valida que la fecha exista en el calendario
  (`2026-02-31` ya no llega a Postgres como error 500).
- **Errores de negocio con su HTTP**: `src/lib/errores.ts` (`fallo()`) lanza
  `ActionError` → 400 datos inválidos, 404 no existe, 409 conflicto (stock, saldo,
  venta anulada). El 500 queda solo para fallos reales del servidor.

## Fechas y zona horaria

- **Todo se calcula en `America/Bogota`**, no en la zona del proceso: `hoyISO()` y
  `mesISO()` usan `Intl.DateTimeFormat` con `timeZone`, y los formateadores de
  fecha también. En Vercel (UTC) el día/mes cambiaría a las 7:00 p. m. de Colombia
  si se usara la zona del servidor.
- **`ventas.hora_registro` es `time`**: Postgres lo entrega como
  `HH:MM:SS.ffffff` (microsegundos). `formatHora` acepta ambos formatos y muestra
  12 h con `a. m.`/`p. m.`; si es `null` (ventas anteriores a la columna), se usa
  `created_at`.
- `serieMensual()` parte del mes actual de Colombia para no correr el rango del
  gráfico a fin de mes en Vercel.

## Crédito y abonos (ventas fiadas)

- `ventas.credito boolean` + tabla `abonos (venta_id FK CASCADE, fecha, monto>0, notas)`.
- **El saldo nunca se almacena**: se calcula en cada query
  (`GREATEST(total − SUM(abonos), 0)` vía LEFT JOIN LATERAL) — sin desincronización
  y la escala es minúscula.
- **Reglas de negocio**: a crédito exige clienta (deuda anónima no tiene sentido);
  anular una venta con abonos queda **bloqueada** (hubo plata real de por medio);
  `registrarAbono` valida `monto ≤ saldo` en el servidor.
- **Anular vs borrar** (2026-10-20, ampliado 2026-10-28): el borrado físico de
  ventas ya existe, pero **no reemplaza a "Anular"**. "Anular" marca
  `anulada=true` (restaura stock, sale de KPIs) y deja constancia en el historial;
  "Reactivar" deshace la anulación (re-descuenta stock con guard de disponibilidad).
  "Eliminar" (icono de basura) borra la venta definitivamente y **restaura el stock
  en la misma sentencia atómica**: si ya estaba anulada no vuelve a sumar inventario
  (evita la doble restauración) y se bloquea cuando hay abonos (plata real cobrada).
  Motivo: la usuaria pidió poder limpiar ventas cargadas por error sin dejar basura
  en el historial; "Anular" sigue siendo la vía contable y reversible. Ambos botones
  piden confirmación y dejan un toast con el resultado.
- **Ingresos = caja** (corregido 2026-10-20): el KPI Ingresos y la serie mensual suman
  **solo lo cobrado**: ventas de contado (total, en su fecha) **+ cada abono** (en la
  fecha del abono). Una venta fiada NO suma ingreso al crearse; suma cuando cobra.
  Antes el total fiado inflaba el mes de la venta y los abonos no sumaban nunca.
- UI: badge `wine` "Crédito · debe $X" en listas, "Debe" en clientas, celda
  "Por cobrar" (total global, sin filtro de mes) en la tira de KPIs de la home,
  y desglose Total → Abonado → Saldo en el tfoot del detalle.

## Respaldo y exportación

- **JSON completo** (`/respaldo.json` + `scripts/db-backup.mjs`): incluye clientes,
  productos con imágenes base64, ventas, ítems, abonos y gastos; `version: 1` para poder
  validar el formato al restaurar. No incluye `login_attempts` (efímera).
- **Restaurar es destructivo**: `db-restore.mjs` exige `--reemplazar`, valida versión y
  columnas, hace `TRUNCATE ... RESTART IDENTITY CASCADE` + INSERTs en una sola
  transacción (orden por FKs). Sin `pg_dump` disponible, el JSON es la copia portable.
- **Excel XLSX** (`/exportar/[tabla]`): allowlist explícita de las 5 tablas; se genera
  un `.xlsx` real con `write-excel-file` (JS puro, apto para Vercel). La cabecera queda
  fija (fondo blush `#f3c9d9`, texto tinta `#2a1b20`, negrita y borde), con anchos de
  columna, cifras COP con formato `"$"#,##0`, fechas como `dd/mm/yyyy` (texto, para
  evitar corrimientos de zona horaria) y celdas de texto forzadas a `String` (un valor
  que empiece con `= + - @` no se interpreta como fórmula). En productos se exportan
  solo precios unitarios (compra, venta y margen); en ventas, "Abonado" es
  `total − saldo` solo si es crédito, y "Saldo" 0 si es de contado.
- **Privacidad**: ambos endpoints viven detrás del middleware; no se enlazan desde
  fuera del panel. Los respaldos locales van a `backups/` (ignorado por git).
- **Límite de Vercel**: el JSON con muchas imágenes base64 puede acercarse al tamaño
  máximo de respuesta de una función; por eso `db:backup` (local) sigue siendo la copia
  robusta y `/respaldo.json` el atajo desde el navegador.

## Listas largas y guardas

- **Paginación de 50** en ventas y gastos: el `COUNT(*)` se hace con los mismos filtros
  y el `LIMIT/OFFSET` reemplaza el tope fijo anterior (200/300). La página se clampea
  al total real para que `?pagina=999` no muestre una lista vacía. El header usa el
  total real, no `lista.length`.
- **Productos: 24 por página** (no 50): cada fila/tarjeta lleva imagen y datos de
  margen; 24 mantiene el peso y el scroll razonables. `contarProductos()` usa los
  mismos filtros que `listProductos()`; los enlaces preservan `q`, `categoria`,
  `stock`, `inactivos` y `pagina`; cambiar un filtro no manda `pagina` y vuelve a 1.
  Las imágenes de producto llevan `loading="lazy"` y `decoding="async"`.
- **Buscador de productos en “Nueva venta”**: un `<select>` nativo con decenas de
  opciones es difícil de recorrer; se reemplazó por un combobox que filtra en el
  cliente por nombre, marca o categoría (sin acentos), muestra máx. 50 resultados y
  navega con flechas/Enter/Escape. El ID se guarda en un input oculto; la opción
  “Servicio personalizado” limpia el producto y el precio. Es suficiente para el
  catálogo actual (decenas/cientos); si crece a miles, mover la búsqueda a un
  endpoint del servidor. El total solo suma líneas con descripción y cantidad ≥ 1,
  para que coincida con `items_json`.
- **Ventas anuladas cuentan para paginar** (son historial visible), pero no para el
  monto facturado (`totalesVentas` las excluye); el header muestra ambos datos.
- **Clientas con deuda no se eliminan**: el guard vive en la action (autoridad) y la UI
  oculta el botón mostrando el saldo; el mensaje usa `formatCOP`. La FK de ventas es
  `ON DELETE SET NULL`, así que sin el guard se perdería la asociación histórica.
- **Stock bajo**: `countStockBajo()` (activos con `stock <= stock_minimo`) se consulta
  en `DashboardLayout` y se pasa al `Sidebar`; el badge se oculta si es 0.

## Rate limit y security headers

- **Rate limit por IP en DB** (`login_attempts(ip, ts)`), no in-memory: en serverless
  (Vercel) la memoria no sobrevive entre invocaciones ni entre instancias. Máx.
  5 intentos fallidos / 15 min; al acertar se limpia la IP; INSERT purga filas >1h.
- IP desde `x-forwarded-for` (primer hop) con fallback a `clientAddress`.
- **Security headers** en el middleware vía wrapper `conSeguridad()` (también en
  redirects): `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin` y `X-Robots-Tag: noindex, nofollow`.
  **Sin CSP**: rompería los scripts inline de Chart.js.
- **Panel fuera de buscadores**: `public/robots.txt` con `Disallow: /` + el header
  `X-Robots-Tag` en todas las respuestas (el header es la garantía real; el archivo
  solo evita el rastreo). `/robots.txt` está en `RUTAS_PUBLICAS` y tiene que existir.

## Auth y logout

- Cookie `panel_session`: `httpOnly`, `sameSite=lax`, `path=/`, 14 días; HMAC-SHA256
  con `SESSION_SECRET` (`src/lib/auth.ts`). `secure` solo en PROD.
- `src/actions/sesion.ts` → `exigirSesion()` es el guard para handlers de actions
  (lanza `ActionError UNAUTHORIZED`); el middleware protege las rutas de página.
- **Logout = endpoint de página `POST /logout`** (`src/pages/logout.astro`), NO una action.
  Motivos (Astro 7.4.1):
  1. Las actions **no pueden devolver `Response`/redirect** → `AstroActionError` (500).
  2. `getActionResult` + `Astro.redirect` en el frontmatter de un **layout** falla con
     `ResponseSentError` (el stream de respuesta ya arrancó) → 200 "muerto" en el navegador.
  3. El form HTML estándar (`method=POST action=/logout`) funciona con y sin JS.
- El e2e exige `302|303` con `Location: /login` (antes aceptaba 200 = falso pass).

## Paleta (tokens `@theme` en `src/styles/global.css`)

| token | hex | uso |
|---|---|---|
| paper | `#fbf3f4` | fondo de contenido |
| surface | `#fff9fa` | cards/tablas |
| ink | `#2a1b20` | texto principal |
| ink-muted | `#7a5f66` | texto secundario sobre claro |
| hairline | `rgba(42,27,32,0.12)` | bordes finos sobre paper/surface |
| wine | `#bd3f66` | acento primario: links, foco, texto activo, hairlines sobre blush |
| wine-soft | `#fce8ee` | fondos suaves, selección |
| pink / pink-hover | `#ee8db1` / `#ea7fa4` | relleno de botones primarios **con texto ink** (7:1) |
| rose | `#e8a2b8` | pétalos, toques suaves |
| blush | `#f3c9d9` | **sidebar + topbar** (navbar rosada, decisión del usuario) |
| espresso | `#4c2e3d` | panel izquierdo del login desktop (único bloque oscuro) |
| espresso-muted | `#cdb4be` | texto sobre espresso |
| gold / sage / ochre / danger | `#a67c00` / `#3e6b4f` / `#a1650f` / `#9e2b25` | badges de stock/estado |

Reglas de contraste sobre blush (`#f3c9d9`): texto inactivo `ink/70` (~5:1), secundario
`ink/75` (~5.3:1), item activo `bg-white/75 text-wine` (~4.7:1), hairlines `border-wine/15`.

Otras reglas de diseño:
- Botones primarios = rosa con **texto tinta** (nunca texto blanco sobre rosa claro).
- Hairlines en vez de sombras fuertes; radii: Button `rounded-full`, Card/contenedores `rounded-xl`,
  Input/Select `rounded-lg`, Badge `rounded-full`.
- Sin gradientes en tipografía; iconos solo lucide o SVG propio; ornamentación = flor de marca.

## Marca y tipografía

- **Producción (J&M Beauty)**: `Marca.astro` muestra el logo completo
  `public/marca/logo-jm-*.webp` con `srcset`: login 200–220 px, sidebar 144 px y
  topbar móvil 32 px de alto. Se usa completo para no recortar la M ni “Beauty”.
  El PNG original queda como fuente en `src/assets/marca/logo-jm.png` y no se sirve.
- **Demo (Demo Studio)**: `ES_DEMO` mantiene la flor `/logo.svg` + wordmark Fraunces
  (`tono="claro"` sobre espresso); el demo nunca muestra el logo J&M.
- `getMarca()` usa `BRAND_NAME` (default `J&M Beauty`); `.env.demo` lo sobreescribe a
  `Demo Studio`. De ahí salen recibos, respaldo JSON y exportaciones.
- Títulos de página: `${título} · Maquillaje` (en `BaseLayout`/layouts).
- **Wordmark del demo sobre fondo oscuro**: `tono="claro"` (paper + rose). Sobre
  espresso da 10.9:1 y 5.8:1; la variante tinta daba 1.38:1 y Lighthouse la marcaba
  como inaccesible. El `tono` por defecto sigue siendo tinta para sidebar y login móvil.
- **Logo J&M**: se usa completo y centrado en login (200–220 px), sidebar (144 px)
  y topbar móvil (32 px de alto). El recorte del monograma se descartó porque cortaba
  la M y “Beauty”. Se conserva la transparencia y se redondea con `rounded-xl`.

## Login mobile

- `AuthLayout`: `main` con `flex-col` (¡row rompía el footer!), `min-h-dvh` (no `screen`),
  safe-area con `env(safe-area-inset-bottom)` + `viewport-fit=cover`.
- Capa de fondo: gradiente `.fondo-polvo` **sobre `main`** (visible también en desktop);
  pétalos solo mobile (`lg:hidden`) con keyframe
  `deriva` (custom props `--dur/--delay/--dy/--dr/--r0`), entrada `.entrada` 450ms.
  `prefers-reduced-motion` global + explícito en el componente.
- Textos sobre el gradiente (footer) en `ink/75` — `ink-muted`
  cae a 4.2:1 sobre `#f6d3e0` (detector).
- El watermark del login se **quitó** (detector: raster invisible = "compliance token");
  la identidad desktop la carga el panel espresso.

## Imagen de productos

- Columna `productos.imagen text` (base64 data-URL en Postgres; validate
  `data:image/(jpeg|jpg|png|webp);base64,` máx ~1.4MB en zod → error 400.
- Resize client-side en canvas: máx 800px, JPEG calidad 0.82 (`SubirImagen.astro`).
- El input **no** lleva `capture`: sin ese atributo el selector nativo del
  sistema ofrece cámara **y** galería (iOS: Cámara / Biblioteca / Buscar;
  Android: Cámara / Galería / Archivos). Con `capture` se saltaba la galería.
  `accept="image/*"` a propósito: restringir los tipos puede hacer que Android
  deje de ofrecer la cámara en el selector.

## Avisos y notificaciones

- **Mensajes de error de formularios/listados**: componente `Alert.astro`
  (variantes `danger|success|warning|info`, icono lucide, `compact` para
  espacios chicos). Reemplaza los bloques `role="alert"` repetidos. El cuerpo
  usa el color de la variante (danger/sage/ochre; info en tinta).
- **Confirmaciones destructivas**: `ConfirmDialog.astro`, un único `<dialog>`
  nativo montado en `DashboardLayout`. Los botones llevan `data-confirm`
  (mensaje), `data-confirm-titulo`, `data-confirm-ok` y opcional
  `data-confirm-peligro="false"` (botón rosa en vez de rojo). El script
  delegado en `document` previene el submit, abre el modal y, al aceptar,
  hace `form.requestSubmit()`. Nunca más `confirm()` nativo.
- **Éxitos post-redirect (PRG)**: cookie flash `maquillaje_flash` (httpOnly,
  SameSite=Lax, 60 s) con `{tipo, texto}` en JSON; se escribe con
  `ponerFlash(Astro.cookies, …)` justo antes de `Astro.redirect` y
  `DashboardLayout` la lee con `leerFlash`, pinta un `Toast` flotante y la
  borra. Evita `?aviso=` en la URL (el de productos se migró a flash).
- **Toast**: aparece debajo del topbar (`top-14`), borde `wine/90` para
  combinar con `ConfirmDialog`. Tres capas decorativas puramente CSS:
  barrido de brillo interior una sola vez (0.9 s), luz que recorre el borde
  con `conic-gradient` + máscara de anillo en bucle de 3 s (`@supports`
  desactiva el efecto si no hay `mask-composite`), y barra de vida de 4.5 s
  que se pausa/reinicia con el hover en sincronía con el autocierre.
  `prefers-reduced-motion` desactiva las tres capas. El `ConfirmDialog`
  comparte el borde luminoso en bucle y el barrido al abrir (sin barra de
  vida: no se autocierra).
- Cualquier confirmación nueva: usar `data-confirm*`, no `onclick`.
- Cualquier error nuevo: usar `<Alert>`, no repetir clases a mano.

## Git

- **Ningún `.env` real se hace stage** (verificar con
  `git diff --cached --name-only | grep -E '^\.env'`; solo se permiten
  `.env.example` y `.env.demo.example`).
- `.vercel/` está en `.gitignore` (se regenera en cada deploy); no se commitea.
- Autor: `git -c user.name="nicode" -c user.email="nicode@users.noreply.github.com" commit …`.
- **Historial**: `.env.local` estuvo expuesto en el repo público. Se reescribió el
  historial con `git filter-branch --index-filter 'git rm --cached --ignore-unmatch
  .env.local' --prune-empty -- --all` y force-push. Como el secreto ya había sido
  público, además se **rotó** la contraseña del rol demo y el `SESSION_SECRET`
  demo (pendiente actualizar el proyecto demo de Vercel).

## Importar mercancía pegando una lista

- **Formato canónico**: `#	Producto	Cant.	Compra unit.	Venta sugerida	Marca	Categoría`
  (TSV). Es el que produce la IA con el prompt de la página; el parser además acepta
  CSV, punto y coma, tablas Markdown y bloques de código, para no depender de una IA.
- **Pegar en un textarea, no subir archivo**: la amiga ya usa listas generadas en el
  chat; evita permisos de archivos, tipos MIME y errores de Excel. El texto nunca sale
  del navegador hasta confirmar.
- **Coincidencia por nombre normalizado** (minúsculas, sin tildes ni espacios
  repetidos): decide si suma stock (`stock + cantidad`) o crea un producto. La vista
  previa muestra “Nuevo” o “Suma +N” y el stock resultante; los nombres repetidos en
  la lista bloquean la importación.
- **`stock_minimo = 1` fijo** para lo importado (decisión de la usuaria: no quiere
  configurar mínimos producto por producto).
- **Gasto opcional marcado por defecto**: el total invertido se registra como gasto
  `Mercancía` con fecha de Colombia (`now() AT TIME ZONE 'America/Bogota'`), en la
  misma transacción que los productos. Se puede desmarcar si la compra ya está
  registrada.
- **Una transacción para todo** (`sql.transaction`): si falla un producto o el gasto,
  no queda stock a medias. Límite de 500 filas por envío.
- **Sin cambios de esquema**: se reutilizan `productos` y `gastos`; las imágenes de
  productos existentes se conservan al actualizar.
