/**
 * Carga como tickets RESUELTOS (no como tarea interna) los trabajos de sistemas ya terminados
 * entre el 2026-12-11 y el 2026-12-23 (los anteriores ya tienen ticket, #2737 y #1981).
 * No manda avisos ni webhooks.
 *
 * Uso (en el servidor, carpeta backend):
 *   node scripts/registrar-trabajos-resueltos.js --usuario correo@empresa --departamento "Sistemas"
 *     → solo muestra lo que haría (no toca nada).
 *   node scripts/registrar-trabajos-resueltos.js --usuario correo@empresa --departamento "Sistemas" --confirmar
 *     → crea los tickets.
 * Opcional: --categoria "Nombre de categoría".
 * Si un ticket con el mismo título ya existe, lo saltea (se puede correr dos veces sin duplicar).
 *
 * Sacar la marca de tarea interna a los tickets de esta lista ya cargados (vista previa sin --confirmar):
 *   node scripts/registrar-trabajos-resueltos.js --usuario correo@empresa --quitar-tarea-interna [--confirmar]
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const mysql = require('mysql2/promise');
const { mysqlSecurityOptions } = require('../src/config/dbSecurity');

const TRABAJOS = [
    {
        fecha: '2026-12-22',
        horas: 3,
        titulo: 'Actualización de Firebase en el servidor (Compras y notificaciones push)',
        descripcion:
            'Se pasó firebase-admin a la versión 14, adaptando el código de Compras y de notificaciones push a la forma nueva. ' +
            'El servidor quedó con 7 fallas conocidas, todas moderadas (sin altas ni críticas). Probado en producción.',
    },
    {
        fecha: '2026-12-22',
        horas: 2,
        titulo: 'Actualizaciones de seguridad de paquetes del frontend (segunda tanda)',
        descripcion:
            'Arreglo seguro de paquetes y firebase 13 en la pantalla web: de 47 a 39 fallas conocidas. ' +
            'Lo que queda viene de la herramienta que arma el frontend (react-scripts) y no llega al navegador.',
    },
    {
        fecha: '2026-12-22',
        horas: 2,
        titulo: 'Limpieza del código del frontend (advertencias)',
        descripcion:
            'Se borró código que no se usaba y el frontend quedó sin advertencias del revisor de código (de 52 a 0), ' +
            'sin cambiar nada de lo que hacen las pantallas.',
    },
    {
        fecha: '2026-12-23',
        horas: 1.5,
        titulo: 'Sistema caído tras el reinicio del servidor: conexión a la base de datos',
        descripcion:
            'Después del reinicio nocturno el sistema no podía entrar a MySQL (error caching_sha2_password): ' +
            'la versión nueva del conector ya no permitía el login sin conexión cifrada. Se pasó la conexión a TLS. ' +
            'Sistema restablecido el mismo día.',
    },
    {
        fecha: '2026-12-23',
        horas: 1.5,
        titulo: 'Arranque automático del sistema sin iniciar sesión en el servidor',
        descripcion:
            'El backend y el frontend solo arrancaban cuando alguien iniciaba sesión en Windows. ' +
            'Se creó la tarea programada "ST-Bacar arranque", que los levanta al encender el servidor aunque nadie entre. ' +
            'La base (servicio MySQL80) ya arrancaba sola. Si cambia la contraseña de Windows del Administrador, hay que volver a registrar la tarea.',
    },
    {
        fecha: '2026-12-11',
        horas: 6,
        titulo: 'Reportes: pestaña Por agente',
        descripcion:
            'Nueva pestaña de reportes por agente: ranking, evolución, tiempos de asignación y primera respuesta, ' +
            'volumen y satisfacción, con exportación a Excel y PDF. Se empezó a registrar la hora de asignación ' +
            'y de primera respuesta de cada ticket.',
    },
    {
        fecha: '2026-12-11',
        horas: 3,
        titulo: 'Copia diaria de la base y los adjuntos a Google Drive',
        descripcion:
            'Copia de seguridad automática todos los días de la base de datos y los archivos adjuntos de tickets a Google Drive (rclone).',
    },
    {
        fecha: '2026-12-11',
        horas: 4,
        titulo: 'Asistente de configuración de alertas',
        descripcion:
            'Al entrar, cada usuario configura sus avisos: correo, sonido, permiso del navegador y una notificación push de prueba ' +
            '(que avisa si no se pudo enviar). El 2026-12-14 se permitió posponerlo o saltearlo en celulares sin notificaciones.',
    },
    {
        fecha: '2026-12-11',
        horas: 5,
        titulo: 'Operaciones de Red: módulo de consulta del panel de seguridad',
        descripcion:
            'Nuevo módulo Operaciones de Red que consulta el panel de seguridad n8n (Victor Bravo) en solo lectura. ' +
            'Se corrigió la detección de la red interna detrás de Caddy (IP real) y queda oculto fuera de la red interna.',
    },
    {
        fecha: '2026-12-11',
        horas: 5,
        titulo: 'Sección Ciber Seguridad para tickets de alertas',
        descripcion:
            'Nueva sección Ciber Seguridad para los tickets de alertas, con tarjeta y contador en el panel principal. ' +
            'El 2026-12-14 se sumó origen propio para esos tickets y aviso a los correos del área.',
    },
    {
        fecha: '2026-12-11',
        horas: 1,
        titulo: 'Ajustes del panel principal y del perfil',
        descripcion:
            'Los títulos de las tarjetas por área del panel principal entran sin cortar palabras. ' +
            'Se ocultó la opción de WhatsApp del perfil hasta que esté operativa.',
    },
    {
        fecha: '2026-12-14',
        horas: 5,
        titulo: 'Integración Victor Bravo: estado de tickets en las dos direcciones',
        descripcion:
            'Cuando cambia el estado de un ticket del panel de seguridad, se avisa a n8n; y el panel puede cambiar el estado ' +
            'de sus tickets llamando al sistema (solo desde su equipo). Incluye un script para guardar respuestas de muestra ' +
            'con los datos tapados.',
    },
    {
        fecha: '2026-12-14',
        horas: 5,
        titulo: 'Operaciones de Red: pantallas iguales al panel de seguridad',
        descripcion:
            'Pantallas del panel de seguridad dentro de tickets (Resumen, Equipos por tipo, Red con buscador), ' +
            'con el mismo estilo que el resto del sistema.',
    },
    {
        fecha: '2026-12-14',
        horas: 6,
        titulo: 'Doble factor de autenticación para Operaciones de Red',
        descripcion:
            'Quienes tienen acceso a Operaciones de Red entran con doble factor (código de una app autenticadora): ' +
            'alta con QR, segundo paso en el inicio de sesión y reseteo por un administrador.',
    },
    {
        fecha: '2026-12-14',
        horas: 3,
        titulo: 'Recuperar la contraseña por correo',
        descripcion:
            'Opción "Olvidé mi contraseña" en el inicio de sesión: llega un correo con un enlace para crear una nueva.',
    },
    {
        fecha: '2026-12-14',
        horas: 3,
        titulo: 'Operaciones de Red: generar código de Wi-Fi desde tickets',
        descripcion:
            'Primera acción hacia el panel de seguridad: generar un código nuevo de Wi-Fi desde el sistema de tickets.',
    },
    {
        fecha: '2026-12-14',
        horas: 2,
        titulo: 'Limpieza: pantallas de monitoreo y errores del servidor',
        descripcion:
            'Se quitaron las pantallas Monitoreo Equipos y Monitoreo en Tiempo Real, que no se usaban. ' +
            'El servidor responde sin detalles internos a direcciones mal formadas (por ejemplo, de bots) y deja un registro ' +
            'para diagnosticar la red interna.',
    },
    {
        fecha: '2026-12-15',
        horas: 1.5,
        titulo: 'Sacar la carpeta build del frontend del repositorio',
        descripcion:
            'La carpeta frontend/build dejó de guardarse en git: ahora se arma siempre en el servidor con npm run build. ' +
            'Evita conflictos al actualizar y achica el repositorio. Se actualizó la guía del proyecto.',
    },
    {
        fecha: '2026-12-15',
        horas: 2,
        titulo: 'Registro de celulares para notificaciones push',
        descripcion:
            'Se corrigió el registro de los celulares (token de Firebase) para que las notificaciones push lleguen bien.',
    },
    {
        fecha: '2026-12-16',
        horas: 4,
        titulo: 'Diseño institucional de los PDF del sistema',
        descripcion:
            'Todos los PDF salen con el mismo diseño: logo, encabezado, pie con "Página X de Y", tablas y tarjetas. ' +
            'Se dejó un módulo único (pdfBrand) para que los PDF nuevos usen el mismo formato.',
    },
    {
        fecha: '2026-12-16',
        horas: 1.5,
        titulo: 'La IA sugiere solo categorías reales del sistema',
        descripcion:
            'Al crear un ticket, la sugerencia automática de categoría ahora propone únicamente categorías que existen en el sistema.',
    },
    {
        fecha: '2026-12-17',
        horas: 6,
        titulo: 'Actualizaciones de seguridad de paquetes del backend',
        descripcion:
            'Revisión de fallas conocidas (npm audit) en el servidor de tickets: se pasó de 49 a 14 fallas, sin críticas ni altas. ' +
            'Incluye nodemailer 10.6.7 (envío de correos, probado con un mail real), jsonwebtoken/jws, form-data y semver. ' +
            'Se evaluó firebase-admin 14 y se dejó para más adelante (requiere migrar el código de notificaciones y Compras).',
    },
    {
        fecha: '2026-12-17',
        horas: 4,
        titulo: 'Actualizaciones de seguridad de paquetes del frontend',
        descripcion:
            'Revisión de fallas conocidas (npm audit) en la pantalla web: se pasó de 115 a 78 fallas. ' +
            'Incluye jspdf 4.2.1 (PDF) y react-router-dom 7.18.8 (navegación). Probado en producción, incluida la página 404. ' +
            'Lo que queda es de bajo riesgo o solo del entorno de desarrollo.',
    },
    {
        fecha: '2026-12-17',
        horas: 4,
        titulo: 'Operaciones de Red: permisos, acceso y mensajes de error',
        descripcion:
            'El módulo Operaciones de Red ahora se ve solo con el permiso dado a mano (nadie lo recibe por defecto), ' +
            'se puede usar desde cualquier red para quien tiene el permiso (con doble factor) y muestra el motivo real ' +
            'cuando el panel de seguridad (n8n) rechaza una consulta.',
    },
    {
        fecha: '2026-12-17',
        horas: 6,
        titulo: 'Operaciones de Red: acciones sobre alertas de seguridad (etapa 1)',
        descripcion:
            'Desde tickets se puede cambiar el estado de las alertas del panel de seguridad (nueva, en revisión, resuelta, ' +
            'falso positivo, etc.), con aviso flotante y detalle claro del resultado. ' +
            'Se documentó el plan para replicar todo el panel por etapas (docs/VICTOR_BRAVO_ACCIONES.md). ' +
            'Probado el 2026-12-18 con la alerta de prueba 134 y el ticket 2845: el cambio en la alerta actualiza el ticket.',
    },
    {
        fecha: '2026-12-18',
        horas: 3,
        titulo: 'Operaciones de Red: asignar el ticket de la alerta a quien la cambia',
        descripcion:
            'Cuando alguien cambia el estado de una alerta desde su sesión de tickets, el ticket de esa alerta se le asigna ' +
            'automáticamente si no tenía agente, y queda un comentario interno con quién hizo el cambio. ' +
            'Así ningún ticket de alerta queda resuelto sin agente. Probado en producción con el ticket 2845.',
    },
    {
        fecha: '2026-12-18',
        horas: 2.5,
        titulo: 'Operaciones de Red: pantalla de alertas más clara',
        descripcion:
            'La lista de alertas muestra el número de alerta y el de su ticket, permite buscar por número, ' +
            'mantiene visibles las alertas recién cambiadas hasta cambiar el filtro y pide una confirmación más clara ' +
            '(qué alerta, de qué estado a cuál y qué ticket se actualiza).',
    },
    {
        fecha: '2026-12-18',
        horas: 4,
        titulo: 'Respuesta automática en las casillas de correo de IT',
        descripcion:
            'Las 5 casillas de IT responden automáticamente: indican cómo cargar un ticket (con video tutorial) y, ' +
            'para correos externos, que los otros asuntos se responden a la brevedad. ' +
            'El código quedó guardado en herramientas/gmail-autorespuesta.',
    },
];

function leerArgs(argv) {
    const args = { confirmar: false };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--confirmar') args.confirmar = true;
        else if (a === '--usuario') args.usuario = argv[++i];
        else if (a === '--departamento') args.departamento = argv[++i];
        else if (a === '--categoria') args.categoria = argv[++i];
        else if (a === '--quitar-tarea-interna') args.quitarTareaInterna = true;
    }
    return args;
}

async function main() {
    const args = leerArgs(process.argv.slice(2));
    if (!args.usuario || (!args.departamento && !args.quitarTareaInterna)) {
        console.log('Uso: node scripts/registrar-trabajos-resueltos.js --usuario correo@empresa --departamento "Nombre" [--categoria "Nombre"] [--confirmar]');
        process.exit(1);
    }

    const conn = await mysql.createConnection({
        host: process.env.DB_HOST,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        port: process.env.DB_PORT || 3306,
        ...mysqlSecurityOptions(),
    });

    try {
        const [users] = await conn.execute(
            'SELECT id, username, role FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?',
            [args.usuario.trim().toLowerCase(), args.usuario.trim().toLowerCase()]
        );
        if (users.length !== 1) {
            console.log(`No se encontró un único usuario para "${args.usuario}".`);
            process.exit(1);
        }
        const user = users[0];

        if (args.quitarTareaInterna) {
            const titulos = TRABAJOS.map((t) => t.titulo);
            const marcas = titulos.map(() => '?').join(',');
            const [marcados] = await conn.execute(
                `SELECT id, title FROM tickets WHERE es_tarea_interna = 1 AND user_id = ? AND title IN (${marcas}) ORDER BY id`,
                [user.id, ...titulos]
            );
            console.log(args.confirmar
                ? 'Sacando la marca de tarea interna...\n'
                : 'VISTA PREVIA (no se cambia nada; agregá --confirmar para sacar la marca)\n');
            marcados.forEach((t) => console.log(`  - #${t.id} · ${t.title}`));
            if (args.confirmar && marcados.length > 0) {
                const ids = marcados.map((t) => t.id);
                const [r] = await conn.execute(
                    `UPDATE tickets SET es_tarea_interna = 0 WHERE id IN (${ids.map(() => '?').join(',')})`,
                    ids
                );
                console.log(`\nListo: ${r.affectedRows} tickets sin marca de tarea interna.`);
            } else {
                console.log(`\n${marcados.length} tickets con marca de tarea interna.`);
            }
            return;
        }

        const [deps] = await conn.execute('SELECT id, name FROM departments ORDER BY name');
        const dep = deps.find((d) => d.name.trim().toLowerCase() === args.departamento.trim().toLowerCase());
        if (!dep) {
            console.log(`No existe el departamento "${args.departamento}". Departamentos disponibles:`);
            deps.forEach((d) => console.log(`  - ${d.name}`));
            process.exit(1);
        }

        let categoriaId = null;
        if (args.categoria) {
            const [cats] = await conn.execute('SELECT id, name FROM categories ORDER BY name');
            const cat = cats.find((c) => c.name.trim().toLowerCase() === args.categoria.trim().toLowerCase());
            if (!cat) {
                console.log(`No existe la categoría "${args.categoria}". Categorías disponibles:`);
                cats.forEach((c) => console.log(`  - ${c.name}`));
                process.exit(1);
            }
            categoriaId = cat.id;
        }

        console.log(`Usuario: ${user.username} (id ${user.id}) · Departamento: ${dep.name}` +
            (categoriaId ? ` · Categoría: ${args.categoria}` : ''));
        console.log(args.confirmar ? 'Creando tickets...\n' : 'VISTA PREVIA (no se crea nada; agregá --confirmar para crearlos)\n');

        let creados = 0;
        let salteados = 0;
        for (const t of TRABAJOS) {
            const [existe] = await conn.execute('SELECT id FROM tickets WHERE title = ? LIMIT 1', [t.titulo]);
            if (existe.length > 0) {
                console.log(`  = Ya existe (#${existe[0].id}): ${t.titulo}`);
                salteados += 1;
                continue;
            }
            if (!args.confirmar) {
                console.log(`  + ${t.fecha} · ${t.horas} h · ${t.titulo}`);
                continue;
            }
            const momento = `${t.fecha} 18:00:00`;
            await conn.beginTransaction();
            try {
                const [r] = await conn.execute(
                    `INSERT INTO tickets (
                        user_id, title, description, priority, category_id, department_id, status,
                        es_tarea_interna, horas_reales, assigned_to_user_id, assigned_at, created_at, closed_at
                    ) VALUES (?, ?, ?, 'medium', ?, ?, 'resolved', 0, ?, ?, ?, ?, ?)`,
                    [user.id, t.titulo, t.descripcion, categoriaId, dep.id, t.horas, user.id, momento, momento, momento]
                );
                await conn.execute(
                    'INSERT INTO ticket_assignees (ticket_id, user_id, is_primary) VALUES (?, ?, 1)',
                    [r.insertId, user.id]
                );
                await conn.commit();
                console.log(`  ✓ #${r.insertId} · ${t.titulo}`);
                creados += 1;
            } catch (err) {
                await conn.rollback();
                throw err;
            }
        }

        console.log(args.confirmar
            ? `\nListo: ${creados} creados, ${salteados} ya existían.`
            : `\n${TRABAJOS.length - salteados} para crear, ${salteados} ya existen.`);
    } finally {
        await conn.end();
    }
}

main().catch((err) => {
    console.error('Error:', err.message);
    process.exit(1);
});
