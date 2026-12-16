# Lista de precios: qué se importó de Housecall Pro

Documento para el dueño. Explica, en palabras sencillas, cómo pasó la lista de precios de
Housecall Pro a la aplicación, qué decisiones tomamos y qué conviene revisar.

## 1. Resumen

- Se cargaron **420 artículos**: **132 servicios** y **288 materiales**, exactamente los que están en
  los dos archivos exportados de Housecall Pro (`services.csv` y `materials.csv`, diciembre 2026).
- Esos dos archivos **tienen los costos de la empresa**, por eso **no se guardan en el repositorio**
  (están en `.gitignore`). Viven en la carpeta `apps/api/src/db/seed-data/housecall/` de la
  computadora donde se corre la carga (o en la carpeta que indique la variable `PRICEBOOK_DIR`).
  En el servidor (Render) no están: los datos ya quedan en la base de datos.
- Los **nombres y descripciones en español** sí están en el repositorio
  (`apps/api/src/db/seed-data/housecall/translations.json`, sin precios ni costos). Los escribió el
  equipo de desarrollo; **el negocio todavía no los revisó** (ver sección 10).
- La carga se puede repetir sin miedo: cada artículo se reconoce por su identificador de
  Housecall Pro. Al repetirla solo se agregan los que falten; **nunca pisa precios, costos o
  estados que el dueño haya cambiado en la app**, salvo que se pida expresamente
  (`force`, sección 9).
- Los **impuestos quedan en "no" para todo** (así vienen en los archivos y así lo pidió el dueño:
  "los impuestos vienen después"). El cargo de diagnóstico tampoco cobra impuesto.

## 2. Conteo por categoría

| Categoría en la app | Artículos | De dónde vienen |
| --- | ---: | --- |
| Materiales (`material`) | 288 | Todo `materials.csv` |
| Reparación (`repair`) | 67 | Electrical, Refrigerant, Motors & Airflow, Blower Motors, Compressors, Major Components, Furnace, Fan Belts, Heat Exchangers, Coils, Condenser, General Maintenance & Controls |
| Mantenimiento (`maintenance`) | 14 | Limpiezas, inspecciones, puestas a punto, Cold Snap, Storm Shield |
| Instalación (`installation`) | 13 | System Installation, New Systems, "Install Condensers" |
| Drenaje (`drainage`) | 12 | Condensate Drain y lo de "Condensate & Indoor Air" que habla de drenaje |
| Ductos (`ductwork`) | 7 | Ductwork y todo lo que dice "duct" en el nombre |
| Calidad del aire (`air_quality`) | 6 | UV, IAQ, purificación, filtro media, mejora de calidad del aire |
| Termostatos (`thermostat`) | 6 | Thermostats & Controls y todo lo que dice "thermostat" |
| Diagnóstico (`diagnostic`) | 4 | Diagnostic Service (Residential), (Residential Emergency), Diagnostic / Estimate Visit, After-Hours Dispatch Fee |
| Comercial (`commercial`) | 2 | Diagnostic Service (Commercial) y (Commercial Emergency) |
| Otros (`other`) | 1 | Seal Attic and Crawlspace |
| **Total importado** | **420** | |

Además siguen los artículos propios del negocio que ya existían: **Deep Freeze** (mensual y equipo
adicional), **Glacier** (comercial, por contrato), **Cold Snap** y la **visita de diagnóstico**
(estos dos últimos se actualizaron con los datos de Housecall, no se duplicaron). Los 10 artículos
"de arranque" que traía la app como relleno (capacitor, contactor, motor, mano de obra, limpieza de
drenaje, bomba de condensado, refrigerante por libra, filtro, termostato, luz UV) quedaron
**inactivos** porque la lista real los reemplaza. Si alguno ya estaba en un presupuesto o factura,
se deja activo.

## 3. Cómo se asignaron las categorías

Housecall Pro tenía 21 categorías de servicios; la app usa 12 más generales. Las reglas, en orden:

1. **Cold Snap** → mantenimiento. **After-Hours Dispatch Fee** → diagnóstico (ver nota abajo).
2. Si el nombre dice **"Commercial"** → comercial.
3. Categorías de Housecall **"Repair Services"** y **"Diagnostic & Tune-Up"** → diagnóstico.
4. **"System Installation"** y **"New Systems"** → instalación.
5. Por el nombre: **duct** → ductos; **thermostat** → termostatos; **drain / condensate** → drenaje;
   **air quality, IAQ, UV, purifier, dehumidifier, media filter** → calidad del aire;
   **attic / crawlspace** → otros; **Install Condensers** → instalación.
