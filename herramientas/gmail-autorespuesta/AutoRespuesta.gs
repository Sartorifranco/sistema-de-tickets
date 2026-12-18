/**
 * RESPUESTA AUTOMÁTICA DE LAS CASILLAS DE IT - Bacar S.A.
 * ------------------------------------------------------
 * Invita a usar el Sistema de Tickets. Un mensaje para @bacarsa.com.ar y otro para el resto.
 * Responde UNA sola vez por conversación: al primer correo. Si después la cadena sigue
 * (respuestas, gente en copia, etc.), no vuelve a responder.
 *
 * Se instala por separado en cada casilla (es un script de Google Apps Script, gratis):
 *   1. Entrar a https://script.google.com con la casilla (ej. soporte.ti@bacarsa.com.ar).
 *   2. "Nuevo proyecto", borrar lo que trae y pegar este archivo completo. Guardar (Ctrl+S).
 *   3. Completar CONFIG más abajo (sobre todo ESTA_CASILLA y los videos).
 *   4. Arriba elegir la función "enviarEjemplos" y tocar "Ejecutar". Autorizar los permisos.
 *      Llegan a la casilla los dos mensajes de ejemplo para ver cómo quedan.
 *   5. Elegir "probar" y "Ejecutar": en "Registro de ejecución" se ve qué haría con los
 *      correos de los últimos días, SIN enviar nada.
 *   6. Elegir "instalar" y "Ejecutar": desde ese momento revisa la casilla cada 5 minutos.
 *      Solo responde correos que llegan DESPUÉS de instalar (no contesta los viejos).
 *   Para apagarlo: elegir "desinstalar" y "Ejecutar".
 */

const CONFIG = {
  // La casilla donde se instala este script (en minúsculas).
  ESTA_CASILLA: 'sistemas.ti@bacarsa.com.ar',

  // Casillas de IT en orden de prioridad. Si un mismo correo llega a varias,
  // responde solo la primera de esta lista, así la persona recibe un único aviso.
  CASILLAS_IT: [
    'soporte.ti@bacarsa.com.ar',
    'sistemas.ti@bacarsa.com.ar',
    'implementaciones.it@bacarsa.com.ar',
    'desarrollo.it@bacarsa.com.ar',
    'hardware.ti@bacarsa.com.ar',
  ],

  // Dominios que reciben el mensaje "interno".
  DOMINIOS_INTERNOS: ['bacarsa.com.ar'],

  URL_TICKETS: 'https://bacarsa.dyndns.org',
  URL_LOGO: 'https://bacarsa.dyndns.org/images/logo-bacar-recortado.png',

  // Links a los videos (YouTube "No listado" o Google Drive). Vacío = el mensaje va sin video.
  VIDEO_INTERNO: 'https://drive.google.com/file/d/1Oiaq9VT82vk8uW0Y1PbdZxOFNEI42xTv/view?usp=sharing',
  VIDEO_EXTERNO: 'https://drive.google.com/file/d/1Gi1jRD5k24NiQSNBRr_VsZ_teIZWJtoi/view?usp=sharing',

  // No se responde a remitentes cuya dirección contenga alguno de estos textos.
  IGNORAR_SI_CONTIENE: ['noreply', 'no-reply', 'no_reply', 'donotreply', 'do-not-reply',
    'mailer-daemon', 'postmaster', 'notificacion', 'notification', 'newsletter', 'bounce', 'billing',
    'facturacion', 'invoice', 'alerts@', 'alertas@', 'marketing', 'promo'],
  // Dominios a los que nunca se responde (servicios, proveedores de plataformas, etc.).
  IGNORAR_DOMINIOS: ['zoom.us', 'google.com', 'microsoft.com', 'facebookmail.com', 'linkedin.com', 'mercadolibre.com',
    'mercadopago.com', 'amazonses.com'],
  // Direcciones exactas a ignorar (ej. la casilla desde la que manda avisos el sistema de tickets).
  IGNORAR_DIRECCIONES: [],
  // Tampoco a remitentes cuyo nombre visible contenga esto (avisos del propio sistema).
  IGNORAR_NOMBRES: ['sistema de tickets'],

  // Dirección desde la que sale la respuesta automática. Tiene que estar agregada en esta
  // casilla en Gmail: Configuración > Cuentas > "Enviar como". Vacío = sale desde esta casilla.
  ENVIAR_DESDE: 'aut.bacar@bacarsa.com.ar',
  // Si la persona contesta el aviso, su respuesta llega a esta casilla (no a ENVIAR_DESDE).
  RESPONDER_A_ESTA_CASILLA: true,

  // Nombre que ve quien recibe la respuesta.
  NOMBRE_INTERNO: 'Bacar IT',
  NOMBRE_EXTERNO: 'Área de Sistemas - Bacar S.A.',

  // Asunto propio. Con asunto, sale como correo nuevo. Vacío: se responde en la misma
  // conversación ("Re: asunto original").
  ASUNTO_INTERNO: '¡Recibimos tu mail! – Bacar IT',
  ASUNTO_EXTERNO: '',

  // A quién le llegan los ejemplos de "enviarEjemplos". Vacío = a esta misma casilla
  // (en ese caso Gmail los guarda en "Todos" y no en "Recibidos", porque te los mandás vos).
  EJEMPLOS_PARA: '',

  ETIQUETA_REVISADO: 'AutoRespuesta-Revisado',
  ETIQUETA_ENVIADA: 'AutoRespuesta-Enviada',
  CADA_MINUTOS: 1,
};

