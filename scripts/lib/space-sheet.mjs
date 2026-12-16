// Drive the sidebar's space sheet (LOAF-73) from a verifier: "+" opens it to
// create a space, the space's name to edit one, and nothing changes until
// Create or Save. Shared because every verifier that makes a space goes
// through it.
//
//   const sheet = spaceSheet(expr => ev(c, expr));
//   await sheet.create('Work', {icon: 'briefcase', color: '#232E3E', text: 'dark'});
//   await sheet.edit({color: '#e0a458'});
//   await sheet.remove();
//
// `run` evaluates an expression in the sidebar page and returns its value.
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function spaceSheet(run) {
  const until = async (expr, ms = 6000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try { if (await run(expr)) return true; } catch {}
      await sleep(150);
    }
    return false;
  };
  const click = sel => run(`(() => { const x = document.querySelector(${JSON.stringify(sel)});
                                     if (!x) return false; x.click(); return true; })()`);
  const isOpen = () => run(`document.querySelector('#space-sheet').hidden === false`);

  // Pick a preset colour, flipping through the pages until it shows.
  const pickColor = async color => {
    for (let i = 0; i < 4; i++) {
      if (await run(`(() => { const b = [...document.querySelectorAll('#swatches .swatch')]
                                  .find(s => s.title.toLowerCase() === ${JSON.stringify(color.toLowerCase())});
                              if (!b) return false; b.click(); return true; })()`)) {
        return true;
      }
      await click('#preset-next');
    }
    throw new Error(`no preset ${color}`);
  };

  // |gradient|: true switches the sheet to Gradient (its second colour is
  // derived from the first; |color| still sets the first), false to Solid.
  const fill = async ({name, icon, emoji, color, text, gradient} = {}) => {
    if (name !== undefined) {
      await run(`document.querySelector('#sheet-name').value = ${JSON.stringify(name)}; true`);
    }
    if (icon) {
      await click('#icon-picker [data-tab="icons"]');
      if (!await run(`(() => { const g = document.querySelector('#icon-picker .pick .glyph[data-icon=${JSON.stringify(icon)}]');
                               if (!g) return false; g.closest('button').click(); return true; })()`)) {
        throw new Error(`no icon ${icon}`);
      }
    }
    if (emoji) {
      await click('#icon-picker [data-tab="emoji"]');
      if (!await run(`(() => { const b = [...document.querySelectorAll('#icon-picker .pick')]
                                   .find(x => x.textContent === ${JSON.stringify(emoji)});
                               if (!b) return false; b.click(); return true; })()`)) {
        throw new Error(`no emoji ${emoji}`);
      }
    }
    if (gradient !== undefined) {
      // Picked presets go to the dot last touched: set the first colour
      // while it is the only one, then add the second.
      if (color) {
        await click('#fill-mode [data-fill="solid"]');
        await pickColor(color);
      }
      await click(`#fill-mode [data-fill="${gradient ? 'gradient' : 'solid'}"]`);
    } else if (color) {
      await pickColor(color);
    }
    if (text) {
      await click(`#text-mode [data-mode="${text}"]`);
    }
  };

  const api = {
    until,
    isOpen,
    fill,
    pickColor,
    async openNew() {
      await click('#newspace');
      if (!await until(`document.querySelector('#space-sheet').hidden === false`)) throw new Error('sheet did not open');
    },
    async openEdit() {
      await click('#space-head .space-name');
      if (!await until(`document.querySelector('#space-sheet').hidden === false`)) throw new Error('sheet did not open');
    },
    async save() {
      await click('#sheet-save');
      await until(`document.querySelector('#space-sheet').hidden === true`);
      await sleep(400);  // the browser's update: the list, then the switch
    },
    async cancel() {
      await click('#sheet-cancel');
      await until(`document.querySelector('#space-sheet').hidden === true`);
    },
    // Create a space and wait until it is the active one.
    async create(name, opts = {}) {
      await api.openNew();
      await api.fill({name, ...opts});
      await api.save();
      await until(`document.querySelector('#space-head .space-name')?.textContent.trim() === ${JSON.stringify(name)}`);
    },
    async edit(opts) {
      await api.openEdit();
      await api.fill(opts);
      await api.save();
    },
    // Delete the active space: Delete, then Delete again to confirm.
    async remove() {
      await api.openEdit();
      await click('#sheet-delete');
      await sleep(150);
      await click('#sheet-delete');
      await until(`document.querySelector('#space-sheet').hidden === true`);
    },
  };
  return api;
}