6. **"Ductwork"** → ductos; **"Condensate Drain"** → drenaje; **"Condensate & Indoor Air"** → calidad
   del aire; **"Thermostats & Controls"** → termostatos.
7. Si el nombre habla de **limpiar, inspeccionar, lavar, puesta a punto, mantenimiento, protección o
   cambio de filtro de aire** → mantenimiento.
8. Todo lo demás → reparación.

Cada servicio guarda además la categoría original de Housecall como **subcategoría** (por ejemplo
"Blower Motors", "Coils"), y cada material guarda su `subcategory_1` ("Dual run capacitor",
"Pleated filters 1 in"; cuando venía vacía se usa la categoría: "Chemicals", "Refrigerant",
"Shop Supplies"…). En la app la lista se agrupa por categoría y luego por subcategoría; las
subcategorías vienen en inglés tal como estaban en Housecall.

Correspondencia completa (categoría de Housecall → categorías de la app, con cuántos cayeron en cada una):

| Housecall Pro | En la app |
| --- | --- |
| Blower Motors (4) | reparación 3, mantenimiento 1 (Clean Blower Motor) |
| Coils (8) | mantenimiento 5, reparación 3 |
| Compressors (5) | reparación 5 |
| Condensate & Indoor Air (7) | drenaje 5, calidad del aire 2 |
| Condensate Drain (7) | drenaje 7 |
| Condenser (7) | reparación 6, instalación 1 (Install Condensers) |
| Diagnostic & Tune-Up (3) | diagnóstico 2 (Diagnostic / Estimate Visit, After-Hours Dispatch Fee), mantenimiento 1 (Cold Snap) |
| Ductwork (4) | ductos 4 |
| Electrical (15) | reparación 14, mantenimiento 1 (Storm Shield) |
| Fan Belts (3) | reparación 3 |
| Filters (6) | calidad del aire 3, ductos 2, mantenimiento 1 (Replace Air Filter) |
| Furnace (5) | reparación 2, calidad del aire 1, ductos 1, termostatos 1 |
| General Maintenance & Controls (10) | reparación 6, mantenimiento 2, termostatos 1, otros 1 |
| Heat Exchangers (3) | reparación 2, mantenimiento 1 |
| Major Components (6) | reparación 6 |
| Motors & Airflow (7) | reparación 5, mantenimiento 2 |
| New Systems (2) | instalación 2 |
| Refrigerant (12) | reparación 12 |
| Repair Services (4) | diagnóstico 2 (residencial), comercial 2 |
| System Installation (10) | instalación 10 |
| Thermostats & Controls (4) | termostatos 4 |

**Nota sobre diagnóstico y cargo fuera de horario.** El sistema cobra solo el diagnóstico y el
cargo fuera de horario cuando corresponde (reglas de precios). Para que nadie los agregue a mano a un
presupuesto y se cobren dos veces, están en la categoría "Diagnóstico", que el armador de
presupuestos no deja agregar. Los dos diagnósticos comerciales quedaron en "Comercial" (como
pide el nombre) y por ahora **sí** se pueden poner en un presupuesto; el cobro automático para
negocios no existe todavía (va por contrato).

## 4. Códigos

- **Servicios:** `S-` + el número al final del "task code" de Housecall, a 4 dígitos:
  `Replace Blower Motor_HVAC_SERVICE_0077` → **S-0077**, `Heating Repair_HVAC_SERVICE_70` → **S-0070**.
  Los 50 servicios sin número (o con un número ya usado, por ejemplo `_4` y `_004`) recibieron
  **S-9001 a S-9050** en el orden del archivo.
- **Materiales:** **M-0001 a M-0288** en el orden del archivo.
- Dos servicios tomaron el lugar de artículos que la app ya tenía, para no duplicar:
  "Cold Snap Premium Deep Wash" es **COLD-SNAP** y "Diagnostic / Estimate Visit" es **DIAG-RES**.
- Los códigos **no cambian** una vez creados, aunque se vuelva a importar.

## 5. Reglas de precios, costos, unidades y descuentos

- **Precios y costos** se tomaron tal cual ("$909.50" → 909.50). Ningún costo venía vacío; los
  costos de $0.00 se guardaron como $0.00 (ver sección 8).