/* ===================== Funciones para ejecutar a mano ===================== */

function instalar() {
  desinstalar();
  PropertiesService.getScriptProperties().setProperty('inicio', String(Date.now()));
  etiqueta_(CONFIG.ETIQUETA_REVISADO);
  etiqueta_(CONFIG.ETIQUETA_ENVIADA);
  ScriptApp.newTrigger('revisarCorreos').timeBased().everyMinutes(CONFIG.CADA_MINUTOS).create();
  Logger.log('Instalado en ' + yo_() + '. Responde los correos que lleguen desde ahora.');
}

function desinstalar() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'revisarCorreos')
    .forEach(t => ScriptApp.deleteTrigger(t));
  Logger.log('Revisión automática apagada.');
}

/** Muestra qué haría con los correos de los últimos 3 días, sin enviar ni etiquetar nada. */
function probar() {
  const hilos = GmailApp.search('in:inbox newer_than:3d', 0, 30);
  hilos.forEach(h => {
    const r = analizar_(h, 0);
    Logger.log((r.responder ? 'RESPONDERÍA (' + (r.interno ? 'interno' : 'externo') + ') a ' + r.para
      : 'omitiría: ' + r.motivo) + '  |  ' + h.getFirstMessageSubject());
  });
}

/** Manda a esta casilla los dos mensajes de ejemplo. */
function enviarEjemplos() {
  [true, false].forEach(interno => {
    const asunto = (interno ? CONFIG.ASUNTO_INTERNO : CONFIG.ASUNTO_EXTERNO) || 'Re: (asunto del correo original)';
    GmailApp.sendEmail(CONFIG.EJEMPLOS_PARA || yo_(), '[Ejemplo ' + (interno ? 'INTERNO' : 'EXTERNO') + '] ' + asunto,
      texto_(interno), opciones_(interno));
  });
  Logger.log('Ejemplos enviados a ' + (CONFIG.EJEMPLOS_PARA || yo_()) + ' desde ' + (CONFIG.ENVIAR_DESDE || yo_()));
}

/* ===================== Lo que corre cada 5 minutos ===================== */

