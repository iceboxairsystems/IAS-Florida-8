# Especificación del cliente (recibida el 30 de noviembre de 2026)

Texto tal como lo entregó IAS Florida. Las decisiones técnicas tomadas a partir de él están en
docs/ARCHITECTURE.md y las dudas abiertas en docs/POR-CONFIRMAR.md.

## 1. Información del negocio

1. **Nombre de la empresa:** IAS Florida LLC, empresa operativa en Miami de Icebox Air Systems LLC.
2. **Actividad:** Aire acondicionado y climatización (HVAC): reparación, instalación nueva, mantenimiento y emergencias, para hogares y negocios en los condados de Miami-Dade y Broward, Florida. Equipo bilingüe (inglés y español), certificado EPA 608. Licencia de contratista en trámite.
3. **Años funcionando:** Por confirmar
4. **Empleados:** Al inicio, de 2 a 5 usuarios: dueño, despachador y técnicos. Por confirmar el número exacto de técnicos.
5. **Establecimientos o sucursales:** Una base en Miami. El trabajo se hace en casa o en el edificio del cliente.
6. **Servicios o productos:** Reparación, instalación nueva y mantenimiento de aire acondicionado; emergencias todos los días hasta las 10 PM. Ductos, drenajes, calidad del aire, termostatos.
   - Cold Snap: lavado profundo del equipo, $500 una vez.
   - Deep Freeze: membresía para hogares, $49 al mes: 2 mantenimientos al año, 10% en reparaciones, sin cargo de diagnóstico.
   - Glacier: mantenimiento comercial trimestral para edificios: fan coils, manejadoras, chillers y torres.
   - Diagnóstico $105.93 en hogares, que no se cobra si el cliente aprueba y se completa el trabajo.
7. **Principal problema hoy:** Todo depende de Housecall Pro, y la información está repartida entre Housecall Pro, hojas de Google y la página web. Las llamadas reenviadas a la IA de Housecall Pro llegan todas como si fueran el mismo cliente. Queremos controlar nuestros datos y nuestra forma de trabajar.

## 2. Objetivo de la aplicación

8. **Para qué la queremos:** Para reemplazar Housecall Pro y llevar todo el negocio internamente: clientes, agenda, trabajo de los técnicos, presupuestos, facturas, pagos y membresías.
9. **Tareas:** Agendar visitas y asignar técnicos; que el técnico registre lo que encuentra con fotos; hacer presupuestos con varias opciones que el cliente firma en pantalla; facturar lo aprobado; cobrar con tarjeta o banco; manejar membresías y cobro automático; avisar al cliente en cada paso.
10. **Problemas a solucionar:** Depender de un programa externo, la información dispersa, cálculos de cargos a mano (diagnóstico, fuera de horario, descuentos de miembros) y no tener un historial claro de cada equipo del cliente.
11. **Procesos manuales a automatizar:** Cargos y descuentos en la factura; avisos al cliente (agendado, en camino, terminado); cobro mensual de membresías; recordatorios de mantenimiento; copias de seguridad.
12. **Lo que más tiempo hace perder:** Por confirmar
13. **Controlar desde un único sitio:** Clientes y sus equipos, agenda, presupuestos, facturas y cobros, membresías, lista de precios y equipo de trabajo.

## 3. Clientes

14. **Base de datos de clientes:** Sí. Hogares y negocios separados.
15. **Información de cada cliente:** Nombre o empresa, teléfono, correo, idioma (inglés o español), permiso para mensajes de texto, varias direcciones, personas autorizadas a aprobar, y por dirección sus equipos: tipo, marca, modelo, serie, toneladas, refrigerante, filtro, fecha de instalación y ubicación.
16. **Historial de servicios:** Sí, por cliente y por equipo: visitas, hallazgos, fotos, presupuestos, facturas y pagos.
17. **Mensajes, avisos o promociones:** Sí, avisos automáticos de visitas en inglés y español, con permiso registrado del cliente. Promociones: Por confirmar
18. **Clientes con su propia cuenta:** Sí. Entran con un código de un solo uso por texto o correo, sin contraseña. Las personas nuevas se registran y la oficina las aprueba. Pueden borrar su cuenta desde la app.
19. **Solicitar citas, presupuestos o pedidos:** Sí: pedir una visita, ver y firmar presupuestos, pagar facturas, activar el cobro automático y manejar su membresía.

## 4. Empleados y trabajadores

20. **Gestionar empleados:** Sí.
21. **Horarios y turnos:** Agenda por técnico con ventanas de llegada. Horario de oficina: lunes a viernes de 8 AM a 5 PM y sábados de 8 AM a 3 PM. Turnos de guardia: Por confirmar
22. **Registrar entradas y salidas:** Hoy se registra en camino, inicio y fin de cada trabajo. Fichaje de jornada: Por confirmar
23. **Vacaciones y ausencias:** Por confirmar
24. **Asignar tareas:** Sí, cada trabajo se asigna a uno o varios técnicos, con aviso si se cruzan horarios.
25. **Usuario propio por empleado:** Sí. Al publicarla, el dueño y el despachador también necesitan verificación en dos pasos.
26. **Permisos según el puesto:** Sí. Dueño: todo, incluidos costos y márgenes. Despachador: clientes, agenda, presupuestos y facturas, sin costos. Técnico: solo sus propios trabajos. Los costos nunca se muestran a clientes.

## 5. Gestión y administración

