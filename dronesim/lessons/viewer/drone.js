const droneModel = (() => {
  const MOTORS = [[0.124, 0.124], [-0.124, 0.124], [-0.124, -0.124], [0.124, -0.124]];
  const TURN_WAYS = [1, -1, 1, -1];
  const BLADE_REACH = 0.11;
  const FEET = -0.095;
  const SLOWED_TURNS = 4;
  const PIECE_LIFE = 6;
  const GRAVITY = 9.81;
  const COLORS = { hull: [88, 101, 115], arm: [74, 86, 99], motor: [52, 61, 71], window: [242, 209, 92], camera: [40, 47, 55], lens: [150, 175, 195], broken: [255, 107, 94], blade: [206, 215, 224], worn: [232, 150, 62] };

  function loft(rings, color) {
    const faces = [];
    for (let level = 1; level < rings.length; level++) {
      const low = rings[level - 1];
      const high = rings[level];
      low.forEach((corner, index) => {
        const next = (index + 1) % low.length;
        faces.push({ points: [corner, low[next], high[next], high[index]], color });
      });
    }
    faces.push({ points: [...rings[0]].reverse(), color }, { points: rings[rings.length - 1], color });
    return faces;
  }

  function ring(x, y, z, wide, long, count) {
    return Array.from({ length: count }, (_, index) => {
      const angle = ((index + 0.5) / count) * Math.PI * 2;
      return [x + wide * Math.cos(angle), y + long * Math.sin(angle), z];
    });
  }

  function arm([x, y]) {
    const length = Math.hypot(x, y);
    const along = [x / length, y / length];
    const slice = (distance, half, low, high) => [[-half, high], [half, high], [half, low], [-half, low]].map(([side, z]) =>
      [along[0] * distance + along[1] * side, along[1] * distance - along[0] * side, z]);
    return loft([slice(0.052, 0.022, -0.015, 0.01), slice(0.1, 0.017, -0.013, 0.01), slice(length, 0.013, -0.013, 0.004)], "arm");
  }

  const box = (x, y, z, wide, long, tall) => loft([z - tall, z + tall].map((level) =>
    [[x - wide, y - long, level], [x + wide, y - long, level], [x + wide, y + long, level], [x - wide, y + long, level]]), "camera");

  const under = [
    ...box(0, 0.045, -0.038, 0.016, 0.016, 0.014),
    { points: [[-0.009, 0.0615, -0.046], [0.009, 0.0615, -0.046], [0.009, 0.0615, -0.03], [-0.009, 0.0615, -0.03]].reverse(), color: "lens" },
  ];
  const upper = [
    ...MOTORS.flatMap(arm),
    ...loft([ring(0, 0, -0.024, 0.03, 0.05, 10), ring(0, 0, -0.004, 0.05, 0.082, 10), ring(0, 0, 0.014, 0.042, 0.068, 10), ring(0, 0, 0.03, 0.018, 0.03, 10)], "hull"),
    { points: [[-0.016, 0.0805, 0], [0.016, 0.0805, 0], [0.013, 0.071, 0.013], [-0.013, 0.071, 0.013]].reverse(), color: "window" },
    ...MOTORS.flatMap(([x, y], motor) => [
      ...loft([ring(x, y, -0.022, 0.013, 0.013, 8), ring(x, y, -0.01, 0.019, 0.019, 8)], "light"),
      ...loft([ring(x, y, -0.01, 0.018, 0.018, 8), ring(x, y, 0.018, 0.014, 0.014, 8)], "motor").map((face) => ({ ...face, motor })),
    ]),
  ];
  const legs = [-1, 1].map((side) => [
    [side * 0.036, 0.04, -0.012], [side * 0.062, 0.05, FEET + 0.008], [side * 0.062, 0.035, FEET],
    [side * 0.062, -0.035, FEET], [side * 0.062, -0.05, FEET + 0.008], [side * 0.036, -0.04, -0.012],
  ]);

  const mix = (from, to, share) => from.map((value, index) => value + (to[index] - value) * share);
  const lit = (color, light) => `rgb(${color.map((value) => Math.round(Math.min(255, value * light))).join(",")})`;
  const fromHex = (hex) => [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));

  function corner(points, x, y) {
    const [ax, ay] = points[0];
    return points.map(([px, py]) => [px - ax, py - ay]).reduce((sum, [px, py], index, all) => {
      const [nx, ny] = all[(index + 1) % all.length];
      return sum + px * ny - nx * py;
    }, 0);
  }

  function brokenPieces(motor) {
    const [x, y] = MOTORS[motor];
    return [0, 1].map((blade) => {
      const angle = 0.9 + motor * 1.7 + blade * Math.PI;
      return { start: [x, y, 0.03], push: [2.6 * Math.cos(angle), 2.6 * Math.sin(angle), 1.6 + blade * 0.7], turn: 9 + 3 * blade + motor };
    });
  }

  function propellerTurns(flight) {
    const turns = [new Float64Array(4)];
    for (let frame = 1; frame < flight.time.length; frame++) {
      const passed = flight.time[frame] - flight.time[frame - 1];
      turns.push(turns[frame - 1].map((angle, motor) => angle + SLOWED_TURNS * Math.PI * 2 * passed * Math.sqrt(Math.max(0, flight.power[frame - 1][motor]))));
    }
    return turns;
  }

  function draw({ context, project, cameraAt }, drone, scale) {
    const ink = fromHex(drone.color);
    const axes = drone.axes;
    const turned = ([x, y, z]) => axes.map((row) => (row[0] * x + row[1] * y + row[2] * z) * scale);
    const legLift = -FEET * scale;
    const nearGround = Math.max(0, 1 - drone.height / (3 * legLift));
    const lowest = Math.min(...legs.flat().map((point) => turned(point)[2]), ...MOTORS.map(([x, y]) => turned([x, y, 0.035])[2]));
    const settled = drone.height + legLift * nearGround;
    const middle = [drone.side, drone.forward, settled + Math.max(0, -settled - lowest)];
    const place = (point) => turned(point).map((value, index) => value + middle[index]);
    const camera = cameraAt();
    const towards = camera.map((value, index) => value - middle[index]);
    const fromAbove = axes.reduce((sum, row, index) => sum + row[2] * towards[index], 0) > 0;
    const thickness = (width) => {
      const spot = project(middle);
      return spot ? Math.max(1, width * scale * spot[2]) : 1;
    };

    const shape = (points, fill) => {
      const flat = points.map(project);
      if (flat.includes(null)) return;
      context.beginPath();
      flat.forEach(([x, y], index) => (index ? context.lineTo(x, y) : context.moveTo(x, y)));
      context.closePath();
      context.fillStyle = fill;
      context.fill();
    };
    const line = (points, stroke, width) => {
      const flat = points.map(project);
      if (flat.includes(null)) return;
      context.beginPath();
      flat.forEach(([x, y], index) => (index ? context.lineTo(x, y) : context.moveTo(x, y)));
      context.strokeStyle = stroke;
      context.lineWidth = width;
      context.stroke();
    };

    const solid = (faces) => {
      const seen = [];
      faces.forEach(({ points, color, motor }) => {
        const spots = points.map(place);
        const flat = spots.map(project);
        if (flat.includes(null) || corner(flat) >= 0) return;
        const [a, b, c] = spots;
        const u = b.map((value, index) => value - a[index]);
        const v = c.map((value, index) => value - a[index]);
        const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const light = 0.72 + (0.42 * (0.3 * normal[0] - 0.4 * normal[1] + 0.86 * normal[2])) / (Math.hypot(...normal) || 1);
        const paint = drone.failed.includes(motor) ? COLORS.broken : color === "light" ? ink : color === "hull" ? mix(COLORS.hull, ink, 0.35) : COLORS[color];
        const depth = spots.reduce((sum, spot) => sum + Math.hypot(...spot.map((value, index) => value - camera[index])), 0) / spots.length;
        seen.push({ flat, depth, fill: lit(paint, light) });
      });
      seen.sort((a, b) => b.depth - a.depth).forEach(({ flat, fill }) => {
        context.beginPath();
        flat.forEach(([x, y], index) => (index ? context.lineTo(x, y) : context.moveTo(x, y)));
        context.closePath();
        context.fillStyle = context.strokeStyle = fill;
        context.lineWidth = 0.6;
        context.fill();
        context.stroke();
      });
    };

    const legsAndCamera = () => {
      legs.forEach((leg) => line(leg.map(place), lit(COLORS.arm, 0.95), thickness(0.007)));
      solid(under);
    };
    const propellers = () => MOTORS.forEach(([x, y], motor) => {
      if (drone.failed.includes(motor) || drone.snapped?.includes(motor)) return;
      const speed = Math.sqrt(Math.max(0, drone.power[motor]));
      const wear = drone.wear ? Math.min(1, drone.wear[motor]) : 0;
      const wobble = wear > 0.5 ? (wear - 0.5) * 0.02 * Math.sin(drone.turns[motor] * 3) : 0;
      const reach = BLADE_REACH * (1 - 0.18 * wear);
      const paint = mix(COLORS.blade, COLORS.worn, wear);
      if (speed > 0.05) {
        const disc = ring(x, y, 0.03 + wobble, reach, reach, 20);
        shape(disc.map(place), `rgba(${paint.map(Math.round).join(",")},${0.05 + 0.13 * speed})`);
      }
      const angle = motor * 0.8 + TURN_WAYS[motor] * drone.turns[motor];
      [0, Math.PI].forEach((half, blade) => {
        const ahead = [Math.cos(angle + half), Math.sin(angle + half)];
        const tip = reach * (blade ? 1 - 0.25 * Math.max(0, wear - 0.4) : 1);
        const at = (out, side, z) => place([x + ahead[0] * out - ahead[1] * side, y + ahead[1] * out + ahead[0] * side, z]);
        shape([at(0.004, -0.004, 0.028), at(0.035, -0.011, 0.028), at(tip, -0.005, 0.032 + wobble), at(tip, 0.004, 0.034 + wobble), at(0.035, 0.007, 0.032), at(0.004, 0.004, 0.03)], lit(paint, 1));
      });
      line([place([x, y, 0.016]), place([x, y, 0.036])], lit(COLORS.motor, 1.3), thickness(0.01));
    });

    context.lineCap = context.lineJoin = "round";
    const layers = [legsAndCamera, () => solid(upper), propellers];
    (fromAbove ? layers : layers.reverse()).forEach((paintLayer) => paintLayer());

    (drone.breaks || []).forEach(({ motor, age, from, crash }) => {
      if (age < 0 || age > PIECE_LIFE) return;
      const fading = Math.min(1, PIECE_LIFE - age);
      const usual = context.globalAlpha;
      context.globalAlpha = usual * fading;
      brokenPieces(motor).forEach(({ start, push, turn }) => {
        const rotate = (point) => from.axes.map((row) => row[0] * point[0] + row[1] * point[1] + row[2] * point[2]);
        const origin = rotate(start).map((value, index) => value * scale + from.middle[index]);
        const speed = rotate(push).map((value, index) => value + from.speed[index]);
        const landing = (speed[2] + Math.sqrt(speed[2] ** 2 + 2 * GRAVITY * Math.max(0, origin[2]))) / GRAVITY;
        const time = Math.min(age, landing);
        const spot = [origin[0] + speed[0] * time, origin[1] + speed[1] * time, Math.max(0.02, origin[2] + speed[2] * time - (GRAVITY * time * time) / 2)];
        const angle = turn * time;
        const flip = age < landing ? Math.sin(angle * 0.7) : 0;
        const half = (BLADE_REACH * scale) / 2;
        const reach = [Math.cos(angle) * half, Math.sin(angle) * half, flip * half * 0.7];
        line([spot.map((value, index) => value - reach[index]), spot.map((value, index) => value + reach[index])], lit(crash ? COLORS.blade : COLORS.broken, 1), thickness(0.012));
      });
      context.globalAlpha = usual;
    });
  }

  return { draw, propellerTurns };
})();