function revisarCorreos() {
  const inicio = Number(PropertiesService.getScriptProperties().getProperty('inicio') || Date.now());
  const revisado = etiqueta_(CONFIG.ETIQUETA_REVISADO);
  const enviada = etiqueta_(CONFIG.ETIQUETA_ENVIADA);
  const hilos = GmailApp.search('in:inbox newer_than:2d -label:' + CONFIG.ETIQUETA_REVISADO, 0, 50);

  hilos.forEach(h => {
    try {
      const r = analizar_(h, inicio);
      if (r.responder) {
        const opciones = opciones_(r.interno);
        const asunto = r.interno ? CONFIG.ASUNTO_INTERNO : CONFIG.ASUNTO_EXTERNO;
        // Siempre solo al remitente, nunca "responder a todos".
        if (asunto) GmailApp.sendEmail(r.para, asunto, texto_(r.interno), opciones);
        else r.mensaje.reply(texto_(r.interno), opciones);
        h.addLabel(enviada);
      }
      h.addLabel(revisado); // revisado = nunca más se mira este hilo
    } catch (e) {
      Logger.log('Error con "' + h.getFirstMessageSubject() + '": ' + e);
    }
  });
}

/* ===================== Reglas ===================== */

function analizar_(hilo, inicio) {
  const msgs = hilo.getMessages();
  const primero = msgs[0];
  const de = email_(primero.getFrom());
  const mias = [yo_(), CONFIG.ESTA_CASILLA].concat(GmailApp.getAliases().map(a => a.toLowerCase()));
  const no = motivo => ({ responder: false, motivo: motivo });

  if (primero.getDate().getTime() < inicio) return no('llegó antes de instalar');
  if (mias.indexOf(de) >= 0) return no('la conversación la empezamos nosotros');
  if (CONFIG.CASILLAS_IT.indexOf(de) >= 0) return no('viene de otra casilla de IT');
  if (msgs.slice(1).some(m => mias.indexOf(email_(m.getFrom())) >= 0)) return no('ya se respondió a mano');
  if (CONFIG.IGNORAR_DIRECCIONES.map(x => x.toLowerCase()).indexOf(de) >= 0) return no('dirección ignorada');
  if (CONFIG.IGNORAR_SI_CONTIENE.some(x => de.indexOf(x) >= 0)) return no('remitente automático');
  const dom = de.split('@')[1] || '';
  if (CONFIG.IGNORAR_DOMINIOS.some(d => dom === d || dom.endsWith('.' + d))) return no('dominio ignorado');
  const nombre = primero.getFrom().toLowerCase();
  if (CONFIG.IGNORAR_NOMBRES.some(x => nombre.indexOf(x) >= 0)) return no('aviso de un sistema');
  if (esAutomatico_(primero)) return no('correo automático o de lista');

  // Si el correo llegó a varias casillas de IT, responde solo la de mayor prioridad.
  const destinos = (primero.getTo() + ',' + primero.getCc()).toLowerCase();
  const itEnDestino = CONFIG.CASILLAS_IT.filter(c => destinos.indexOf(c) >= 0);
  if (itEnDestino.length > 1 && itEnDestino[0] !== CONFIG.ESTA_CASILLA) {
    return no('responde ' + itEnDestino[0]);
  }

  const dominio = de.split('@')[1] || '';
  return { responder: true, interno: CONFIG.DOMINIOS_INTERNOS.indexOf(dominio) >= 0, para: de, mensaje: primero };
}

function esAutomatico_(m) {
  const h = n => String(m.getHeader(n) || '').toLowerCase();
  const auto = h('Auto-Submitted');
  if (auto && auto !== 'no') return true;
  if (['bulk', 'list', 'junk', 'auto_reply'].indexOf(h('Precedence')) >= 0) return true;
  if (h('List-Id') || h('List-Unsubscribe') || h('X-Autoreply') || h('X-Autorespond') || h('X-Auto-Response-Suppress')) return true;
  // Marcas que agregan las plataformas de envío masivo (Mailchimp, SendGrid, Amazon SES, Mailgun, etc.).
  return Boolean(h('Feedback-ID') || h('X-SES-Outgoing') || h('X-SG-EID') || h('X-Mailgun-Sid') || h('X-MC-User')
    || h('X-Campaign') || h('X-Mailer').indexOf('mailchimp') >= 0);
}

