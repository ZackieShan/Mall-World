// The standard Gamepad layout describes physical positions, even when the
// letters printed on the buttons differ. Leave unknown layouts alone.
const xbox = { use: 'A', run: 'RT', menu: 'Menu' };
const sony = { use: '×', run: 'R2', menu: 'Options' };
const nintendo = { use: 'B', run: 'ZR', menu: '+' };
function labels(id) {
  if (/057e|nintendo|switch|joy-con/i.test(id)) return nintendo;
  if (/054c|sony|playstation|dualsense|dualshock|^wireless controller/i.test(id)) return sony;
  return xbox;
}

// A radial dead zone preserves diagonal direction. Rescale the remaining
// travel so walking can start slowly and small camera corrections are easy.
function stick(x = 0, y = 0, look = false) {
  const length = Math.hypot(x, y);
  if (length <= 0.17) return [0, 0];
  const amount = (Math.min(1, length) - 0.17) / 0.83;
  const scale = amount * (look ? 0.35 + 0.65 * amount : 1) / length;
  return [x * scale, y * scale];
}

const previous = new Map();
let active = null;
export function clearController() { active = null; }

export function pollController() {
  let pads;
  try { pads = navigator.getGamepads?.() || []; }
  catch { pads = []; } // Embedded pages can deny access.
  const focused = !document.hidden && document.hasFocus();
  const lost = active !== null && !pads[active]?.connected;
  if (lost) active = null;
  for (const index of previous.keys()) if (!pads[index]?.connected) previous.delete(index);

  let selected = null;
  for (const pad of pads) {
    if (!pad?.connected || pad.mapping !== 'standard') continue;
    const down = i => !!pad.buttons[i]?.pressed;
    const last = previous.get(pad.index);
    const use = down(0) && !last?.use, menu = down(9) && !last?.menu;
    previous.set(pad.index, { use: down(0), menu: down(9) });
    if (!focused || lost) continue;
    const [x, y] = stick(pad.axes[0], pad.axes[1]);
    const [lookX, lookY] = stick(pad.axes[2], pad.axes[3], true);
    const mx = +down(15) - down(14) || x, mz = +down(13) - down(12) || y;
    const run = down(7) || down(10);
    // A fresh button press takes precedence over a different pad's stick.
    if (use || menu || (!selected && (mx || mz || lookX || lookY || run))) {
      selected = { index: pad.index, labels: labels(pad.id), mx, mz, lookX, lookY, run, use, menu };
    }
  }
  if (selected) active = selected.index;
  return { lost, selected };
}
