/**
 * Convierte tutorial.html en un MP4 (1280x720, 25 cuadros por segundo).
 * Uso: node render.js <ffmpeg.exe> <salida.mp4> [segundo_para_vista_previa]
 * Necesita Google Chrome instalado y el paquete "ws" (se toma del backend).
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const WebSocket = require(require.resolve('ws', { paths: [path.join(__dirname, '../../backend')] }));

const [ffmpeg, salida, soloSegundo] = process.argv.slice(2);
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FPS = 25;
const PUERTO = 9333;
const pagina = 'file:///' + path.join(__dirname, 'tutorial.html').replace(/\\/g, '/');

const espera = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'chr-'));
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
    `--remote-debugging-port=${PUERTO}`, `--user-data-dir=${perfil}`, '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });

  let destino;
  for (let i = 0; i < 40 && !destino; i++) {
    await espera(250);
    try {
      const lista = await (await fetch(`http://127.0.0.1:${PUERTO}/json`)).json();
      destino = lista.find(x => x.type === 'page');
    } catch (_) { /* todavía arrancando */ }
  }
  if (!destino) throw new Error('Chrome no respondió');

  const ws = new WebSocket(destino.webSocketDebuggerUrl);
  await new Promise(r => ws.on('open', r));
  let id = 0; const pend = new Map();
  ws.on('message', m => { const d = JSON.parse(m); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } });
  const cdp = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });

  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.enable');
  await cdp('Page.navigate', { url: pagina });
  await espera(1500);
  const evaluar = async expr => (await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result;
  await evaluar('document.fonts.ready.then(() => true)');
  const dur = (await evaluar('window.DUR')).result.value;

  const foto = async t => {
    await evaluar(`render(${t})`);
    const r = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 94 });
    return Buffer.from(r.result.data, 'base64');
  };

  if (soloSegundo !== undefined) { // vistas previas: varios segundos separados por coma
    for (const s of soloSegundo.split(',')) fs.writeFileSync(salida.replace(/\.\w+$/, `_${s}.jpg`), await foto(Number(s)));
  } else {
    const ff = spawn(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
      '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-preset', 'medium', '-c:a', 'aac', '-shortest',
      '-movflags', '+faststart', salida], { stdio: ['pipe', 'inherit', 'inherit'] });
    const total = Math.round(dur * FPS);
    for (let f = 0; f < total; f++) {
      const img = await foto(f / FPS);
      if (!ff.stdin.write(img)) await new Promise(r => ff.stdin.once('drain', r));
      if (f % 250 === 0) console.log(`cuadro ${f}/${total}`);
    }
    ff.stdin.end();
    await new Promise(r => ff.on('close', r));
    console.log('Video listo:', salida);
  }
  ws.close(); chrome.kill();
}

main().catch(e => { console.error(e); process.exit(1); });
