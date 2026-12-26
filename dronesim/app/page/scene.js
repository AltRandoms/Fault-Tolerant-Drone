function createScene(canvas, redraw) {
  const context = canvas.getContext("2d");
  const camera = { yaw: 0.3, pitch: 0.12, zoom: 1 };
  let drag = null;
  let view = null;

  canvas.onpointerdown = (event) => {
    drag = [event.clientX, event.clientY];
    canvas.setPointerCapture(event.pointerId);
  };
  canvas.onpointermove = (event) => {
    if (!drag) return;
    camera.yaw += (event.clientX - drag[0]) * 0.006;
    camera.pitch = Math.min(1.4, Math.max(0.02, camera.pitch + (event.clientY - drag[1]) * 0.006));
    drag = [event.clientX, event.clientY];
    redraw();
  };
  canvas.onpointerup = canvas.onpointercancel = () => { drag = null; };
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    camera.zoom = Math.min(5, Math.max(0.3, camera.zoom * Math.exp(-event.deltaY * 0.001)));
    redraw();
  }, { passive: false });
  new ResizeObserver(() => redraw()).observe(canvas);

  function project([x, y, z]) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const span = Math.max(view.tall, (view.wide * height) / width);
    const distance = (span * 1.9) / camera.zoom;
    const across = x - view.x;
    y -= view.y || 0;
    const lift = z - view.z;
    const right = across * Math.cos(camera.yaw) + y * Math.sin(camera.yaw);
    const away = -across * Math.sin(camera.yaw) + y * Math.cos(camera.yaw);
    const up = lift * Math.cos(camera.pitch) + away * Math.sin(camera.pitch);
    const depth = distance + away * Math.cos(camera.pitch) - lift * Math.sin(camera.pitch);
    if (depth < 0.1) return null;
    const scale = (height * 1.75) / depth;
    return [width / 2 + right * scale, height / 2 - up * scale];
  }

  function path(points, stroke, width, fill) {
    const flat = points.map(project);
    if (flat.includes(null)) return;
    context.beginPath();
    flat.forEach((point, index) => (index ? context.lineTo(...point) : context.moveTo(...point)));
    if (fill) { context.fillStyle = fill; context.fill(); }
    if (stroke) { context.strokeStyle = stroke; context.lineWidth = width; context.stroke(); }
  }

  function circle(place, radius) {
    return Array.from({ length: 25 }, (_, index) => {
      const angle = (index / 24) * Math.PI * 2;
      return place(radius * Math.cos(angle), radius * Math.sin(angle), 0);
    });
  }

  function drawDrone(drone, size) {
    const tilt = (drone.tilt * Math.PI) / 180;
    const height = drone.height + 0.12 * size;
    const forward = drone.forward || 0;
    const axes = drone.axes || [
      [Math.cos(tilt), 0, Math.sin(tilt)],
      [0, 1, 0],
      [-Math.sin(tilt), 0, Math.cos(tilt)],
    ];
    const middle = [drone.side, forward, height];
    const place = (x, y, z) => axes.map((row, index) => middle[index] + row[0] * x + row[1] * y + row[2] * z);
    context.globalAlpha = drone.faded ? 0.35 : 1;
    path(circle((x, y) => [drone.side + x, forward + y, 0], 0.55 * size), null, 0, "rgba(0, 0, 0, 0.45)");
    path([[drone.side, forward, 0], [drone.side, forward, height]], "rgba(255, 255, 255, 0.14)", 1);
    [[1, 1], [-1, 1], [-1, -1], [1, -1]].forEach(([sideX, sideY], motor) => {
      const x = sideX * 0.55 * size;
      const y = sideY * 0.55 * size;
      const failed = drone.failed.includes(motor);
      const power = drone.power[motor];
      path([place(0, 0, 0), place(x, y, 0)], drone.color, 4);
      path(circle((a, b) => place(x + a, y + b, 0), 0.38 * size), failed ? "#ff6b5e" : power > 0 ? drone.color : "#66727f", 2);
      if (failed) {
        const arm = 0.24 * size;
        path([place(x - arm, y - arm, 0), place(x + arm, y + arm, 0)], "#ff6b5e", 3);
        path([place(x - arm, y + arm, 0), place(x + arm, y - arm, 0)], "#ff6b5e", 3);
      } else if (power > 0.001) {
        path([place(x, y, 0), place(x, y, power * 2 * size)], "#ffffff", 2);
      }
    });
    path(circle((a, b) => place(a, b, 0.05 * size), 0.2 * size), drone.color, 2, drone.color);
    if (drone.axes) path([place(0, 0.2 * size, 0.05 * size), place(0, 0.75 * size, 0.05 * size)], "#f2d15c", 4);
    context.globalAlpha = 1;
  }

  function drawWind([x, y, z], drone, size) {
    const speed = Math.hypot(x, y, z);
    if (speed < 0.1) return;
    const across = Math.hypot(x, y) || 1;
    const long = Math.max(0.8, (6 * speed) / (speed + 10));
    const start = [drone.side, drone.forward || 0, drone.height + 1.6 * size];
    const place = (ahead, aside, above = 0) => [
      start[0] + (x * ahead) / speed - (y * aside) / across,
      start[1] + (y * ahead) / speed + (x * aside) / across,
      start[2] + (z * ahead) / speed + above,
    ];
    const head = Math.min(0.6, long / 2);
    path([place(0, 0), place(long, 0)], "#7fe0c3", 3);
    path([place(long - head, head / 2), place(long, 0), place(long - head, -head / 2)], "#7fe0c3", 3);
    path([place(long - head, 0, head / 2), place(long, 0), place(long - head, 0, -head / 2)], "#7fe0c3", 3);
  }

  return function draw(nextView, drones, target, wind) {
    view = nextView;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * ratio);
    const height = Math.round(canvas.clientHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);

    const reach = Math.ceil(view.wide / 2);
    const middle = Math.round(view.x);
    const depth = Math.round(view.y || 0);
    for (let mark = -reach; mark <= reach; mark++) {
      const x = middle + mark;
      const y = depth + mark;
      path([[x, depth - reach, 0], [x, depth + reach, 0]], x === 0 && view.sideways ? "#4a6076" : "#22303c", 1);
      path([[middle - reach, y, 0], [middle + reach, y, 0]], y === 0 && view.sideways ? "#4a6076" : "#22303c", 1);
    }
    context.font = "12px system-ui, sans-serif";
    context.fillStyle = "#9aa7b5";
    context.textAlign = "right";
    path([[middle - reach, depth, 0], [middle - reach, depth, view.top]], "#4a5b6b", 2);
    const gap = view.top > 60 ? 20 : view.top > 25 ? 5 : view.top > 8 ? 2 : 1;
    for (let mark = 0; mark <= view.top; mark += gap) {
      const point = project([middle - reach, depth, mark]);
      if (point) context.fillText(mark + " m", point[0] - 8, point[1] + 4);
    }
    if (view.sideways) {
      context.textAlign = "center";
      for (let mark = middle - reach; mark <= middle + reach; mark++) {
        const point = mark % 5 === 0 && project([mark, depth, 0]);
        if (point) context.fillText(mark + " m", point[0], point[1] + 16);
      }
    }
    if (target) {
      const place = (a, b) => [target[0] + a, target[2] || 0, target[1] + b];
      path(circle(place, 0.35), "#f2d15c", 2);
      path(circle(place, 0.08), "#f2d15c", 2, "#f2d15c");
    }
    drones.forEach((drone) => drawDrone(drone, view.size));
    if (wind) drawWind(wind, drones[drones.length - 1], view.size);
  };
}