27. **Panel de administración:** Sí.
28. **Qué ver al entrar:** Trabajos de hoy, solicitudes de clientes, registros nuevos por aprobar, presupuestos pendientes y facturas sin pagar. Para el técnico: solo sus trabajos del día.
29. **Ingresos y gastos:** Ingresos y cobros, sí. Los gastos y la contabilidad seguirían en el programa de contabilidad, con exportación. Por confirmar qué programa de contabilidad se usa.
30. **Ventas y facturación:** Sí. Solo se factura lo que el cliente firmó, con los cargos y descuentos aplicados solos.
31. **Presupuestos:** Sí, con varias opciones, firma en pantalla y copia sellada que no se puede cambiar después de firmada.
32. **Pedidos:** Por confirmar si se necesitan pedidos a proveedores.
33. **Inventario y existencias:** Hay lista de materiales con precios (288 artículos). El control de existencias en almacén o camión: Por confirmar
34. **Informes automáticos:** Sí, deseable: ventas, trabajos, membresías activas y facturas pendientes. Aún no están hechos.
35. **Exportar a Excel o PDF:** Sí. Hoy exporta todo a hojas de cálculo e imprime presupuestos y facturas en blanco y negro.

## 6. Citas, reservas y calendario

36. **Calendario:** Sí, vista por día y por semana.
37. **Quién crea o cambia citas:** El dueño y el despachador.
38. **Reserva directa del cliente:** Hoy el cliente pide la visita y la oficina la confirma. Reserva directa con horarios libres: Por confirmar
39. **Recordatorios automáticos:** Sí, por texto o correo, incluido un recordatorio el día antes (falta hacerlo).
40. **Cancelaciones y cambios:** Sí, con aviso automático al cliente. La membresía se cancela tan fácil como se contrata.

## 7. Comunicación y notificaciones

41. **Notificaciones en el móvil:** Sí, por ejemplo "el técnico va en camino". Requiere la cuenta de desarrollador de Apple.
42. **WhatsApp:** No por ahora. La empresa no usa WhatsApp; se usan mensajes de texto.
43. **Correos automáticos:** Sí: códigos de acceso, presupuestos, facturas y recibos.
44. **Chat interno:** Por confirmar
45. **Avisos a clientes:** Sí, en inglés y español. El dueño puede cambiar el texto o apagar cada aviso.

## 8. Inteligencia artificial y automatización

46. **Asistente de IA:** Hoy una IA de Housecall Pro contesta el teléfono. Por confirmar si se quiere una IA propia; sería la última fase.
47. **IA que responda a clientes:** Posiblemente, para llamadas. Primero hay que resolver que las llamadas reenviadas lleguen con el número real del cliente. Por confirmar qué puede prometer la IA.
48. **Automatizar tareas administrativas:** Sí: cargos y descuentos, avisos, cobro de membresías y copias de seguridad.
49. **Informes y resúmenes:** Por confirmar
50. **Análisis de ventas:** Por confirmar

## 9. Dispositivos y acceso

51. **Desde dónde:** Todos los dispositivos. Además, apps para iPhone y Android desde el lanzamiento, para clientes y personal.
52. **Sistemas actuales:** Housecall Pro (agenda, facturas, pagos, reservas en línea, portal y la IA del teléfono), Google Sheets, página web propia en GitHub Pages y Corporate Phone para la línea principal. Para pagos se eligió Stripe.
53. **Programa a conectar:** Stripe para pagos y el programa de contabilidad. Por confirmar cuál.
54. **Varios usuarios a la vez:** Sí.
55. **Acceso desde varios establecimientos:** Una sola sede, pero los técnicos la usan en la calle desde el teléfono.

## 10. Diseño y preferencias

56. **Logotipo o imagen corporativa:** Sí, logotipo y banner. Por confirmar cuál logotipo es el oficial: el del banner no coincide con el de la web, la camioneta y los uniformes.
57. **Colores:** Los de la página web: azul hielo (#7DD3FC, #0EA5E9), azul marino oscuro (#050B14, #0A1929) y naranja atardecer (#FB923C, #F97316). Tipografías Manrope y Fraunces.
58. **Estilo:** El mismo que la página web, oscuro y moderno, con un modo claro "sol" para usar al aire libre.
59. **App de referencia:** Housecall Pro, que es la que queremos reemplazar.
60. **Imprescindible desde el primer día:** Clientes y equipos, agenda, pantalla del técnico, presupuestos con firma, facturas, pagos con Stripe, membresía Deep Freeze, copias de seguridad, inglés y español.

## 11. Presupuesto y crecimiento

61. **Presupuesto de desarrollo:** Por confirmar
62. **Mantenimiento mensual:** Para servidor y servicios se calcularon unos $40 a $65 al mes, con un tope de $100. Mantenimiento del desarrollador: Por confirmar
63. **Crecer con nuevas funciones:** Sí: contratos comerciales Glacier, informes, IA para el teléfono y Android.
64. **Uso propio o comercializarla:** Por confirmar

## 12. Tu aplicación ideal

65. Por la mañana, la oficina abre la app y ve los trabajos del día, las solicitudes nuevas de clientes y las facturas pendientes. El despachador agenda una visita, la asigna a un técnico y el cliente recibe un aviso en su idioma.

El técnico ve solo sus trabajos, toca "en camino" y el cliente recibe otro aviso. En la casa revisa el equipo, toma fotos, marca lo que está bien o necesita reparación, y arma un presupuesto con varias opciones desde la lista de precios. El cliente lo firma en el teléfono del técnico o en su propia app.

Al terminar, la factura se hace sola con el diagnóstico, el cargo fuera de horario y el descuento de miembro ya aplicados. El cliente paga con tarjeta o banco y recibe su recibo. Los miembros de Deep Freeze se cobran solos cada mes y la app recuerda sus mantenimientos.

El cliente abre su app, ve su casa o edificio con cada equipo, su historial, sus fotos y sus facturas, y pide una nueva visita cuando la necesita. El dueño ve todo, incluidos costos y márgenes, sin que nadie más los vea, y la información queda respaldada cada día.
