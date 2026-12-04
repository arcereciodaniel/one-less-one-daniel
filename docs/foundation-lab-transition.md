# Foundation — transición del ensayo integrado al Lab privado

Estado: desarrollo aislado; no autorización de despliegue ni de datos privados.

## Qué existe

- Paquete reproducible en memoria, manifiesto SHA-256, lista cerrada de recursos y host restringido a HTTPS .invalid.
- Identidad sintética firmada, sesión ligada al almacenamiento cifrado, tres bases separadas en ensayo (autenticación, Daniel, Glory), recibos y sincronización.
- Cierre de acceso y geometría móvil: run 47363407175, 226 técnicas + 8 Chromium aprobadas.
- Composición de host: run 47363695780, 227 técnicas + 8 Chromium aprobadas.
- Prueba navegador-host-bases de datos y dos contextos independientes añadida; su resultado debe comprobarse en CI antes de considerar el ensayo integral validado.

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
