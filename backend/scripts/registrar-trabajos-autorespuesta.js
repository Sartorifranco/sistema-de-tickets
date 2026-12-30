/**
 * Carga como tickets CERRADOS (tareas internas) los trabajos del 17 y 18 de diciembre de 2026:
 * pedidos de CASISA, nota a Caminos de las Sierras, respuesta automática de las casillas de IT
 * y video tutorial. Quedan asignados al usuario indicado. No manda avisos ni webhooks.
 *
 * Uso (en el servidor, carpeta backend):
 *   node scripts/registrar-trabajos-autorespuesta.js --usuario correo@empresa --departamento "Sistemas"
 *     → solo muestra lo que haría (no toca nada).
 *   node scripts/registrar-trabajos-autorespuesta.js --usuario correo@empresa --departamento "Sistemas" --confirmar
 *     → crea los tickets.
 * Si un ticket con el mismo título ya existe, lo saltea (se puede correr dos veces sin duplicar).
 * El de "Respuesta automática en las casillas de correo de IT" tiene el mismo título que en
 * registrar-trabajos-resueltos.js: si ya se cargó con ese script, acá se saltea.
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const mysql = require('mysql2/promise');

const TRABAJOS = [
    {
        fecha: '2026-12-17',
        prioridad: 'medium',
        titulo: 'Revisión de pedidos de altas y permisos de depositarios (Caminos de las Sierras)',
        descripcion:
            'Se revisó si los usuarios de Caminos de las Sierras S.A. (CASISA) pueden pedir por el sistema de tickets ' +
            'altas de usuarios y modificaciones de permisos en los depositarios.\n\n' +
            'Resultado: el cliente puede crear un ticket eligiendo categoría, problema (o "Otro...") y el depositario, ' +
            'con una descripción. Para que lleguen clasificados se usa el problema "Alta de usuario / Modificación de ' +
            'permisos en depositario", ya en uso (tickets #2847 y #2848).',
    },
    {
        fecha: '2026-12-17',
        prioridad: 'medium',
        titulo: 'Comunicación formal a Caminos de las Sierras S.A.',
        descripcion:
            'Nota formal en PDF con hoja membretada, firmada por el Área de Sistemas - Bacar S.A. (Córdoba, 17/12/2026), ' +
            'con los acuerdos sobre los depositarios de los peajes:\n' +
            '1. Reinicio de los equipos: desenchufar, esperar a que se apague y volver a enchufar, solo si hace falta ' +
            'y con autorización del Área de Sistemas.\n' +
            '2. Contraseñas: se restablece la contraseña de todos los usuarios por una genérica.\n' +
            '3. Relevamiento: los técnicos verifican que en todos los peajes funcione el acceso con las cuentas creadas.\n' +
            '4. Pedidos: las altas de usuarios y modificaciones de permisos se piden por el sistema de tickets ' +
            '(con el link de acceso).',
    },
    {
        fecha: '2026-12-18',
        prioridad: 'high',
        titulo: 'Respuesta automática en las casillas de correo de IT',
        descripcion:
            'Script de Google (Apps Script) instalado en las 5 casillas de IT: soporte.ti, sistemas.ti, ' +
            'implementaciones.it, desarrollo.it y hardware.ti.\n' +
            '- Responde una sola vez por conversación, solo a quien escribió, invitando a cargar un ticket.\n' +
            '- Mensaje interno (@bacarsa.com.ar): "¡Recibimos tu mail! - Bacar IT", con diseño, botón al sistema y video.\n' +
            '- Mensaje externo: formal, dentro de la misma conversación, con botón al sistema y video.\n' +
            '- Sale desde aut.bacar@bacarsa.com.ar ("Enviar como"); si la persona contesta, vuelve a la casilla de IT.\n' +
            '- Si el correo llega a varias casillas responde una sola (soporte, sistemas, implementaciones, desarrollo, hardware).\n' +
            '- No responde avisos automáticos, publicidad, servicios (Zoom, Google, etc.), avisos del sistema de tickets ' +
            'ni conversaciones que IT ya respondió. Revisa cada 1 minuto.\n' +
            'Código: herramientas/gmail-autorespuesta/AutoRespuesta.gs.',
    },
    {
        fecha: '2026-12-18',
        prioridad: 'medium',
        titulo: 'Video tutorial "Cómo cargar un ticket" para usuarios internos',
        descripcion:
            'Video animado de 1:24 con el diseño de Bacar, sin la parte de depositarios. Muestra 5 pasos: entrar a ' +
            'bacarsa.dyndns.org e iniciar sesión (con "¿Olvidaste tu contraseña?"), Mis Tickets > Crear Nuevo Ticket, ' +
            'completar el formulario, Guardar ticket y seguir el estado en Mis Tickets.\n' +
            'Subido a Drive y usado en el correo automático interno. Fuente: herramientas/video-tutorial.',
    },
    {
        fecha: '2026-12-18',
        prioridad: 'low',
        titulo: 'Ajuste del correo automático externo y subida a producción',
        descripcion:
            'Se agregó al correo automático externo: "Si su correo trata sobre otro asunto, lo revisaremos y le ' +
            'responderemos a la brevedad." (versión con diseño y de solo texto).\n' +
            'El script y el video tutorial se subieron a GitHub y se unieron a la rama de producción ' +
            '(feat/autorespuesta-correos-it y fix/autorespuesta-externo-otro-asunto). No requiere actualizar el servidor. ' +
            'El script se actualiza a mano en las 5 casillas de IT.',
    },
];

function leerArgs(argv) {
    const args = { confirmar: false };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--confirmar') args.confirmar = true;
        else if (a === '--usuario') args.usuario = argv[++i];
        else if (a === '--departamento') args.departamento = argv[++i];
    }
    return args;
}

async function main() {
    const args = leerArgs(process.argv.slice(2));
    if (!args.usuario || !args.departamento) {
        console.log('Uso: node scripts/registrar-trabajos-autorespuesta.js --usuario correo@empresa --departamento "Nombre" [--confirmar]');
        process.exit(1);
    }

    const conn = await mysql.createConnection({
        host: process.env.DB_HOST,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        port: process.env.DB_PORT || 3306,
        charset: 'utf8mb4',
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

        const [deps] = await conn.execute('SELECT id, name FROM departments ORDER BY name');
        const dep = deps.find((d) => d.name.trim().toLowerCase() === args.departamento.trim().toLowerCase());
        if (!dep) {
            console.log(`No existe el departamento "${args.departamento}". Departamentos disponibles:`);
            deps.forEach((d) => console.log(`  - ${d.name}`));
            process.exit(1);
        }

        console.log(`Asignados a: ${user.username} (id ${user.id}) · Departamento: ${dep.name} · Estado: Cerrado`);
        console.log(args.confirmar ? 'Creando tickets...\n' : 'VISTA PREVIA (no se crea nada; agregá --confirmar para crearlos)\n');

        let creados = 0;
        let salteados = 0;
        for (const t of TRABAJOS) {
            const [existe] = await conn.execute('SELECT id, status FROM tickets WHERE title = ? LIMIT 1', [t.titulo]);
            if (existe.length > 0) {
                console.log(`  = Ya existe (#${existe[0].id}, ${existe[0].status}): ${t.titulo}`);
                salteados += 1;
                continue;
            }
            if (!args.confirmar) {
                console.log(`  + ${t.fecha} · ${t.prioridad} · ${t.titulo}`);
                continue;
            }
            const momento = `${t.fecha} 18:00:00`;
            await conn.beginTransaction();
            try {
                const [r] = await conn.execute(
                    `INSERT INTO tickets (
                        user_id, title, description, priority, department_id, status, es_tarea_interna,
                        assigned_to_user_id, assigned_at, created_at, resolved_at, closed_at
                    ) VALUES (?, ?, ?, ?, ?, 'closed', 1, ?, ?, ?, ?, ?)`,
                    [user.id, t.titulo, t.descripcion, t.prioridad, dep.id, user.id, momento, momento, momento, momento]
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
            ? `\nListo: ${creados} creados (cerrados), ${salteados} ya existían.`
            : `\n${TRABAJOS.length - salteados} para crear, ${salteados} ya existen.`);
    } finally {
        await conn.end();
    }
}

main().catch((err) => {
    console.error('Error:', err.message);
    process.exit(1);
});