/* ===================== Mensajes ===================== */

function texto_(interno) {
  const video = interno ? CONFIG.VIDEO_INTERNO : CONFIG.VIDEO_EXTERNO;
  if (interno) {
    return '¡Hola! ¿Cómo estás?\n\n'
      + 'Te avisamos que tu correo llegó a Bacar IT.\n\n'
      + 'Acordate que si necesitás ayuda con soporte (accesos, correo o usuarios), consultas de implementaciones, inconvenientes '
      + 'de hardware o temas de desarrollo, la forma más rápida de resolverlo es cargando un ticket. Así te asegurás '
      + 'de que le llegue al especialista indicado y podés seguir el avance:\n\n'
      + '🔗 ' + CONFIG.URL_TICKETS + '\n\n'
      + (video ? 'Si no sabés cómo cargarlo, mirá este video: ' + video + '\n\n' : '')
      + 'Si es por otro motivo, quedate tranquilo que en breve te contestamos.\n\n'
      + '¡Un saludo!\n\nEquipo de Bacar IT';
  }
  return 'Estimado/a:\n\n'
    + 'Gracias por comunicarse con el Área de Sistemas de Bacar S.A. Hemos recibido su correo.\n\n'
    + 'Para brindarle un mejor seguimiento y una respuesta más rápida, le solicitamos que sus consultas o solicitudes '
    + 'las realice a través de nuestro Sistema de Tickets: ' + CONFIG.URL_TICKETS + '\n\n'
    + (video ? 'En el siguiente video le mostramos cómo hacerlo: ' + video + '\n\n' : '')
    + 'Si todavía no tiene usuario, puede solicitarlo desde la opción "Registrarse" de la misma página.\n\n'
    + 'Si su correo trata sobre otro asunto, lo revisaremos y le responderemos a la brevedad.\n\n'
    + 'Saludos cordiales,\nÁrea de Sistemas - Bacar S.A.';
}

