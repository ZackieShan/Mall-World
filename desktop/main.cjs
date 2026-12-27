const { app, BrowserWindow, protocol, session } = require('electron');
const { readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

// Serve only packaged content, with a standard origin for modules, fetch and WebGL.
const origin = 'mall://localhost';
protocol.registerSchemesAsPrivileged([{
  scheme: 'mall',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.wav': 'audio/wav',
};
async function resource(request) {
  const url = new URL(request.url);
  const file = url.pathname.slice(1);
  const type = types[path.extname(file)];
  if (url.host !== 'localhost' || request.method !== 'GET' || !type ||
      !/^(?:[\w-]+\/)*[\w.-]+$/.test(file) || file.includes('..')) {
    return new Response(null, { status: 404 });
  }
  try {
    const data = await readFile(path.join(app.getAppPath(), file));
    return new Response(data, { headers: { 'Content-Type': type, 'Content-Length': String(data.length) } });
  } catch {
    return new Response(null, { status: 404 });
  }
}

// The release test uses the same executable on a runner without a physical GPU.
const testId = process.env.MALL_WORLD_TEST;
const testing = /^[a-f0-9]{32}$/.test(testId);
if (testing) {
  app.commandLine.appendSwitch('use-angle', 'swiftshader');
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
}
async function report(result) {
  await writeFile(path.join(os.tmpdir(), 'mall-world-' + testId + '.json'), JSON.stringify(result));
  app.exit(result.ok ? 0 : 1);
}
async function checkGame(contents) {
  const result = await contents.executeJavaScript(`(async () => {
    const enter = document.getElementById('enter');
    const sleep = () => new Promise(resolve => setTimeout(resolve, 200));
    while (enter.disabled) await sleep();
    const api = typeof navigator.getGamepads === 'function' && navigator.getGamepads() != null;
    const pad = { index: 0, id: 'Xbox', mapping: 'standard', connected: true,
      axes: [0, -1, 0, 0], buttons: [{ pressed: true }] };
    Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] });
    const game = window.mall;
    while (game.S.time - game.S.startedAt < 0.3 || game.S.mode !== 'play') await sleep();
    const gl = game.renderer.getContext();
    const people = game.zones.food.people?.length || 0;
    const controller = api && game.player.x > game.world.mall.spawn[0] + 0.1;
    const ok = controller && game.S.stage === 'mall' && !gl.isContextLost() && people > 0 && game.renderer.info.render.calls > 0;
    return { ok, controller, stage: game.S.stage, people, renderer: gl.getParameter(gl.VERSION) };
  })()`, true);
  await report(result);
}

app.whenReady().then(async () => {
  protocol.handle('mall', resource);
  session.defaultSession.setPermissionRequestHandler((contents, permission, respond) => {
    respond(contents?.getURL().startsWith(origin + '/') && permission === 'pointerLock');
  });
  const win = new BrowserWindow({
    width: testing ? 800 : 1280, height: testing ? 600 : 800,
    minWidth: 640, minHeight: 480, backgroundColor: '#002830',
    title: 'The Mall World', autoHideMenuBar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true,
      autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: !testing },
  });
  win.removeMenu();
  const contents = win.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  contents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !input.isAutoRepeat) {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    }
  });
  if (testing) {
    const errors = [];
    contents.on('console-message', details => {
      if (details.level === 'error' && errors.length < 5) errors.push(details.message);
    });
    setTimeout(() => report({ ok: false, error: 'Loading timed out', errors }), 120000);
  }
  await win.loadURL(origin + '/index.html' + (testing ? '?debug&low&scale=0.5' : ''));
  if (testing) await checkGame(contents);
}).catch(error => {
  if (testing) return report({ ok: false, error: String(error) });
  console.error(error);
  app.exit(1);
});
app.on('window-all-closed', () => app.quit());
