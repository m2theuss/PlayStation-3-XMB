'use strict';
// Tunable config map for particle count/opacity/size/flow/interaction, plus slider metadata for the controls panel.
// Consumed by `particles.js` at render time and by `settings-panels.js` for live UI generation.

window.PARTICLE_SETTINGS = {
  count: 2048,
  opacity: 1.0,
  sizeBase: 1.0,
  sizeVar: 1.0,
  flowSpeed: 0.18,
  interactionStrength: 1.0,
};

window.PARTICLE_SETTINGS_META = {
  count: { min: 10, max: 4096, step: 1, decimals: 0 },
  opacity: { min: 0, max: 2, step: 0.01 },
  sizeBase: { min: 0.2, max: 3, step: 0.02 },
  sizeVar: { min: 0, max: 3, step: 0.02 },
  flowSpeed: { min: 0, max: 1.5, step: 0.01 },
  interactionStrength: { min: 0, max: 3, step: 0.05 },
};
