# Demo comercial (fase 4)
 
Demostración interactiva e independiente del despliegue de producción. Replica el recorrido comercial del CRM, pero no ejecuta sus servicios Next/Prisma ni integra Meta, Resend o Neon Auth. No es un piloto real y no debe recibir datos reales.
 
## Cómo levantarla
- Servir `demo/public` como sitio estático, por ejemplo `python -m http.server 4173 --directory demo/public`, y abrir http://localhost:4173.
- No necesita dependencias, base de datos, credenciales, configuración de proveedores ni cambios en el CRM.
- `npm run test:demo-ui` verifica sintaxis y 12 pruebas de lógica. La CI del CRM agrega ese chequeo al job Quality.
- Los cambios se guardan en sessionStorage dentro de la pestaña, con estado independiente por rubro; Reiniciar restaura los datos ficticios del rubro activo. No hay red, envío real ni API.

## Guion (3–5 minutos)
1. Iniciar recorrido, abrir Lucía Herrera (Restaurante Ejemplo): ficha, empresa, grupo, autorización.
2. Elegir Distribuidora o Restaurante; abrir conversación WhatsApp de Lucía y escribir una respuesta simulada.
3. Crear un pedido desde la conversación. Distribuidora: 2 cajas de mayonesa × $12.000 + 3 de ketchup × $13.000 + 1 de mostaza × $9.500 = $72.500. Restaurante: 2 hamburguesas × $8.000 + papas × $4.000 + 2 gaseosas × $2.000 = $24.000. Agregar/quitar líneas, editar cantidad/precio, observar subtotal por producto, total y notas; mostrar vínculo, confirmación, preparación, listo y completado; marcar pago.
4. Crear un ticket desde una conversación y resolverlo. Mostrar actividad.
5. Preparar y simular campaña por grupo; mostrar que solo se consideran autorizados y que una revocación antes de simular impide el envío. Cerrar con el tablero.

## Alcance
Dataset: seis contactos ficticios, cuatro conversaciones, tres pedidos, dos tickets y una campaña. Email solo lectura, WhatsApp y campañas íntegramente simulados. El sitio permite explorar cada módulo y repetir la demo desde cero. No se implementa autenticación, persistencia de servidor, recepción de webhooks ni manejo de credenciales. El piloto real requiere integración de los PR #1–#3, staging aislado, validación de proveedores y autorización.

## Dos rubros y pedidos con múltiples productos
Los escenarios usan datos ficticios separados por sesión, con segmentos propios. Es posible agregar hasta 50 líneas por pedido con cantidad (hasta 3 decimales) y precio (hasta 2). Los subtotales se redondean a centavos por línea antes de sumar. Edición en Borrador/Confirmado; se bloquea desde En preparación, en consonancia con el backend. El demo precompleta los ejemplos, sin extracción automática de mensajes. El CRM real ya cuenta con OrderItem, múltiples líneas, descuento, entrega y editor de productos. No se modifica su esquema ni sus servicios.
