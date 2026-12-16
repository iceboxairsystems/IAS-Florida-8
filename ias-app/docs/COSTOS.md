# Cuánto cuesta tener la app funcionando

Resumen para el dueño, en dólares y con precios de diciembre de 2026 (conviene
comprobarlos al contratar; cambian). Dos bloques: lo que se paga **una vez** y lo
que se paga **cada mes**. Al final, tres escenarios con el total.

## 1. Pagos únicos

| Concepto | Para qué | Cuánto |
|---|---|---|
| **Apple Developer Program** | Publicar IAS Team e IAS Florida en el App Store (iPhone) y enviar notificaciones a iPhone | **$99 al año** (se renueva cada año) |
| **Google Play Console** | Publicar las apps en Google Play (Android) | **$25 una sola vez** |
| **Registro A2P 10DLC (Twilio)** | Obligatorio en EE. UU. para enviar mensajes de texto desde un número de empresa. Registro de la marca + revisión de la campaña | **≈ $20 una vez** ($4.41 marca + ≈ $15 revisión) |
| Mac con Xcode | Compilar la app de iPhone (Android se compila en cualquier computadora) | $0 (ya tienen Mac) |
| Dominio iasflorida.com | Los subdominios `app.`, `team.` y `api.` salen del dominio que ya tienen | $0 |

**Total único: ≈ $145 el primer año** (después, solo los $99 anuales de Apple).

## 2. Pagos mensuales

| Servicio | Qué hace | Plan | Por mes |
|---|---|---|---|
| **Supabase** | Base de datos, fotos, firmas, PDF y copias de seguridad | **Pro** (8 GB de base de datos, 100 GB de archivos, copias diarias de la plataforma, nunca se pausa). El plan Free sirve para probar, pero **se pausa tras 7 días sin uso** (ya pasó una vez) y no tiene copias diarias | **$25** |
| **Render: servidor (API)** | Donde corre la aplicación a la que se conectan las dos apps | Starter, 512 MB | **$7** |
| **Render: worker** | Envía mensajes, recordatorios, cobros automáticos y hace la copia de seguridad de las 3:00 AM | Starter (o $0 si corre junto a la API en el mismo servicio) | **$0–7** |
| **Render: las dos apps web** | Las versiones web de IAS Team e IAS Florida (para el navegador) | Sitio estático | **$0** |
| **Twilio (mensajes de texto)** | Códigos de entrada, "técnico en camino", recordatorios, recibos | Número $1.15 + campaña 10DLC $2–10 + unos 500–1.000 mensajes × ≈ $0.011 | **$9–22** |
| **Correo** | Correos a clientes y al equipo | Amazon SES ($0.10 por cada 1.000) o Postmark ($15 fijo) | **$0–15** |
| **Stripe (pagos con tarjeta)** | Cobros con tarjeta y cuenta bancaria | Sin cuota mensual: **2.9 % + $0.30** por pago con tarjeta; 0.8 % (máx. $5) por pago bancario (ACH) | según cobros |
| Notificaciones push | Avisos en el teléfono | Firebase (Android) y Apple (incluido en el programa de desarrollador) | $0 |
| Monitoreo | Aviso si el servidor se cae | Better Stack / UptimeRobot (planes gratuitos) | $0 |

## 3. Tres escenarios

| Escenario | Qué incluye | Al mes | Primer año (con pagos únicos) |
|---|---|---|---|
| **Pruebas** (ahora) | Supabase Free, Render Starter para API y worker juntos, sin mensajes reales ni tiendas | **≈ $7** | ≈ $85 |
| **Lanzamiento** (recomendado) | Supabase Pro, API y worker en Render, Twilio con 500 mensajes, correo con SES, tiendas Apple y Google | **≈ $45–60** | **≈ $700–870** |
| **Negocio en marcha** | Lo anterior con 1.000+ mensajes al mes, Postmark, worker separado y un plan de Render más grande (2 GB) si hace falta | **≈ $80–110** | ≈ $1.100–1.500 |

A esto se suma la comisión de Stripe sobre lo que cobren con tarjeta: por cada
$1.000 cobrados, unos $32 en comisiones.

## 4. Notas

- Nada de esto hace falta pagarlo hoy para **probar** la app: la versión local
  (`docs/LOCAL.md`) y Supabase Free son gratis. El único gasto que recomiendo
  adelantar es **Supabase Pro** cuando empiecen a meter datos reales, para que
  no se pause y tenga copias diarias.
- Las comisiones de Apple y Google (15–30 %) **no aplican**: las apps son
  gratuitas y los cobros a clientes se hacen por Stripe por servicios físicos.
- Los precios de Twilio dependen del volumen de mensajes: cada mensaje de texto
  en EE. UU. cuesta ≈ $0.0083 más ≈ $0.003 de tarifa de operadora.
- Detalle técnico de cada servicio y de dónde se contrata: `docs/OPERATIONS.md`
  (sección 7) y `docs/SUPABASE.md`.