- **Precio $0** quedó como está y el artículo **activo**: son los de "cotizar en sitio" (sección 7).
  En la app se muestran como "Cotizar en sitio" en lugar de $0.00.
- **Unidades:** Housecall traía `1`, vacío y `each` → **each**; `Sq. Ft.` → **sq ft**; `1 Gallon` →
  **gallon**; `12` → **pack of 12**; `2` → **pair**. El resto se mantuvo (system, visit, lb, 25 ft,
  roll, pair, pack, gallon, coil, ft, 10 ft, card, box, set, bag, sheet, job, 30 ct, 10-pack…).
  No apareció ninguna unidad desconocida.
- **Impuesto:** todo en "no" (decisión del dueño: los impuestos vienen después). Si un archivo
  trajera algún artículo en "sí", igual se importa en "no" y la carga lo avisa en la consola; cuando
  toque cobrar impuesto, se marca desde la app (Lista de precios) o con Exportar / Importar CSV.
- **Descuento de miembro (Deep Freeze, 10% en reparaciones):** aplica a todas las categorías
  **menos** diagnóstico, planes, instalación y comercial. O sea que sí aplica a reparaciones,
  mantenimientos, drenaje, ductos, calidad del aire, termostatos y materiales.
- **Descripciones:** se limpiaron los espacios y se quitaron los enlaces. Los enlaces a proveedores
  (Home Depot, Grainger, etc.) de 190 materiales pasaron a **notas internas**, que solo ve quien
  administra la lista de precios y nunca el cliente. 12 materiales tenían como descripción solo un
  enlace: quedaron sin descripción.
- **Números de parte:** 162 materiales traen número de parte; se guardó tal cual y se puede
  buscar por él.

## 6. Ajustes del negocio que salen de la lista

Al cargar la lista por primera vez (mientras los ajustes todavía estaban en sus valores de
fábrica) se guardaron estos valores en Ajustes. Si el dueño ya había cambiado alguno, no se toca nada.

| Ajuste | Valor | De dónde sale |
| --- | --- | --- |
| Cargo de diagnóstico residencial | **$105.93** | "Diagnostic / Estimate Visit" ($105.93), que coincide con la especificación y la página web ($99 + 7%) |
| Diagnóstico paga impuesto | **No** | Indicación del dueño: los impuestos vienen después |
| Cargo fuera de horario | **$175.00** | Página web y términos (y el artículo "After-Hours Dispatch Fee", $175). **No** se derivó del diagnóstico de emergencia de $350 |
| Diagnóstico comercial | **$450.00** | "Diagnostic Service (Commercial)" |
| Diagnóstico comercial de emergencia | **$600.00** | "Diagnostic Service (Commercial Emergency)" |

Los dos valores comerciales son campos nuevos en Ajustes (`commercialDiagnosticFeeCents`,
`commercialEmergencyDiagnosticFeeCents`). Por ahora **no se cobran automáticamente**: quedan
guardados para cuando se defina el cobro a negocios.

**Pregunta para el dueño (discrepancia en los archivos):**

> El archivo trae dos diagnósticos residenciales: "Diagnostic Service (Residential)" **$150**
> (costo $0) y "Diagnostic / Estimate Visit" **$105.93** (costo $60). La especificación y la web dicen
> $105.93 ($99 + 7%). ¿Cuál es el cargo de diagnóstico? Además, "Diagnostic Service (Residential
> Emergency)" cuesta **$350**, lo que sugiere un recargo fuera de horario de **$200 a $244**, mientras
> la web dice **$175**. Mientras no se confirme, la app usa $105.93 y $175; los tres artículos
> siguen en la lista (categoría Diagnóstico) para que no se pierdan.

## 7. Artículos con precio $0 (cotizar en sitio)

Servicios (17):

