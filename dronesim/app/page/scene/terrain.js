const LEVEL = [0, 0, 0];

export function createTerrain({ heights = [], gap = 1, reach = 0 } = {}) {
  const wide = Math.round((2 * reach) / gap) + 1;
  const flat = !heights.length;
  const tall = heights.map((value) => value / 1000);

  function blend(x, y) {
    const [across, along] = [(x + reach) / gap, (y + reach) / gap];
    if (flat || !(across >= 0 && along >= 0 && across < wide - 1 && along < wide - 1)) return LEVEL;
    const [column, row] = [Math.floor(across), Math.floor(along)];
    const [right, up] = [across - column, along - row];
    const at = row * wide + column;
    const [a, b, c, d] = [tall[at], tall[at + 1], tall[at + wide], tall[at + wide + 1]];
    const [low, high] = [a + (b - a) * right, c + (d - c) * right];
    return [low + (high - low) * up, ((b - a) * (1 - up) + (d - c) * up) / gap, (high - low) / gap];
  }

  const at = (x, y) => tall[Math.min(wide - 1, Math.max(0, y)) * wide + Math.min(wide - 1, Math.max(0, x))];
  const rise = (column, row) => [(at(column + 1, row) - at(column - 1, row)) / (2 * gap), (at(column, row + 1) - at(column, row - 1)) / (2 * gap)];

  const sheer = (column, row) => {
    const here = at(column, row);
    const side = (x, y) => Math.max(Math.abs(at(column + x, row + y) - here), Math.abs(at(column - x, row - y) - here)) / gap;
    return Math.hypot(side(1, 0), side(0, 1));
  };

  function steepness(x, y) {
    const [across, along] = [(x + reach) / gap, (y + reach) / gap];
    if (flat || !(across >= 0 && along >= 0 && across < wide - 1 && along < wide - 1)) return 0;
    const [column, row] = [Math.floor(across), Math.floor(along)];
    const [right, up] = [across - column, along - row];
    const [a, b, c, d] = [sheer(column, row), sheer(column + 1, row), sheer(column, row + 1), sheer(column + 1, row + 1)];
    const mixed = (a * (1 - right) + b * right) * (1 - up) + (c * (1 - right) + d * right) * up;
    return (Math.atan(mixed) * 180) / Math.PI;
  }

  function corner(column, row) {
    return [
      column * gap - reach, row * gap - reach, at(column, row),
      ...rise(column, row), sheer(column, row), 0,
    ];
  }

  return {
    flat,
    steepness,
    at: (x, y) => blend(x, y)[0],
    slope: (x, y) => blend(x, y).slice(1),
    numbers() {
      const corners = Array.from({ length: wide * wide }, (_, index) => corner(index % wide, Math.floor(index / wide)));
      const list = new Float32Array((wide - 1) ** 2 * 84);
      let at = 0;
      for (let row = 0; row < wide - 1; row++) for (let column = 0; column < wide - 1; column++) {
        const first = row * wide + column;
        const around = [first, first + 1, first + wide + 1, first + wide].map((index) => corners[index]);
        const middle = around[0].map((_, part) => around.reduce((sum, spot) => sum + spot[part], 0) / 4);
        around.forEach((spot, side) => [spot, around[(side + 1) % 4], middle].forEach((numbers) => { list.set(numbers, at); at += 7; }));
      }
      return list;
    },
  };
}
