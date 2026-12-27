export function arrowMesh(axis) {
  const steps = 16;
  const point = (radius, along, step) => {
    const angle = (step / steps) * Math.PI * 2;
    const spot = [along, radius * Math.cos(angle), radius * Math.sin(angle)];
    return [0, 1, 2].map((index) => spot[(index - axis + 3) % 3]);
  };
  const rings = [[0, 0.16], [0.009, 0.16], [0.009, 0.86], [0.032, 0.86], [0, 1]];
  const numbers = [];
  rings.slice(1).forEach(([radius, along], level) => {
    for (let step = 0; step < steps; step++) {
      const [a, b] = [point(...rings[level], step), point(...rings[level], step + 1)];
      const [c, d] = [point(radius, along, step + 1), point(radius, along, step)];
      [a, b, c, a, c, d].forEach((spot) => numbers.push(...spot, 0, 0, 1, 0));
    }
  });
  return numbers;
}

export function discMesh() {
  const numbers = [];
  for (let step = 0; step < 48; step++) {
    const [a, b] = [step, step + 1].map((index) => (index / 48) * Math.PI * 2);
    [[0, 0], [Math.cos(a), Math.sin(a)], [Math.cos(b), Math.sin(b)]].forEach(([x, y]) => numbers.push(x, y, 0, 0, 0, 1, 0));
  }
  return numbers;
}

export function wallMesh() {
  const numbers = [];
  for (let step = 0; step < 48; step++) {
    const [[ax, ay], [bx, by]] = [step, step + 1].map((index) => [Math.cos((index / 48) * Math.PI * 2), Math.sin((index / 48) * Math.PI * 2)]);
    [[ax, ay, -1], [bx, by, -1], [bx, by, 1], [ax, ay, -1], [bx, by, 1], [ax, ay, 1]].forEach((spot) => numbers.push(...spot, 0, 0, 1, 0));
  }
  return numbers;
}
