// Draw at double resolution when the landscape is first selected. Separate
// layers let CSS move the clouds and water without redrawing them.
function drawLandscape(scene) {
  const layer = (name) => {
    const ctx = scene.querySelector(`.${name}`).getContext('2d');
    ctx.scale(2, 2);
    return ctx;
  };
  drawClouds(layer('clouds'));
  let ctx = layer('sky');
  const sky = ctx.createLinearGradient(0, 0, 0, 300);
  sky.addColorStop(0, '#292337');
  sky.addColorStop(0.34, '#a45c79');
  sky.addColorStop(0.59, '#ffab9c');
  sky.addColorStop(1, '#302238');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 720, 300);

  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(255,231,226,${Math.random() * 0.7})`;
    ctx.beginPath();
    ctx.arc(
      Math.random() * 720,
      Math.random() * 135,
      Math.random() * 0.9,
      0,
      2 * Math.PI,
    );
    ctx.fill();
  }
  ctx.fillStyle = '#ffe0cb';
  ctx.beginPath();
  ctx.arc(360, 104, 40, 0, 2 * Math.PI);
  ctx.fill();

  ctx = layer('ridges');
  // Layer the ridges from the distant shore to the foreground.
  const ridges = [
    ['#c16c7f', 157, 19, 0.4],
    ['#96506a', 165, 30, 1.6],
    ['#673950', 176, 42, 3.3],
    ['#41283f', 188, 63, 4.5],
    ['#251c30', 209, 88, 6.3],
  ];
  for (const [color, shore, height, phase] of ridges) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, shore);
    for (let x = 0; x <= 720; x++) {
      const slope = Math.max(0, (Math.abs(x - 360) - (shore - 157) * 3) / 270);
      const ridge =
        1 +
        0.32 * Math.sin(x / 53 + phase) +
        0.17 * Math.cos(x / 21 - phase) +
        0.05 * Math.sin(x / 6 + phase);
      ctx.lineTo(x, shore - slope * (height * ridge + Math.random() * 2));
    }
    ctx.lineTo(720, shore);
    ctx.fill();
  }

  // Broken reflections widen towards the near edge of the lake.
  const water = [layer('water'), layer('water.second')];
  for (let i = 0; i < 1500; i++) {
    // Each layer gets both the sun's path and the darker open water.
    ctx = water[(i >> 1) % 2];
    const depth = Math.random();
    const width = 1 + Math.random() * (4 + 25 * depth);
    const x =
      i % 2
        ? Math.random() * 720
        : 360 + (Math.random() - Math.random()) * (38 + depth * 110);
    ctx.fillStyle =
      Math.abs(x - 360) < 36 + depth * 52
        ? `rgba(255,214,183,${Math.random() * (0.7 - depth * 0.6)})`
        : 'rgba(55,24,58,0.2)';
    if (Math.abs(x - 360) < 425 * depth) {
      ctx.fillRect(x - width / 2, 157 + depth * 143, width, 0.4 + depth * 0.8);
    }
  }
}

// Draw soft streaks twice so that the strip repeats after half its width.
function drawClouds(ctx) {
  for (let i = 0; i < 9; i++) {
    const centre = i * 80 + Math.random() * 50;
    const y = 30 + Math.random() * 90;
    const length = 45 + Math.random() * 65;
    for (let j = 0; j < 9; j++) {
      const x = centre + (Math.random() - 0.5) * length * 1.5;
      const top = y + (Math.random() - 0.5) * 9;
      const radius = length * (0.3 + Math.random() * 0.4);
      for (const offset of [-720, 0, 720, 1440]) {
        ctx.save();
        ctx.translate(x + offset, top);
        ctx.scale(1, 0.13);
        const puff = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
        puff.addColorStop(0, 'rgba(255,205,196,0.2)');
        puff.addColorStop(1, 'rgba(255,205,196,0)');
        ctx.fillStyle = puff;
        ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
        ctx.restore();
      }
    }
  }
}
