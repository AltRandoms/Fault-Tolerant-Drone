import { tone, type } from "/panels/theme.js";

const KINDS = [["video/mp4;codecs=avc1.640033", "mp4"], ["video/webm;codecs=vp9", "webm"], ["video/webm", "webm"]];
const QUALITY = 14e6;
const LAST_LOOK = 900;
const EDGE = 16;
const LINE = 22;

export function createFilm(sources, seen, onChange) {
  const sheet = document.createElement("canvas");
  const pen = sheet.getContext("2d");
  let recorder = null;
  let ending = 0;
  const kind = () => globalThis.MediaRecorder && KINDS.find(([type]) => MediaRecorder.isTypeSupported(type));

  function save(parts, [type, extension], name) {
    if (!parts.length) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(parts, { type: type.split(";")[0] }));
    link.download = `${name}.${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  return {
    get on() { return Boolean(recorder); },
    get able() { return Boolean(kind()); },
    start(name) {
      const [, , wide, high] = seen();
      const sharp = sources[0].width / sources[0].clientWidth;
      [sheet.width, sheet.height] = [wide, high].map((size) => 2 * Math.round((size * sharp) / 2));
      const [chosen, parts] = [kind(), []];
      const made = new MediaRecorder(sheet.captureStream(60), { mimeType: chosen[0], videoBitsPerSecond: QUALITY });
      made.ondataavailable = ({ data }) => { if (data.size) parts.push(data); };
      made.onstop = () => {
        made.stream.getTracks().forEach((track) => track.stop());
        save(parts, chosen, name);
      };
      made.start(1000);
      recorder = made;
      onChange();
    },
    stop() {
      clearTimeout(ending);
      ending = 0;
      if (!recorder) return;
      recorder.stop();
      recorder = null;
      onChange();
    },
    finish() { ending ||= setTimeout(() => this.stop(), LAST_LOOK); },
    hold(still) {
      if (still && recorder?.state === "recording") recorder.pause();
      if (!still && recorder?.state === "paused") recorder.resume();
    },
    frame(title, lines) {
      if (!recorder) return;
      const [left, top, wide, high] = seen();
      const sharp = sources[0].width / sources[0].clientWidth;
      const share = Math.min(sheet.width / wide, sheet.height / high);
      const [across, down] = [(sheet.width - wide * share) / 2, (sheet.height - high * share) / 2];
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.fillStyle = tone("field");
      pen.fillRect(0, 0, sheet.width, sheet.height);
      sources.forEach((source) => pen.drawImage(source, left * sharp, top * sharp, wide * sharp, high * sharp, across, down, wide * share, high * share));
      pen.setTransform(share, 0, 0, share, across, down);
      pen.textBaseline = "middle";
      pen.textAlign = "left";
      pen.font = type(500);
      pen.fillStyle = tone("ink");
      pen.fillText(title, EDGE, EDGE + 6);
      lines.forEach(({ color, text }, index) => {
        const level = EDGE + 6 + LINE * (index + 1.2);
        pen.fillStyle = color;
        pen.beginPath();
        pen.arc(EDGE + 4, level, 4, 0, Math.PI * 2);
        pen.fill();
        pen.fillStyle = tone("ink");
        pen.fillText(text, EDGE + 16, level);
      });
    },
  };
}