function html_(interno) {
  const video = interno ? CONFIG.VIDEO_INTERNO : CONFIG.VIDEO_EXTERNO;
  const ROJO = '#DC0634', ROJO_OSCURO = '#A80428', TINTA = '#1F2328', GRIS = '#5F6670', FONDO = '#F2F3F5';
  const FUENTE = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
  const p = (t, extra) => '<p style="margin:0 0 16px;' + FUENTE + 'font-size:15px;line-height:1.6;color:' + TINTA + ';' + (extra || '') + '">' + t + '</p>';

  // Botón "a prueba de Outlook" (tabla con fondo).
  const boton = (url, texto, fondo) =>
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:8px auto 24px"><tr>'
    + '<td align="center" bgcolor="' + fondo + '" style="border-radius:8px;background:' + fondo + '">'
    + '<a href="' + url + '" target="_blank" style="display:inline-block;padding:15px 34px;' + FUENTE
    + 'font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px">' + texto + '</a></td></tr></table>';

  // Tarjetas de 2 columnas (icono + título + detalle).
  const tarjeta = (icono, titulo, detalle) =>
    '<td width="50%" valign="top" style="padding:6px">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#FFF5F7;border:1px solid #F7D3DB;border-radius:10px"><tr>'
    + '<td style="padding:14px 14px 13px;' + FUENTE + '">'
    + '<div style="font-size:24px;line-height:1;margin-bottom:8px">' + icono + '</div>'
    + '<div style="font-size:14px;font-weight:700;color:' + TINTA + ';margin-bottom:3px">' + titulo + '</div>'
    + '<div style="font-size:12.5px;line-height:1.45;color:' + GRIS + '">' + detalle + '</div>'
    + '</td></tr></table></td>';
  const grilla = items => '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px">'
    + '<tr>' + tarjeta.apply(null, items[0]) + tarjeta.apply(null, items[1]) + '</tr>'
    + '<tr>' + tarjeta.apply(null, items[2]) + tarjeta.apply(null, items[3]) + '</tr></table>';

  let bloqueVideo = '';
  if (video) {
    const yt = idYoutube_(video);
    const titulo = interno ? '¿No sabés cómo cargarlo? Mirá este video' : 'Le mostramos cómo hacerlo en este video';
    bloqueVideo = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px;background:' + FONDO + ';border-radius:10px"><tr>'
      + '<td align="center" style="padding:18px;' + FUENTE + '">'
      + '<div style="font-size:14px;font-weight:700;color:' + TINTA + ';margin-bottom:12px">&#127916; ' + titulo + '</div>'
      + (yt
        ? '<a href="' + video + '" target="_blank"><img src="https://img.youtube.com/vi/' + yt + '/hqdefault.jpg" width="440" alt="Ver el video"'
          + ' style="display:block;width:100%;max-width:440px;height:auto;border:0;border-radius:8px"></a>'
        : boton(video, '&#9654;&nbsp; Ver el video', TINTA).replace('margin:8px auto 24px', 'margin:0 auto'))
      + '</td></tr></table>';
  }

  const t = interno ? {
    preencabezado: 'Te avisamos que tu correo llegó a Bacar IT.',
    titulo: '¡Recibimos tu mail!',
    bajada: 'Tu correo llegó a Bacar IT',
    cuerpo: p('<b>¡Hola! ¿Cómo estás?</b>')
      + p('Te avisamos que tu correo llegó a <b>Bacar IT</b>. Acordate que si necesitás ayuda con alguno de estos temas, '
        + 'la forma más rápida de resolverlo es <b>cargando un ticket</b>:')
      + grilla([
        ['&#127911;', 'Soporte', 'Accesos, correo y usuarios'],
        ['&#128640;', 'Implementaciones', 'Consultas y puestas en marcha'],
        ['&#128295;', 'Hardware', 'PC, impresoras y periféricos'],
        ['&#128187;', 'Desarrollo', 'Sistemas y mejoras'],
      ])
      + p('Así te asegurás de que le llegue al <b>especialista indicado</b> y podés <b>seguir el avance</b> en todo momento.')
      + boton(CONFIG.URL_TICKETS, '&#128279;&nbsp; Cargar un ticket', ROJO)
      + bloqueVideo
      + p('Si es por otro motivo, quedate tranquilo que <b>en breve te contestamos</b>.', 'color:' + GRIS)
      + p('¡Un saludo!<br><b style="color:' + ROJO + '">Equipo de Bacar IT</b>', 'margin:0'),
    pie: 'Equipo de Bacar IT &middot; Bacar S.A.',
  } : {
    preencabezado: 'Hemos recibido su correo. Le contamos cómo agilizar su consulta.',
    titulo: 'Hemos recibido su correo',
    bajada: 'Área de Sistemas &middot; Bacar S.A.',
    cuerpo: p('<b>Estimado/a:</b>')
      + p('Gracias por comunicarse con el <b>Área de Sistemas de Bacar S.A.</b> Para brindarle un mejor seguimiento '
        + 'y una respuesta más rápida, le solicitamos que sus consultas o solicitudes las realice a través de nuestro '
        + '<b>Sistema de Tickets</b>:')
      + grilla([
        ['&#128203;', 'Queda registrada', 'Su pedido no se pierde entre correos'],
        ['&#127919;', 'Llega al especialista', 'Se deriva al área que corresponde'],
        ['&#128269;', 'Seguimiento', 'Puede ver el estado en todo momento'],
        ['&#9889;', 'Más rápido', 'Menos idas y vueltas para resolverlo'],
      ])
      + boton(CONFIG.URL_TICKETS, '&#128279;&nbsp; Ingresar al Sistema de Tickets', ROJO)
      + bloqueVideo
      + p('Si su correo trata sobre otro asunto, lo revisaremos y <b>le responderemos a la brevedad</b>.', 'color:' + GRIS)
      + p('Si todavía no tiene usuario, puede solicitarlo desde la opción <b>"Registrarse"</b> de la misma página.', 'color:' + GRIS)
      + p('Saludos cordiales,<br><b style="color:' + ROJO + '">Área de Sistemas</b><br>Bacar S.A.', 'margin:0'),
    pie: 'Área de Sistemas &middot; Bacar S.A.',
  };

  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'
    + '<body style="margin:0;padding:0;background:' + FONDO + '">'
    // Texto que se ve en la bandeja al lado del asunto.
    + '<div style="display:none;max-height:0;overflow:hidden;opacity:0">' + t.preencabezado + '</div>'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' + FONDO + '" style="background:' + FONDO + '"><tr>'
    + '<td align="center" style="padding:28px 12px">'
    + '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.06)">'
    // Logo
    + '<tr><td style="padding:22px 32px 18px"><img src="' + CONFIG.URL_LOGO + '" alt="Grupo Bacar" height="40" style="display:block;height:40px;width:auto;border:0"></td></tr>'
    // Franja roja
    + '<tr><td bgcolor="' + ROJO + '" style="background:' + ROJO + ';background-image:linear-gradient(135deg,' + ROJO + ' 0%,' + ROJO_OSCURO + ' 100%);padding:30px 32px">'
    + '<div style="' + FUENTE + 'font-size:26px;line-height:1.25;font-weight:800;color:#ffffff">' + t.titulo + '</div>'
    + '<div style="' + FUENTE + 'font-size:15px;line-height:1.5;color:#FFE3E9;margin-top:6px">' + t.bajada + '</div>'
    + '</td></tr>'
    // Cuerpo
    + '<tr><td style="padding:30px 32px 32px">' + t.cuerpo + '</td></tr>'
    // Pie
    + '<tr><td bgcolor="' + FONDO + '" style="background:#FAFAFB;border-top:1px solid #ECEDEF;padding:18px 32px;' + FUENTE + 'font-size:12px;line-height:1.55;color:#8A9099" align="center">'
    + '<b style="color:' + GRIS + '">' + t.pie + '</b><br>'
    + '<a href="' + CONFIG.URL_TICKETS + '" style="color:' + ROJO + ';text-decoration:none">' + CONFIG.URL_TICKETS.replace(/^https?:\/\//, '') + '</a><br>'
    + 'Este es un mensaje automático: no hace falta que lo ' + (interno ? 'respondas.' : 'responda.')
    + '</td></tr>'
    + '</table></td></tr></table></body></html>';
}

/* ===================== Utilidades ===================== */

/** Remitente, nombre y "responder a" de la respuesta automática. */
function opciones_(interno) {
  const op = { htmlBody: html_(interno), name: interno ? CONFIG.NOMBRE_INTERNO : CONFIG.NOMBRE_EXTERNO };
  const alias = GmailApp.getAliases().map(a => a.toLowerCase());
  const desde = (CONFIG.ENVIAR_DESDE || '').toLowerCase();
  if (desde && desde !== yo_()) {
    if (alias.indexOf(desde) < 0) {
      throw new Error('Falta agregar ' + desde + ' en Gmail > Configuración > Cuentas > "Enviar como". '
        + 'No se envió nada para no salir desde otra dirección.');
    }
    op.from = desde;
  } else if (alias.indexOf(CONFIG.ESTA_CASILLA) >= 0) {
    op.from = CONFIG.ESTA_CASILLA;
  }
  if (CONFIG.RESPONDER_A_ESTA_CASILLA) op.replyTo = CONFIG.ESTA_CASILLA;
  return op;
}

function yo_() { return Session.getEffectiveUser().getEmail().toLowerCase(); }

function email_(texto) {
  const m = String(texto).match(/<([^>]+)>/);
  return (m ? m[1] : String(texto)).trim().toLowerCase();
}

function idYoutube_(url) {
  const m = String(url).match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([\w-]{11})/);
  return m ? m[1] : '';
}

function etiqueta_(nombre) { return GmailApp.getUserLabelByName(nombre) || GmailApp.createLabel(nombre); }
