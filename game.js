// THE MALL WORLD
// A walk through a dream of a shopping mall, in the order the dream goes.
// The places come from Blender (blender/build_mall.py); engine.js draws them;
// people.js fills them with people who have no faces. This file is the dream.

import { THREE, $, canvas, params, TOUCH, LOW, renderer, scene, camera, world, zones, extras, dyn, post, fx, render, resize, govern,
  loadWorld, buildSigns, trimLightmaps, capture } from './engine.js';
import { loadPeople, populate, updatePeople } from './people.js';
import { createAudio } from './audio.js';
import { pollController, clearController } from './controller.js';
import { stageDefs, dbg } from './stages.js';

// ------------------------------------------------------------------- state
export const audio = createAudio();
export const S = {
  mode: 'title', paused: false,          // title | play | end
  stage: null, seen: {}, time: 0, startedAt: 0, lockMove: false, lockLook: false,
};
export const player = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, bob: 0, stride: 0, r: 0.3, eye: 1.62, surface: 'tile', speedK: 1, walkSpeed: 1.85 };
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const keys = {};
const input = { mx: 0, mz: 0, moveZ: 0, lookX: 0, lookY: 0, run: false };
let padLabels = null;

// --------------------------------------------------------------- messages
const msgEl = $('msg');
const msgQueue = [];
let msgUntil = 0, msgGap = 0;
export function say(text, hold = 4.4) { msgQueue.push({ text, hold, expires: S.time + 15 }); }
// Immediate feedback takes precedence over the narrator.
export function sayNow(text, hold) {
  clearMessages();
  say(text, hold);
  updateMessages(S.time);
}
export function sayOnce(key, text, hold) { if (S.seen[key]) return false; S.seen[key] = true; say(text, hold); return true; }
function updateMessages(t) {
  if (msgUntil && t > msgUntil) { msgEl.classList.remove('on'); msgUntil = 0; msgGap = t + 0.8; }
  while (msgQueue.length && msgQueue[0].expires < t) msgQueue.shift();
  if (!msgUntil && t >= msgGap && msgQueue.length) {
    const m = msgQueue.shift();
    msgEl.textContent = m.text;
    msgEl.classList.add('on');
    msgUntil = t + m.hold;
  }
}
export function clearMessages() { msgQueue.length = 0; msgEl.classList.remove('on'); msgUntil = msgGap = 0; }

// something said out loud by someone in the dream: sits higher, in quotes
const voiceEl = $('voice');
let voiceUntil = 0;
export function voice(text, hold = 2.6) { voiceEl.textContent = text; voiceEl.classList.add('on'); voiceUntil = S.time + hold; }

// a thing you can do
const promptEl = $('prompt');
let promptAction = null;
export function prompt(text, action) {
  promptAction = text ? action : null;
  if (promptEl.dataset.t === text) return;
  promptEl.dataset.t = text || '';
  renderPrompt();
  promptEl.classList.toggle('on', !!text);
}
function renderPrompt() {
  const text = promptEl.dataset.t || '';
  const button = padLabels?.use || (TOUCH ? '' : 'E');
  promptEl.textContent = text && button ? text + '   (' + button + ')' : text;
}
function doUse() {
  if (S.mode !== 'play' || S.paused || !promptAction) return;
  const action = promptAction;
  prompt('', null);
  action();
}
promptEl.addEventListener('click', doUse);
promptEl.addEventListener('touchend', (e) => { e.preventDefault(); doUse(); });

// fades are done in the final shader so they sit under the grain
const fadeState = { v: 1, target: 1, rate: 1, color: new THREE.Color(0, 0, 0) };
export function fade(to, color = '#000', ms = 1400) {
  fadeState.color.set(color); post.fadeColor.copy(fadeState.color);
  fadeState.target = to; fadeState.rate = ms <= 0 ? 1e9 : 1000 / ms;
  if (ms <= 0) { fadeState.v = to; post.fade = to; }
}

