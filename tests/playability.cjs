// Drive the actual stage logic in Chromium. Skip GPU draws and advance time
// explicitly so a long ride or a pause can be verified without real-time waits.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/engine.js', async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/export function (render|capture)\(\w+\) \{/g, '$& return;');
      await route.fulfill({ response, body });
    });
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame;
      window.requestAnimationFrame = fn => {
        if (fn.name !== 'frame') return raf.call(window, fn);
        window.frameStep = fn;
      };
    });
    const url = process.argv.slice(2).find(arg => !arg.startsWith('--')) || 'http://127.0.0.1:8000/';
    await page.goto(url + '?debug&low&scale=0.5');
    const controller = process.argv.includes('--controller');
    if (!controller) await page.locator('#enter').click();
    await page.waitForFunction(() => window.mall && window.frameStep);
    const results = await page.evaluate(async controller => {
      const { S, ctx, player, go, goStage, dbg, zones } = window.mall;
      const prompt = document.getElementById('prompt'), msg = document.getElementById('msg');
      const passed = [];
      function check(ok, label) {
        if (!ok) throw Error(label + ' ' + JSON.stringify({ stage: S.stage, x: player.x, z: player.z, prompt: prompt.textContent, msg: msg.textContent }));
        passed.push(label);
      }
      let ms = 0;
      const tick = (n = 1) => { for (let i = 0; i < n; i++) frameStep(ms += 50); };
      const pad = { index: 1, connected: true, mapping: 'standard', id: 'Xbox',
        axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
      const press = i => { pad.buttons[i].pressed = true; tick(); pad.buttons[i].pressed = false; tick(); };
      if (controller) {
        Object.defineProperty(navigator, 'getGamepads', { value: () => [null, pad.connected ? pad : null] });
        pad.axes[2] = 0.6; tick();
        check(document.getElementById('enter').textContent.includes('(A)'), 'controller title hint');
        pad.axes.fill(0.09);
        press(0);
        const { x, z, yaw, pitch } = player;
        tick(10);
        check(S.mode === 'play' && !document.pointerLockElement, 'start without mouse capture');
        check(x === player.x && z === player.z && yaw === player.yaw && pitch === player.pitch, 'stick drift filtered');
        pad.axes = [0, -0.5, 0.6, -0.7]; tick(6);
        check(player.x > x && player.x < x + 0.3 && player.yaw < yaw && player.pitch > pitch, 'analog walk and look');
        pad.axes.fill(0);
        pad.buttons[9].pressed = true; tick();
        const paused = S.time;
        tick(10);
        check(S.paused && paused === S.time, 'holding Menu keeps game paused');
        pad.buttons[9].pressed = false; tick(); press(9);
        check(!S.paused, 'Menu resumes');
        pad.buttons[12].pressed = true; pad.buttons[10].pressed = true; tick(10);
        check(Math.hypot(player.vx, player.vz) > 4, 'D-pad and L3 hurry');
        pad.connected = false; tick();
        check(S.paused && !player.vx && !player.vz, 'unplug pauses and stops motion');
        pad.buttons[12].pressed = pad.buttons[10].pressed = false;
        pad.id = 'DualSense'; pad.connected = true; press(0);
        check(!S.paused, 'reconnect and resume');
        go(x, z, yaw, pitch);
      }
      function run(yaw, frames) {
        player.yaw = yaw;
        if (controller) { pad.axes[1] = -1; pad.buttons[7].pressed = true; }
        else ctx.keys.ShiftLeft = ctx.keys.KeyW = true;
        tick(frames);
        pad.axes[1] = 0; pad.buttons[7].pressed = false;
        ctx.keys.ShiftLeft = ctx.keys.KeyW = false;
        tick(15);
      }
      const use = (repeat = false) => controller ? press(0) : window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', repeat }));
      tick(60);
      go(0, 6); tick();
      check(!dbg.lift.want && msg.textContent.includes('food court'), 'early lift visit gives a clue');
      go(-4.5, -22); tick();
      check(S.seen.family && zones.food.people.filter(p => p.def.family).every(p => p.frozen), 'freeze unlocks lift');
      go(0, 6); tick(22); run(Math.PI, 13);
      check(prompt.textContent.includes('button'), 'lift is usable');
      if (controller) {
        check(prompt.textContent.includes('(×)'), 'PlayStation interaction hint');
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
        check(prompt.textContent.includes('(E)'), 'prompt switches back to keyboard');
      }
      use(); tick(40);
      check(S.stage === 'ride', 'lift departure');
      tick(405);
      check(S.stage === 'hall', 'lift arrival');
      go(2, -95, 0); tick(50);
      check(dbg.hall.signs.flat().some(s => s.g.visible && s.words.material.color.r < 1), 'wave of dim signs');
      run(0, 459);
      check(player.z > dbg.hall.escZ && player.z < dbg.hall.escZ + 6, 'escalator approach');
      run(Math.PI / 2, 8); run(0, 40);
      check(S.lockMove, 'escalator boards');
      tick(1000);
      check(S.stage === 'upper' && !S.lockMove, 'escalator arrival');
      go(9.55, 557, 0); tick(); use(); tick(18); run(0, 10);
      check(player.z < 555.35, 'back door');
      go(-28.8, 552.5); tick(); use(); tick(20); run(Math.PI / 2, 30);
      check(S.stage === 'bath', 'bathroom entry');
      go(-37.25, 552.25, 0); tick(); use(); tick(); use(); tick();
      check(!dbg.bath.exit && !prompt.textContent && msg.textContent === 'locked.', 'same stall stays locked');
      if (controller) { pad.buttons[0].pressed = true; tick(); }
      go(-44.95, 552.25, 0); tick();
      if (!controller) use(true);
      tick();
      check(!dbg.bath.exit, 'held input ignored');
      if (controller) { pad.buttons[0].pressed = false; tick(); use(); }
      else prompt.click();
      tick(20);
      const original = dbg.bath.exit;
      check(original && dbg.bath.spill.visible, 'second stall opens');
      run(Math.PI / 2, 175);
      const next = dbg.bath.live.find(d => d.key === dbg.bath.exit);
      check(next && next.key !== original, 'lost portal reappears');
      go(next.x + 0.45, next.z + 0.9, 0); tick(18); run(0, 10);
      check(S.stage === 'hosp', 'walk through relocated portal');
      go(-300, 85, 0); tick(); use(); tick(24);
      const pausedAt = S.time;
      window.dispatchEvent(new Event('blur')); tick(100);
      check(S.paused && S.time === pausedAt && S.stage === 'hosp', 'pause during a transition');
      if (controller) press(0);
      else document.querySelector('#pause button').click();
      tick(25);
      check(S.stage === 'beach' && msg.textContent === 'the beach.', 'resume clears old captions');
      run(Math.PI / 2, 460); run(0, 200);
      check(player.x > -104 && player.z > 599 && S.stage === 'beach', 'hotel boundary');
      go(-111, 555); tick();
      check(S.stage === 'beach', 'distant positions cannot enter school');
      await goStage('beach', { trolley: true }); tick(500);
      check(dbg.tro.state === 'stopped', 'trolley arrives');
      run(Math.PI, 20);
      check(prompt.textContent.includes('get on'), 'board from the building side');
      use(); tick(610);
      check(!S.lockMove && player.x > 54 && Math.abs(player.z - 555) < 1, 'school drop-off');
      run(0, 125);
      check(player.z > 546, 'bounded school approach');
      go(55, 555); run(Math.PI / 2, 74);
      check(S.stage === 'school', 'enter through the school door');
      go(37.1, 558, Math.PI); run(Math.PI, 8); tick(230);
      check(S.mode === 'end', 'desk triggers ending');
      if (controller) press(0);
      else document.getElementById('again').click();
      tick(3);
      check(S.mode === 'play' && S.stage === 'mall' && !S.seen.family && !ctx.memories.length, 'replay resets progress');
      return passed;
    }, controller);
    assert.deepEqual(errors, []);
    console.log(results.join('\n'));
  } finally {
    await browser.close();
  }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
