# Training

Teaches a policy to fly by practice in simulation. [Back to the overview](../../README.md)

## Files

| File | Content |
|---|---|
| `tasks.py` | Base class for practice tasks, and two small tasks for checking PPO |
| `hover.py`, `targets.py`, `failures.py` | The three flight tasks |
| `phases.py` | Order, length and test limits of the phases |
| `network.py` | Policy and coach networks |
| `ppo.py` | The learning method |
| `run.py` | One training run as a separate process |
| `exams.py` | Test flights and scoring |
| `recording.py` | Extra test recordings during training, on the processor |
| `fit.py` | Finds suitable run settings for the computer |
| `hardware.py` | Lists processor, memory and graphics cards |
| `replay.py` | Records the GPU instructions of a step once and repeats them |
| `check.py` | Checks PPO on tasks with a known good answer |
| `speed.py` | Measures simulation speed |

## Phases

![Flowchart: Hover, Targets and Failures with their tests](../../docs/images/training-phases.svg)

| Phase | Rounds | Practice |
|---|---|---|
| Hover | 200 | Start up to 2 m away in each direction, tilted up to 60°, moving and turning, then hold the target |
| Targets | 400 | Fly through four random areas and hold the last one |
| Failures | 1,500 | Fly with broken motors, mixed with healthy flights |

In Failures, 50% of the drones lose motors in flight, 30% start broken and spinning, and 20% stay healthy. Of the failures, 35% are two opposite motors and the rest a single motor. All phases have a wind of 1.5 m/s with gusts.

## Policy

The policy decides 100 times per second. Its 327 inputs are:

| Input | Numbers |
|---|---|
| Last 20 readings of velocity, felt acceleration, upward direction, turning rate and last command | 320 |
| Direction and distance to the target, for far and near | 6 |
| Height | 1 |

Two layers of 128 units turn them into four motor powers, each within 40 percentage points of hover power. The inputs contain sensor error. Broken motors, motor speeds and wind are not among them.

## Coach

A second network predicts how much reward will follow from a given moment. It sees the true state without sensor error, including the wind, motor speeds and working motors. It is used only during training.

## Reward

| Phase | Reward | Cost |
|---|---|---|
| Hover | Being close to the target | Turning, strong motor commands, changing commands quickly |
| Targets | Flying toward the current area, then holding the last one | Same as Hover |
| Failures, healthy drone | Same as Targets | Same as Targets |
| Failures, one motor lost | Staying in the air and close to the target | Tumbling, strong or quickly changing commands |
| Failures, two lost | Sinking at 1 m/s without drifting, and a landing within the limits | Same as one motor lost |

## Training round

![Flowchart: practice and learning in one PPO round](../../docs/images/training-round.svg)

4,096 drones fly 24 decisions each. The difference between the predicted and the actual reward shows which choices were better than expected, and the policy makes those more likely. A choice earns nothing extra once its probability has changed by 20%. The learning rate rises or falls to keep the change per update near a fixed size.

## Tests

A test flies 1,000 drones with a seed that is not used for practice.

| Test | A flight counts when | Needed |
|---|---|---|
| Held | It stays within 0.5 m of the target after the first 5 s | 95% |
| Reached | It reaches all four areas within 20 s | 99% |
| Recovered | After losing one motor, it is within 5 m of the target for the last 2 s | 90% |
| Landed | After losing two opposite motors, it lands within 20 s | 90% |

A phase must also pass the tests of the phases before it.

![Train section after the Failures phase, with the test results and graphs](../../docs/images/train.png)

## Saved runs

Each run has a folder in `runs/<phase>/` with its settings, a log, the latest state and the policy and test flights of every full test. A paused run continues from the latest state. Extra recordings are temporary and deleted when Train is closed.

## Commands

```
python -m dronesim.training.check
python -m dronesim.training.speed
```

The flight phases are started from the Train section of the app.