| Código | Artículo | Nota |
| --- | --- | --- |
| S-0005 | Air Quality Improvement | sin precio en Housecall |
| S-0006 | Duct Cleaning | "precio variable por pie cuadrado" |
| S-0390 | Install Condensers | "el precio por tonelada puede cambiar" |
| S-0440 | Clean Air Ducts | "precio según ventilación" |
| S-0470 | Seal and Insulate Ducts | "precio después de inspeccionar" |
| S-0520 | Seal Attic and Crawlspace | por pie cuadrado |
| S-0910 | Install HVAC Ductwork | "precio por cotización" |
| S-9009 | Variable-Speed Control Board Replacement (quote on site) | |
| S-9032 | Condenser Fan Motor Replacement (ECM / variable speed) (quote on site) | |
| S-9034 | Blower Motor Replacement (ECM) (quote on site) | |
| S-9038 | Leak Repair, Evaporator Coil (quote on site) | |
| S-9041 | Compressor Replacement (quote on site) | |
| S-9042 | Evaporator Coil Replacement (quote on site) | |
| S-9043 | Condenser Coil Replacement (quote on site) | |
| S-9044 | Air Handler Replacement (quote on site) | |
| S-9045 | Reversing Valve Replacement, Heat Pump (quote on site) | |
| S-9047 | Duct Cleaning, Full System (quote on site) | |

Materiales (13): M-0086 Condenser fan blade (según diámetro y paso), M-0101 y M-0102 Thermostat wire
(rollo de 250 ft, 18/5 y 18/8), M-0109 a M-0113 Refrigerante R-410A, R-454B, R-32, R-22 y R-407C
(por libra, "Quote on estimate"), M-0139 Nitrogen cylinder exchange, M-0140 Brazing rod 15% silver
(pack), M-0141 y M-0142 Torch gas cylinder exchange (oxígeno y acetileno), M-0206 "Nitrogeno".

## 8. Duplicados y posibles duplicados

Nombre exactamente repetido:

- **Time delay relay**: M-0090 (Other electrical parts, $60.00) y M-0231 (Commercial Electrical,
  $69.99). En español se distinguen como "Relé de retardo de tiempo" y "Relé de retardo de tiempo
  (comercial)".

Parecen el mismo servicio con dos nombres (la lista vieja con códigos `S-0xxx` y la lista nueva con
`S-9xxx` conviven). Conviene decidir cuál queda y desactivar el otro:

| Lista vieja | Lista nueva |
| --- | --- |
| S-0260 Replace Condensate Pump ($460) | S-9025 Condensate Pump Replacement ($460) |
| S-0360 Replace Condenser Fan Blade ($513.60) | S-9010 Condenser Fan Blade Replacement ($315.65) |
| S-0220 Install Hard Start Kit ($474) | S-9001 Compressor Hard-Start Kit ($315.65) |
| S-0530 Capacitor Replacement ($280) | S-0007 / S-0008 Run Capacitor Replacement, single ($187.25) / dual ($240.75) |
| S-0540 Replace HVAC Contactors ($380) | S-9002 / S-9004 Contactor Replacement, single ($240.75) / double pole ($283.55) |
| S-0600 Install HVAC Surge Protectors ($650) | S-9011 AC Surge Protector Install ($373.43) |
| S-0580 Install Control Board ($650) | S-9008 Control Board Replacement, single-stage ($636.65) |
| S-0077 Replace Blower Motor ($909.50) | S-9033 Blower Motor Replacement, PSC ($850.65) |
| S-0210 Compressor Replacement ($3,424) | S-9041 Compressor Replacement, quote on site ($0) |
| S-0170 Evaporator Coil Install ($3,424) / S-0130 Replace Coils ($3,424) | S-9042 Evaporator Coil Replacement, quote on site ($0) |
| S-0320 Perform Leak Check ($235.40) / S-0750 Perform Leak Search ($360) | S-9015 Electronic Leak Search ($422.65) |
| S-0760 Repair Leaks ($550) | S-9014 Leak Repair, accessible joint ($550) |
| S-0410 Replace Belt ($374.50) | S-9048 Blower Belt Replacement ($374.50) |
| S-0110 Clean Coils ($620.60) / S-0160 Evaporator Clean ($374.50) | S-9035 Indoor Coil Cleaning ($320) / S-9036 Outdoor Coil Cleaning ($320) |
| S-0006 Duct Cleaning ($0) / S-0440 Clean Air Ducts ($0) | S-9047 Duct Cleaning, Full System ($0) |
| S-0090 Thermostat ($160.50) | S-0003 Thermostat Replacement ($266.43) |
| S-0830 Diagnostic Service (Residential) ($150) | DIAG-RES Diagnostic / Estimate Visit ($105.93) |
| S-0710 Add 410-A Refrigerant per lb ($200, servicio) | M-0109 Refrigerant R-410A ($0, material) y M-0261 R-410A refrigerant ($95/lb, comercial) |