// ------------------------------------------------------------ grade + fog
const grade = { exposure: 1, fog: new THREE.Color(0.5, 0.5, 0.5), density: 0.004, tint: new THREE.Color(1, 1, 1), bloom: 0.55, grain: 0.055, sat: 0.92, warp: 0 };
const gradeNow = { exposure: 1, density: 0.004, bloom: 0.55, grain: 0.055, sat: 0.92, warp: 0 };
export function setGrade(g, instant) {
  if (g.exposure != null) grade.exposure = g.exposure;
  if (g.fog) grade.fog.setRGB(...g.fog);
  if (g.density != null) grade.density = g.density;
  if (g.tint) grade.tint.setRGB(...g.tint);
  for (const k of ['bloom', 'grain', 'sat', 'warp']) if (g[k] != null) grade[k] = g[k];
  if (instant) { Object.assign(gradeNow, { exposure: grade.exposure, density: grade.density, bloom: grade.bloom, grain: grade.grain, sat: grade.sat, warp: grade.warp });
    scene.fog.color.copy(grade.fog); post.tint.copy(grade.tint); }
}
function updateGrade(dt) {
  const k = Math.min(1, dt * 1.6);
  for (const key of ['exposure', 'density', 'bloom', 'grain', 'sat', 'warp']) gradeNow[key] += (grade[key] - gradeNow[key]) * k;
  scene.fog.color.lerp(grade.fog, k); post.tint.lerp(grade.tint, k);
  scene.fog.density = gradeNow.density;
  post.exposure = gradeNow.exposure; post.bloom = gradeNow.bloom; post.grain = gradeNow.grain; post.sat = gradeNow.sat; post.warp = reducedMotion.matches ? 0 : gradeNow.warp;
  fadeState.v += Math.sign(fadeState.target - fadeState.v) * Math.min(Math.abs(fadeState.target - fadeState.v), fadeState.rate * dt);
  post.fade = fadeState.v;
}

// --------------------------------------------------------------- collisions
export const colliders = [];
export const dynColliders = [];        // boxes the stage moves around: [x0, z0, x1, z1]
let activeZones = [];
export function showZones(names, solid) {
  for (const z of Object.values(zones)) z.group.visible = false;
  activeZones = names.filter((n) => zones[n]);
  colliders.length = 0;
  const used = new Set();
  for (const n of activeZones) {
    zones[n].group.visible = true;
    used.add(zones[n].def.atlas);
    if (zones[n].def.kind === 'static' && (!solid || solid.includes(n))) for (const c of zones[n].def.colliders) colliders.push(c);
  }
  trimLightmaps(used);
}
export function addColliders(list, ox = 0, oz = 0) { for (const c of list) colliders.push([c[0] + ox, c[1] + oz, c[2] + ox, c[3] + oz]); }
export function collide(p, r) {
  for (let pass = 0; pass < 2; pass++) {
    for (const set of [colliders, dynColliders]) for (let i = 0; i < set.length; i++) {
      const c = set[i];
      if (p.x < c[0] - r || p.x > c[2] + r || p.z < c[1] - r || p.z > c[3] + r) continue;
      const nx = Math.max(c[0], Math.min(p.x, c[2])), nz = Math.max(c[1], Math.min(p.z, c[3]));
      const dx = p.x - nx, dz = p.z - nz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-9) { const d = Math.sqrt(d2); p.x = nx + dx / d * r; p.z = nz + dz / d * r; }
      else {  // centre is inside the box: push out through the nearest side
        const l = p.x - c[0], rr = c[2] - p.x, t = p.z - c[1], b = c[3] - p.z, m = Math.min(l, rr, t, b);
        if (m === l) p.x = c[0] - r; else if (m === rr) p.x = c[2] + r; else if (m === t) p.z = c[1] - r; else p.z = c[3] + r;
      }
    }
  }
}
export const inRect = (r, x, z, pad = 0) => x > r[0] - pad && x < r[2] + pad && z > r[1] - pad && z < r[3] + pad;

