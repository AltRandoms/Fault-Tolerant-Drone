export const PHASES = {
  hover: { name: "Hover", learning: "Learning to hover", marks: ["Held"], before: "Untrained policy", failing: (test, { hold }) => `${percent(test.held)} of test flights held their spot. It needs ${percent(hold)}.`, passing: (test) => `Held its spot in ${percent(test.held)} of test flights.`, next: "targets", goal: ({ close, hold, flights }) => `Stay within ${close} m in ${percent(hold)} of ${flights.toLocaleString("en")} new flights` },
  targets: { name: "Targets", next: "failures", learning: "Learning to fly to areas", marks: ["Reached", "Held", "Time"], before: "Hover policy", failing: (test, { reach, hold }) => (test.reached < reach ? `${percent(test.reached)} of test flights reached every area. It needs ${percent(reach)}.` : `It reached the areas, but only ${percent(test.held)} still hovered well. It needs ${percent(hold)}.`), passing: (test) => `Reached every area in ${percent(test.reached)} of test flights.`, goal: ({ areas, reach, flights }) => `Reach ${areas} areas in ${percent(reach)} of ${flights.toLocaleString("en")} new flights, and still pass Hover` },
  failures: { name: "Failures", learning: "Learning to survive failures", marks: ["Recovered", "Landed", "Reached", "Held"], before: "Targets policy", failing: (test, needs) => shortfall(test, needs), passing: (test) => `Recovered from ${percent(test.recovered)} of single failures, and landed ${percent(test.landed)} of double ones.`, goal: ({ recover, land, flights }) => `Survive ${percent(recover)} of single failures and land ${percent(land)} of double ones, in ${flights.toLocaleString("en")} new flights` },
};
const NEEDS = [["recovered", "recover", "recovered from one lost motor"], ["landed", "land", "landed on two motors"], ["reached", "reach", "reached every area"], ["held", "hold", "held their spot"]];
const shortfall = (test, needs) => {
  const [key, need, words] = NEEDS.find(([key, need]) => test[key] < needs[need]) || NEEDS[0];
  return `${percent(test[key])} of test flights ${words}. It needs ${percent(needs[need])}.`;
};
export const WORDS = {
  none: ["Not trained yet", "Train"],
  starting: ["Getting ready", "Pause"],
  training: ["Learning", "Pause"],
  pausing: ["Finishing this round", "Pause"],
  paused: ["Paused", "Continue"],
  stopped: ["Training stopped", "Continue"],
  finished: ["Finished", "Train again"],
};
export const HELP = {
  Round: "Fly a little, then learn from it",
  Score: "100 is perfect",
  Crashed: "Practice flights that ended in a crash",
  Held: "Test flights that stayed on their spot",
  Reached: "Test flights that reached every area",
  Time: "Average time to reach every area",
  Recovered: "One lost motor: flying again, within 5 m of its area",
  Landed: "Two lost motors: a soft landing within 20 s",
  "Time left": "At the speed of this run so far",
};
export const SHARES = { Held: "held", Reached: "reached", Recovered: "recovered", Landed: "landed" };
export const GOALS = { Held: "hold", Reached: "reach", Recovered: "recover", Landed: "land" };

export const percent = (share) => `${Math.floor(share * 100 + 1e-6)}%`;
