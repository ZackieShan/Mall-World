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
    await page.goto((process.argv[2] || 'http://127.0.0.1:8000/') + '?debug&low&scale=0.5');
    await page.locator('#enter').click();
    await page.waitForFunction(() => window.mall?.S.stage === 'mall' && window.frameStep);
    const results = await page.evaluate(async () => {
      const { S, ctx, player, go, goStage, dbg, zones } = window.mall;
      const prompt = document.getElementById('prompt'), msg = document.getElementById('msg');
      const passed = [];
      function check(ok, label) {
        if (!ok) throw Error(label + ' ' + JSON.stringify({ stage: S.stage, x: player.x, z: player.z, prompt: prompt.textContent, msg: msg.textContent }));
        passed.push(label);
      }
      let ms = 0;
      const tick = (n = 1) => { for (let i = 0; i < n; i++) frameStep(ms += 50); };
      function run(yaw, frames) {
        player.yaw = yaw;
        ctx.keys.ShiftLeft = ctx.keys.KeyW = true;
        tick(frames);
        ctx.keys.ShiftLeft = ctx.keys.KeyW = false;
        tick(15);
      }
      const use = (repeat = false) => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', repeat }));
      tick(60);
      go(0, 6); tick();
      check(!dbg.lift.want && msg.textContent.includes('food court'), 'early lift visit gives a clue');
      go(-4.5, -22); tick();
      check(S.seen.family && zones.food.people.filter(p => p.def.family).every(p => p.frozen), 'freeze unlocks lift');
      go(0, 6); tick(22); run(Math.PI, 13);
      check(prompt.textContent.includes('button'), 'lift is usable');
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
      go(-44.95, 552.25, 0); tick(); use(true); tick();
      check(!dbg.bath.exit, 'held key ignored');
      prompt.click(); tick(20);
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
      document.querySelector('#pause button').click(); tick(25);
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
      document.getElementById('again').click(); tick(3);
      check(S.mode === 'play' && S.stage === 'mall' && !S.seen.family && !ctx.memories.length, 'replay resets progress');
      return passed;
    });
    assert.deepEqual(errors, []);
    console.log(results.join('\n'));
  } finally {
    await browser.close();
  }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
