# Foundation — transición del ensayo integrado al Lab privado

Estado: usuario autorizó avanzar con un Lab real exclusivamente ficticio y gratuito; aún no existe acceso al proveedor ni autorización técnica de despliegue o importación privada.

## Qué existe

- Paquete reproducible en memoria, manifiesto SHA-256, lista cerrada de recursos y host restringido a HTTPS .invalid.
- Identidad sintética firmada, sesión ligada al almacenamiento cifrado, tres bases separadas en ensayo (autenticación, Daniel, Glory), recibos y sincronización.
- Cierre de acceso y geometría móvil: run 47363407175, 226 técnicas + 8 Chromium aprobadas.
- Composición de host: run 47363695780, 227 técnicas + 8 Chromium aprobadas.
- Prueba navegador-host-bases de datos y tres contextos independientes aprobada: run 47364503367, commit 7c6aeeecdd44f32e4e92e19296ab9e2238a67d88, 227 técnicas + 9 Chromium, 0 fallos. Incluye una escritura desde la interfaz, recuperación en otro navegador y aislamiento de Glory. Esto cierra el ensayo integral, no la aceptación personal ni el Lab real.

## Siguiente punto de decisión (no ejecutar automáticamente)

1. Autorizar exclusivamente un Lab real con datos ficticios, nunca una sustitución de producción.
2. Identificar un origen HTTPS dedicado que no comparta origen ni almacenamiento del OLO actual.
3. Comprobar en las cuentas reales los límites gratuitos, permisos, opciones de retención y costos. No activar facturación sin consentimiento.
4. Preparar una identidad OAuth dedicada y tres bases Lab independientes; verificar sus identificadores de entorno y perfil. Guardar secretos fuera de GitHub. No copiar datos ni tokens personales al repositorio.
5. Diseñar y revisar una entrada de despliegue real separada del paquete sintético. Vincular la aprobación y las pruebas al hash exacto del artefacto, sin relajar la política actual por editar un indicador.
6. Probar con registros ficticios, autenticación real, cierre de sesión, protección de origen, recuperación, límites y pruebas Safari Mac/iPhone.
7. Solo tras autorizar una copia privada por perfil, realizar respaldo independiente y conciliación de históricos, sin escritura a producción. Aceptación personal y publicación siguen siendo decisiones separadas.

No se presume paridad completa con V12. La edición de registros históricos y vinculados, tarjetas multimoneda, administración completa de presupuestos y otros flujos pendientes permanecen en la matriz de paridad. No se sustituyen por los ensayos con datos ficticios.

## Límites

El host de ensayo no es una configuración desplegable. Los checks de releaseReadiness continúan bloqueados; no hay recursos reales, identidad Google real verificada ni certificación de respaldo independiente. El siguiente paso requiere autorización específica y datos de infraestructura, no contraseñas ni claves compartidas en el chat.

## Preflight de proveedor — documentación pública consultada 2026-12-04

Propuesta, no provisión: Cloudflare Workers Free + D1 Free y OAuth web dedicado para dos perfiles. No se ha verificado ninguna cuenta ni contratado ningún recurso.

- Workers Free: 100.000 solicitudes por día por cuenta. Revisar CPU real y subrequests con el artefacto exacto y el tamaño máximo de copia. https://developers.cloudflare.com/workers/platform/limits/
- D1 Free: 5 millones de filas leídas/día, 100.000 escritas/día y 5 GB agregados. Las consultas fallan cuando se agota la cuota diaria desde 2026-09-01; no activar plan de pago para resolverlo automáticamente. https://developers.cloudflare.com/d1/platform/pricing/ y https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/
- D1 Free: hasta 10 bases, 500 MB por base, 50 consultas por invocación; comprobar capacidad libre para las tres bases Lab. https://developers.cloudflare.com/d1/platform/limits/
- D1 Time Travel: 7 días en Free. No equivale al respaldo independiente fuera del proveedor. https://developers.cloudflare.com/d1/reference/time-travel/
- Google OAuth: proyecto separado de pruebas, solo identidad OpenID, usuarios autorizados, URI HTTPS exacta de callback. Consultar estado de la app y políticas de autenticación en la cuenta real. https://developers.google.com/identity/protocols/oauth2/production-readiness/overview y https://developers.google.com/identity/verification/authentication-policy-compliance

### Bloqueo de capacidad interno antes del uso diario

El transporte actual guarda una instantánea completa por revisión, máximo 2 MiB de entrada y 32 MiB acumulados de bytes de instantáneas por historial; no incluye sobrecarga SQLite/índices. El límite interno es deliberado, no una cuota de Cloudflare. Ejemplos teóricos con tamaño constante e historial vacío: 128 KiB permite 256 revisiones, 512 KiB permite 64, 1 MiB permite 32 y 2 MiB permite 16. La siguiente escritura fuera del límite responde 507 y conserva el borrador local. No borrar revisiones, aumentar el límite sin mediciones ni presentar una cantidad de días garantizada. Medir bytes de una copia privada solo después de autorización; resolver retención, historial y recuperación independiente antes del uso personal continuo.

### Alcance autorizado y acceso pendiente

Autorizar explícitamente el alcance siguiente: preparar un Lab real aislado, únicamente datos ficticios, cuentas gratuitas y sin modificar ninguno de los dos sitios de producción. Todavía no autoriza importar datos, registrar gastos reales, activar facturación ni publicar una sustitución. Debe verificarse primero el acceso a la cuenta de proveedor y a la configuración OAuth mediante un método seguro; no solicitar secretos por chat. Si no existe acceso autorizado, entregar los pasos de configuración y detener la activación.

## Preparación de cuenta — bloqueo actual

El alcance fue aprobado en conversación el 4 de diciembre de 2026. No se encontró un conector Cloudflare disponible. No se ha verificado ni cambiado la cuenta. Revisar primero https://dash.cloudflare.com/ (Workers & Pages y D1 SQL Database), plan gratuito, inventario, subdominio workers.dev y orígenes de producción. No compartir credenciales. Nombres reservados propuestos, sujetos a verificar disponibilidad: `olo-foundation-lab` (Worker), `olo-foundation-lab-auth`, `olo-foundation-lab-daniel`, `olo-foundation-lab-glory` (D1). `scripts/foundation/prepare-lab-provisioning.cjs` valida inventario proporcionado por operador, genera SQL distinto por rol para bases vacías, nunca ejecuta comandos, ni acredita que el inventario sea auténtico. No utilizar una base de producción ni cambiar plan. Preparar Google Auth Platform solo tras confirmar el origen HTTPS exacto. El artefacto de despliegue real y su autorización técnica siguen pendientes; no conectar cuentas o ejecutar SQL hasta comprobar el inventario.
