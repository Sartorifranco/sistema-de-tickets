const natural = require('natural');
const classifier = new natural.BayesClassifier(natural.PorterStemmerEs);

const TRAINING = {
    'Hardware y Periféricos': [
        'La impresora no imprime',
        'La impresora no prende',
        'se trabo el papel en la impresora',
        'El monitor esta negro',
        'la pantalla no da imagen',
        'Se rompio el teclado',
        'el mouse no funciona',
        'la computadora no enciende',
        'la pc hace ruido y se apaga',
        'disco duro lleno',
        'necesito un cable cargador',
        'no anda el scanner',
        'el telefono no tiene tono',
        'los auriculares no se escuchan',
    ],
    'Software y Aplicaciones': [
        'Error al guardar archivo',
        'El programa se cierra solo',
        'Windows esta lento',
        'Pantalla azul',
        'no abre el excel',
        'el outlook no descarga los correos',
        'necesito instalar un programa',
        'el sistema tira error',
        'se colgo la aplicacion',
        'actualizacion de windows',
        'el antivirus bloquea un archivo',
        'no puedo abrir el pdf',
    ],
    'Red e Internet': [
        'No hay internet',
        'no tengo internet',
        'no puedo entrar a una pagina web',
        'no carga la pagina',
        'El wifi no conecta',
        'el wifi no anda',
        'no funciona el wifi de la oficina',
        'no aparece la red wifi',
        'No puedo acceder a la red',
        'VPN desconectada',
        'Red lenta',
        'internet muy lento',
        'se corta la conexion',
        'no llego a la carpeta compartida del servidor',
        'el cable de red no anda',
    ],
    'Cuentas y Accesos': [
        'No puedo entrar al sistema',
        'Olvide mi clave contraseña',
        'se bloqueo mi usuario',
        'necesito crear un usuario nuevo',
        'dar de alta una cuenta de correo',
        'necesito permisos para una carpeta',
        'me pide cambiar la contraseña',
        'dar de baja el usuario de un empleado',
        'no me deja iniciar sesion',
        'necesito acceso al sistema',
    ],
    'Solicitudes de Servicio': [
        'necesito una computadora nueva',
        'solicito un equipo para un empleado nuevo',
        'pedido de mouse y teclado nuevos',
        'instalar un puesto de trabajo',
        'mover la pc a otra oficina',
        'necesito configurar un celular',
        'solicitud de compra de insumos',
        'preparar una notebook para una reunion',
    ],
};

/** Coincidencias para sugerir el área (departamento) "Desarrollo" — ver predictDepartment */
const DESARROLLO_KEYWORDS = [
    'bug',
    'error de código',
    'nueva funcionalidad',
    'desarrollo',
    'servidores',
    'base de datos',
    'api',
    'reunión de planificación',
    'deploy',
    'error de codigo',
    'reunion de planificacion',
];

function normalizeForKeywordMatch(s) {
    return String(s)
        .toLowerCase()
        .normalize('NFD')
        .replace(/\p{M}/gu, '');
}

// --- FASE 1: ENTRENAMIENTO BÁSICO ---
// En el futuro, esto podría leerse de tu base de datos de tickets históricos.
// Por ahora, le enseñamos manualmente.

const trainAI = () => {
    console.log("🧠 Entrenando IA...");

    // Las etiquetas son los nombres EXACTOS de ticket_categories (empresa 1): el formulario
    // busca la categoría cuyo nombre contiene la sugerencia. Si se renombra una categoría, cambiarla acá.
    for (const [categoria, frases] of Object.entries(TRAINING)) {
        for (const frase of frases) classifier.addDocument(frase, categoria);
    }

    classifier.train();
    console.log("🧠 IA Entrenada y lista.");
    console.log(
        "   Área Desarrollo (sugerencia por texto): palabras clave en predictDepartment →",
        DESARROLLO_KEYWORDS.slice(0, 9).join(', '),
        '…'
    );
};

// Entrenamos apenas inicia el servicio
trainAI();

// Función para predecir
const predictCategory = (text) => {
    if (!text) return null;
    return classifier.classify(text);
};

/**
 * Sugiere el nombre de área/departamento "Desarrollo" si el texto contiene las palabras clave acordadas.
 */
const predictDepartment = (text) => {
    if (!text) return null;
    const normalized = normalizeForKeywordMatch(text);
    const hit = DESARROLLO_KEYWORDS.some((kw) =>
        normalized.includes(normalizeForKeywordMatch(kw))
    );
    return hit ? 'Desarrollo' : null;
};

// Función simple para detectar urgencia (basada en palabras clave)
const predictPriority = (text) => {
    const textLower = text.toLowerCase();
    const criticalWords = ['fuego', 'humo', 'caído', 'urgente', 'parada total', 'robo', 'inseguridad', 'muerto'];
    const highWords = ['error crítico', 'no funciona', 'fallo', 'roto', 'barrera'];
    
    if (criticalWords.some(word => textLower.includes(word))) return 'Crítica';
    if (highWords.some(word => textLower.includes(word))) return 'Alta';
    return 'Media'; // Por defecto
};

module.exports = {
    predictCategory,
    predictPriority,
    predictDepartment,
};