// -------------------------------------------------------------------- input
let locked = false, dragging = false;
const pauseHint = document.querySelector('#pause p.small');
const defaultPause = pauseHint.textContent;
let defaultKeys;
function showControls(labels) {
  if (labels === padLabels) return;
  padLabels = labels;
  const suffix = labels ? '  (' + labels.use + ')' : '';
  const guide = labels && 'Left stick / D-pad = walk · Right stick = look · ' +
    labels.run + ' / L3 = hurry · ' + labels.use + ' = use · ' + labels.menu + ' = pause';
  $('keys').textContent = guide || defaultKeys;
  $('enter').textContent = 'Fall asleep' + suffix;
  $('again').textContent = 'Dream again' + suffix;
  pauseHint.textContent = guide ? guide + '. Press ' + labels.use + ' or ' + labels.menu + ' to resume.' : defaultPause;
  canvas.style.cursor = labels ? 'none' : '';
  renderPrompt();
}
function localControls() {
  clearController();
  showControls(null);
}
function localGesture() {
  localControls();
  if (S.mode === 'play' && !S.paused) audio.unlock();
}
function readController() {
  const { lost, selected: pad } = pollController();
  if (lost) {
    showControls(null);
    pause();
    if (S.paused) pauseHint.textContent = 'Controller disconnected. Reconnect and press the bottom face button, or click to resume.';
  }
  if (!pad) return null;
  showControls(pad.labels);
  if (pad.use || pad.menu) {
    if (S.mode === 'title') begin();
    else if (S.mode === 'end') $('again').click();
    else if (S.paused) resume();
    else if (pad.menu) pause();
    else doUse();
  }
  return pad;
}
function lock() {
  if (padLabels || TOUCH || locked || !canvas.requestPointerLock) return;
  try { canvas.requestPointerLock()?.catch(() => {}); } catch { /* drag-to-look still works */ }
}
function resetInput() {
  for (const k in keys) keys[k] = false;
  dragging = input.run = false;
  touches.move = touches.look = null;
  stick.style.display = 'none';
  input.mx = input.mz = input.moveZ = input.lookX = input.lookY = 0;
  player.vx = player.vz = 0;
}
function pause() {
  if (S.mode !== 'play' || S.paused) return;
  S.paused = true;
  resetInput();
  audio.pause();
  $('pause').classList.remove('hidden');
  if (document.pointerLockElement === canvas) document.exitPointerLock();
}
function resume() {
  if (!S.paused || document.hidden) return;
  S.paused = false;
  if (!padLabels) pauseHint.textContent = defaultPause;
  last = 0;
  $('pause').classList.add('hidden');
  audio.resume();
  lock();
}
addEventListener('pointerdown', localGesture, true);
addEventListener('keydown', (e) => {
  localGesture();
  if (S.mode !== 'play') return;
  if (e.code === 'Escape' && !e.repeat) { pause(); return; }
  if (S.paused) {
    if (e.code === 'Enter' && !e.repeat) { e.preventDefault(); resume(); }
    return;
  }
  keys[e.code] = true;
  if ((e.code === 'KeyE' || e.code === 'Enter') && !e.repeat) { e.preventDefault(); doUse(); }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
document.addEventListener('pointerlockchange', () => {
  const wasLocked = locked;
  locked = document.pointerLockElement === canvas;
  if (wasLocked && !locked) pause();
});
$('pause').addEventListener('click', resume);
$('pauseTouch').addEventListener('click', pause);
canvas.addEventListener('mousedown', () => {
  if (S.mode !== 'play' || S.paused) return;
  dragging = true;
  if (!locked) lock(); else doUse();
});
addEventListener('mouseup', () => { dragging = false; });
addEventListener('mousemove', (e) => {
  if (S.mode !== 'play' || S.paused) return;
  if (e.movementX || e.movementY) localControls();
  if (locked || dragging) { input.lookX += e.movementX; input.lookY += e.movementY; }
});

// touch: left thumb walks, right thumb looks
const stick = $('stick'), nub = stick.firstElementChild;
const touches = { move: null, look: null };
canvas.addEventListener('touchstart', (e) => {
  e.preventDefault();
  if (S.mode !== 'play' || S.paused) return;
  for (const t of e.changedTouches) {
    if (t.clientX < innerWidth * 0.45 && !touches.move) {
      touches.move = { id: t.identifier, x0: t.clientX, y0: t.clientY };
      stick.style.display = 'block'; stick.style.left = t.clientX + 'px'; stick.style.top = t.clientY + 'px'; nub.style.transform = '';
    } else if (!touches.look) touches.look = { id: t.identifier, x: t.clientX, y: t.clientY };
  }
}, { passive: false });
canvas.addEventListener('touchmove', (e) => {
  e.preventDefault();
  if (S.mode !== 'play' || S.paused) return;
  for (const t of e.changedTouches) {
    if (touches.move && t.identifier === touches.move.id) {
      let dx = (t.clientX - touches.move.x0) / 55, dy = (t.clientY - touches.move.y0) / 55;
      const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
      input.mx = dx; input.mz = dy; input.run = l > 1.7;
      nub.style.transform = `translate(${dx * 40}px, ${dy * 40}px)`;
    } else if (touches.look && t.identifier === touches.look.id) {
      input.lookX += (t.clientX - touches.look.x) * 2.2; input.lookY += (t.clientY - touches.look.y) * 2.2;
      touches.look.x = t.clientX; touches.look.y = t.clientY;
    }
  }
}, { passive: false });
const touchEnd = (e) => {
  for (const t of e.changedTouches) {
    if (touches.move && t.identifier === touches.move.id) { touches.move = null; input.mx = input.mz = 0; input.run = false; stick.style.display = 'none'; }
    if (touches.look && t.identifier === touches.look.id) touches.look = null;
  }
};
canvas.addEventListener('touchend', touchEnd);
canvas.addEventListener('touchcancel', touchEnd);

// ------------------------------------------------------------------- player
export const cam = { roll: 0, lift: 0, shake: 0, fovAdd: 0 };
function updatePlayer(dt, t, pad) {
  if (!S.lockLook) {
    const sens = 0.0022;
    player.yaw -= input.lookX * sens; player.pitch -= input.lookY * sens;
    const turn = (keys.ArrowLeft || keys.KeyQ ? 1 : 0) - (keys.ArrowRight ? 1 : 0);
    player.yaw += (turn * 1.9 - (pad?.lookX || 0) * 2.55) * dt;
    player.pitch -= (pad?.lookY || 0) * 1.85 * dt;
    player.pitch = Math.max(-1.35, Math.min(1.35, player.pitch));
  }
  input.lookX = input.lookY = 0;
  // The escalator still responds to forward input while carrying the player.
  input.moveZ = input.mz + (pad?.mz || 0) + (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0);
  let moved = 0;
  if (!S.lockMove) {
    let mx = input.mx + (pad?.mx || 0) + (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    let mz = input.moveZ;
    const l = Math.hypot(mx, mz); if (l > 1) { mx /= l; mz /= l; }
    const run = keys.ShiftLeft || keys.ShiftRight || input.run || pad?.run;
    const speed = (run ? 5.1 : player.walkSpeed) * player.speedK;
    const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
    const tx = (mx * c + mz * s) * speed, tz = (-mx * s + mz * c) * speed;
    const k = 1 - Math.exp(-dt * 10);
    player.vx += (tx - player.vx) * k; player.vz += (tz - player.vz) * k;
    const ox = player.x, oz = player.z;
    const steps = Math.max(1, Math.ceil(dt / 0.02));          // small steps so a slow frame can't skip through a wall
    for (let i = 0; i < steps; i++) { player.x += player.vx * dt / steps; player.z += player.vz * dt / steps; collide(player, player.r); }
    moved = Math.hypot(player.x - ox, player.z - oz);
    // One cycle per footfall. Keep the fractional step through changes of pace.
    player.stride += moved / (run ? 1.28 : Math.max(0.76, player.walkSpeed / 2.25));
    if (player.stride >= 1) { player.stride %= 1; audio.step(player.surface); }
  } else { player.vx = player.vz = 0; }
  const bob = -Math.cos(player.stride * 2 * Math.PI) * 0.023 * Math.min(1, moved / dt);
  player.bob += (bob - player.bob) * (1 - Math.exp(-dt * 24));
  sync(t);
  return moved;
}
// put the camera where the player is (stages that carry the player call this again after moving them)
export function sync(t = S.time) {
  const sh = !reducedMotion.matches && cam.shake ? (Math.sin(t * 47) + Math.sin(t * 31.7)) * 0.5 * cam.shake : 0;
  camera.position.set(player.x, player.y + player.eye + (reducedMotion.matches ? 0 : player.bob) + cam.lift + sh * 0.02, player.z);
  camera.rotation.set(player.pitch + sh * 0.004, player.yaw, reducedMotion.matches ? 0 : cam.roll);
}

// ---------------------------------------------------------------- the signs
const v3 = new THREE.Vector3(), fwd = new THREE.Vector3();
function updateSigns(dt) {
  camera.getWorldDirection(fwd);
  for (const s of dyn.signs) {
    if (!s.zone.group.visible || !s.g.visible) continue;
    s.g.getWorldPosition(v3).sub(camera.position);
    const dist = v3.length();
    if (dist > 60) continue;
    const facing = -v3.dot(s.n) / dist;                  // are we in front of it
    const gaze = v3.normalize().dot(fwd);
    if (dist < s.far && facing > 0.25 && gaze > 0.985) s.hold += dt; else s.hold = Math.max(0, s.hold - dt * 0.35);
    const target = s.hold > 0.5 ? 1 : 0;
    if (target && s.mix < 0.05) sayOnce('signs', 'you try to read it. the letters slide apart into shapes.', 5);
    s.mix += (target - s.mix) * Math.min(1, dt * 2.2);
    s.words.material.opacity = 1 - s.mix; s.shapes.material.opacity = s.mix;
  }
}

function updateAmbient(t) {
  dyn.screens.forEach((m, i) => { const f = 0.75 + 0.35 * Math.sin(t * (2.1 + i * 0.7) + i * 2) * Math.sin(t * 0.37 + i); m.color.copy(m.userData.base).multiplyScalar(f); });
  dyn.sky.position.copy(camera.position);
}

// ------------------------------------------------------------------- stages
export const memories = [];
let memAt = 0, memNext = 0;
export function remember() {
  if (memories.length < 14) memories.push(new THREE.WebGLRenderTarget(256, 144, { type: THREE.HalfFloatType, depthBuffer: false }));
  capture(memories[memNext % memories.length]); memNext++;
}
export const ctx = { fx, S, player, cam, audio, say, sayOnce, sayNow, voice, prompt, fade, setGrade, showZones, addColliders, colliders, dynColliders, memories, remember,
  collide, inRect, goStage, clearMessages, keys, input, endDream, sync };
let stage = null;
export async function goStage(name, opts = {}) {
  if (stage && stage.exit) stage.exit(ctx);
  clearMessages();
  voiceEl.classList.remove('on'); voiceUntil = 0;
  prompt('', null);
  dynColliders.length = 0;
  S.lockMove = S.lockLook = false;
  cam.roll = cam.lift = cam.shake = 0;
  player.speedK = 1;
  S.stage = name;
  stage = stageDefs[name];
  player.walkSpeed = stage.walkSpeed || 1.85;
  showZones(stage.zones || [], stage.solid);
  dyn.sky.visible = !!stage.sky;
  dyn.sky.material.color.setScalar(stage.skyGain || 1);
  fx.shadows = !!stage.shadows;
  fx.mirror = stage.mirror === 'sea' && world.shore.sea ? { y: world.shore.sea.level, hide: (stage.mirrorHide || []).map((n) => zones[n] && zones[n].group) } : null;
  if (stage.grade) setGrade(stage.grade, opts.instant || opts.keep === 'cut');
  player.y = stage.floorY || 0;
  player.surface = stage.surface || 'tile';
  if (stage.enter) await stage.enter(ctx, opts);
}

async function begin() {
  audio.start();
  $('title').classList.add('hidden');
  fade(1, '#000', 0);
  S.mode = 'play';
  S.startedAt = S.time;
  $('pauseTouch').hidden = !TOUCH;
  lock();
  const first = params.get('stage') || 'mall';
  const o = { instant: true };
  for (const [k, v] of params) if (k.startsWith('o.')) o[k.slice(2)] = v;       // ?stage=upper&o.at=dept (for testing)
  await goStage(stageDefs[first] ? first : 'mall', o);
  fade(0, '#000', 2600);
}
$('enter').addEventListener('click', begin);
$('again').addEventListener('click', async () => {
  $('end').classList.add('hidden');
  S.seen = {};
  for (const s of dyn.signs) {
    s.mix = s.hold = s.shapes.material.opacity = 0;
    s.words.material.opacity = 1;
  }
  for (const d of Object.values(stageDefs)) if (d.reset) d.reset(ctx);
  resetInput();
  for (const target of memories) target.dispose();
  memories.length = memNext = memAt = 0;
  player.bob = player.stride = 0;
  S.mode = 'play'; S.startedAt = S.time;
  $('pauseTouch').hidden = !TOUCH;
  audio.start(); lock();
  await goStage('mall', { instant: true });
  fade(0, '#000', 2600);
});

export async function endDream() {
  if (S.mode !== 'play') return;
  S.mode = 'end';
  $('pauseTouch').hidden = true;
  resetInput();
  const mins = Math.max(1, Math.round((S.time - S.startedAt) / 60));
  $('endstat').textContent = `${mins} minute${mins === 1 ? '' : 's'} asleep`;
  $('end').classList.remove('hidden');
  if (document.exitPointerLock) document.exitPointerLock();
  audio.fadeOut();
}

// --------------------------------------------------------------------- loop
let last = 0;
function frame(ms) {
  requestAnimationFrame(frame);
  const pad = readController();
  if (S.paused) return;
  // Motion, captions, fades and scene changes share a clock that stops on pause.
  const elapsed = last ? (ms - last) / 1000 : 0.016;
  const dt = Math.max(0.001, Math.min(0.1, elapsed));
  if (S.mode === 'play' && last) govern(elapsed);
  last = ms;
  S.time += dt;
  const t = S.time;
  updateMessages(t);
  if (voiceUntil && t > voiceUntil) { voiceEl.classList.remove('on'); voiceUntil = 0; }
  if (S.mode === 'play' && stage) {
    if (!padLabels && !TOUCH && !locked && S.stage === 'mall' && t - S.startedAt > 9) sayOnce('drag', 'drag to look around.', 3.5);
    const moved = updatePlayer(dt, t, pad);
    dynColliders.length = 0;
    updatePeople(dt, t, player, dynColliders);
    if (stage.update) stage.update(ctx, dt, t, moved);
    if (moved > 0.01 && t > memAt && post.fade < 0.2) { memAt = t + 7; S.wantMemory = true; }
  } else {
    updatePeople(dt, t, player, null);
    if (S.mode === 'title') {
      const sp = world.mall.spawn;
      camera.position.set(sp[0] + 3 + Math.sin(t * 0.07) * 3, 1.62, sp[2] + 1);
      camera.rotation.set(0.02, sp[3] + Math.sin(t * 0.11) * 0.25, 0);
    }
  }
  camera.updateMatrixWorld();
  for (const d of Object.values(stageDefs)) if (d.always) d.always(ctx, dt, t);
  if (S.mode === 'play') updateSigns(dt);
  updateAmbient(t);
  updateGrade(dt);
  if (stage && stage.pre) stage.pre(ctx, dt, t);
  render(t);
  if (S.wantMemory) { S.wantMemory = false; remember(); }
}

const bar = document.querySelector('#bar i');
loadWorld((f) => { bar.style.width = Math.round(f * 100) + '%'; }).then(async () => {
  for (const z of Object.values(zones)) if (z.def.kind !== 'cell') buildSigns(z);
  await loadPeople();
  populate();
  for (const d of Object.values(stageDefs)) if (d.init) await d.init(ctx);
  bar.style.width = '100%';
  showZones(stageDefs.mall.zones, stageDefs.mall.solid);
  dyn.sky.visible = true;
  setGrade(stageDefs.mall.grade, true);
  fade(0, '#000', 2200);
  const btn = $('enter');
  btn.disabled = false;
  btn.textContent = 'Fall asleep';
  if (TOUCH) $('keys').innerHTML = 'left thumb = walk &nbsp;|&nbsp; right thumb = look &nbsp;|&nbsp; tap a button to use it';
  defaultKeys = $('keys').textContent;
  requestAnimationFrame(frame);
  if (params.has('debug')) {
    window.mall = { S, player, camera, scene, renderer, world, zones, extras, dyn, post, stageDefs, goStage, ctx, dbg,
      go(x, z, yaw = player.yaw, pitch = 0) { player.x = x; player.z = z; player.yaw = yaw; player.pitch = pitch; },
      grade: (g) => setGrade(g, true) };
    if (params.has('auto')) begin();
  }
}).catch((e) => {
  console.error(e);
  $('tag').textContent = 'This page cannot be displayed. ' + (location.protocol === 'file:' ? 'serve this folder over http (see README).' : String(e.message || e));
});