Los dos pares que tenían el mismo nombre en español ya se distinguen: S-0260 "Reemplazo de bomba de
condensado" / S-9025 "Cambio de bomba de condensado", y S-0360 "Reparación o cambio de aspa del
ventilador del condensador" (su descripción ofrece reparar o cambiar) / S-9010 "Cambio de aspa del
ventilador del condensador".

También: S-0940 "Install Ductless Mini Split System" ($2,800) frente a S-9050 "Install 2.5-Ton Mini
Split HVAC System" ($9,500): parecen cosas distintas (¿una zona vs. sistema completo?), confirmar.

## 9. Volver a importar

```bash
cd ias-app
# Carga normal (con la semilla general): agrega lo que falte, no toca lo editado.
npm run db:seed -w @ias/api
# Los archivos en otra carpeta:
PRICEBOOK_DIR=/ruta/a/housecall npm run db:seed -w @ias/api
```

Desde código: `seedPriceBookFromHousecall(db)` agrega solo lo que falta;
`seedPriceBookFromHousecall(db, { force: true })` **vuelve a poner todo como en los archivos**
(precio, costo, textos, activo), es decir, pierde los cambios hechos en la app. Si los archivos no
están, no hace nada y lo dice en la consola (`missingFiles: true`).

Para cambiar precios día a día no hace falta reimportar: se hace en la app (Lista de precios), o con
Exportar / Importar CSV, que ahora incluye las columnas `subcategory`, `part_number` e
`internal_notes` (esta última solo para el dueño).

## 10. Para revisar

1. **Traducciones al español** (`translations.json`): 420 nombres y 408 descripciones escritas por el
   equipo de desarrollo para clientes de Miami (los 12 materiales que no traen descripción en inglés
   tampoco la tienen en español). Falta la revisión del negocio: términos preferidos
   (serpentín / coil, manejadora / air handler, soplador / blower), tono y nombres comerciales.
   Se cambian desde la app (Nombre en español) o editando el archivo y reimportando con `force`.
2. **La discrepancia del diagnóstico** ($150 vs $105.93) y del recargo fuera de horario ($350 - $105.93
   vs $175) de la sección 6.
3. **Descripciones de Housecall con texto equivocado** (vienen de plantillas genéricas; en español se
   escribieron correctas, en inglés se dejaron como estaban):
   S-9039 "Schrader Valve / Core Replacement" habla de llantas; S-9015 "Electronic Leak Search" habla de
   fugas de plomería; S-0280 "Maintain Drainage Systems" habla de jardines y cimientos; S-0750 "Perform
   Leak Search" y S-0760 "Repair Leaks" tienen las descripciones cruzadas; M-0176 "Condenser risers"
   describe patas de cama ("Bed Risers"); M-0183 "Air handler hanging kit" describe un soporte de pared
   de mini split; M-0145 "Acid neutralizer" describe un neutralizador de condensado; M-0178 "Line set,
   25 ft - 3/8 x 7/8" describe uno de 50 ft; M-0155 y M-0158 (filtro media 16x25x4 y 16x25x5)
   comparten el número de parte F100F1625; M-0159 (20x25x5) trae el número de parte de un 20x20.
4. **Números de parte que no lo son:** M-0026, M-0027 y M-0028 (químicos) traen el nombre del producto
   como número de parte, y M-0027 tiene un nombre muy largo ("SANI-CND Disinfectant is an
   EPA-registered…").
5. **Costos dudosos:** los tres "Diagnostic Service" tienen costo $0.00; S-0730 "Add R-22 Refrigerant"
   tiene costo igual al precio ($250, margen 0%); muchos servicios traen costos redondos de $60 o
   $120 que parecen un valor por defecto de mano de obra, no un costo real.
6. **Unidades raras:** S-0014 "Apply Coil Protection" venía con unidad "2" (quedó "pair");
   S-9049 "Diagnostic Service (Commercial Emergency)" y S-9050 sin unidad (quedó "each").
7. **Descuento de miembro:** por la regla de categorías, Cold Snap ($500), Storm Shield ($550) y
   Flurry ($500) aceptan el 10% de Deep Freeze. Si son paquetes a precio fijo, quitarles la marca en
   la app.
8. **Diagnósticos comerciales** en la categoría Comercial: hoy sí se pueden agregar a un presupuesto.
   Si no debe pasar, la categoría correcta sería Diagnóstico (o una regla nueva en presupuestos).
9. **Subcategorías en inglés** ("Dual run capacitor", "Commercial Electrical"): la app las muestra tal
   cual en ambos idiomas.
