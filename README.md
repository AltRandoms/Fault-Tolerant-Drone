# Fault-tolerant drone

A quadcopter simulation with a flight policy, trained by reinforcement learning, that keeps the drone under control after motors fail. The policy gets no message about the failure. It notices the change in its own movement and adjusts the motors that still work.

![Four pilots fly the same route. A back motor breaks after 5.6 seconds, two drones crash and two stay in the air](docs/images/compare.gif)

The recording shows Compare with seed 49. The back left motor breaks at 5.6 s. The ordinary autopilot (orange) and the policy without failure practice (green) crash. The recovery autopilot (pink), which is told which motor broke, and the trained policy (blue), which is not, hold their position.

## Contents

| Part | Guide |
|---|---|
| Physics, wind, terrain, sensors, landing rules | [engine](dronesim/engine/README.md) |
| Ordinary and recovery autopilots, routes | [pilots](dronesim/pilots/README.md) |
| Network that finds a broken motor | [spotter](dronesim/spotter/README.md) |
| Practice tasks, PPO, tests | [training](dronesim/training/README.md) |
| Four pilots in the same world | [compare](dronesim/compare/README.md) |
| Web server, 3D page, controls | [app](dronesim/app/README.md) |
| Test suite | [tests](tests/README.md) |

## Setup

Requires Python 3.12 or newer. An NVIDIA graphics card is optional and speeds up training. The page needs a browser with WebGL2.

```
python -m venv .venv
.venv\Scripts\activate
pip install -e ".[dev]"
python app.py
```

On Linux and macOS, activate with `source .venv/bin/activate`. For training on a graphics card, install the CUDA build of PyTorch 2.16.0 from [pytorch.org](https://pytorch.org/get-started/locally/) before the third command.

`app.py` opens the app at `http://127.0.0.1:8420`. Only the same computer can reach it, and it makes no internet requests.

The failure spotter comes trained. The flight policies are trained in the app and saved in `runs/`, which is not part of the repository. Compare shows the two policies once Targets and Failures have been trained.

## Sections of the app

### Sandbox

One drone with every setting open: start position, route, failures, wind, terrain, wear, sensor error and control delay. A timeline shows height, motor power and the failure spotter's output for each moment.

![Sandbox: the front left motor breaks and the recovery autopilot finishes the route](docs/images/sandbox.gif)

### Train

Runs the three training phases, plots the progress and replays test flights from any stage of the run.

![Train: test flights after the Failures phase](docs/images/train.gif)

### Compare

A seed creates a world. Four pilots fly it at the same time, and a table lists what happened to each. For a policy, the panel also shows what it senses and how much each sense affects its decision.

![Compare: a selected pilot with its senses, motor powers and graphs](docs/images/compare.png)

## Flight step

![Flowchart: pilot, motors, physics, sensors and failure spotter](docs/images/flight-loop.svg)

The physics advances in steps of 5 ms. A policy decides every 10 ms, and its command takes another 10 ms to reach the motors. All pilots work with sensor readings that contain random error.

## Training

![Flowchart: Hover, Targets and Failures with their tests](docs/images/training-phases.svg)

Each phase starts from the policy that passed the previous one. The learning method is an implementation of PPO in this repository, built on PyTorch without a reinforcement learning library.

Test results of one complete training run (seed 0, 1,000 test flights per test, flat ground):

| Test after the Failures phase | Result | Needed |
|---|---|---|
| Recovered after losing one motor | 92% | 90% |
| Landed after losing two opposite motors | 93% | 90% |
| Reached all four areas, no failure | 100% | 99% |
| Held position, no failure | 100% | 95% |

In half of these flights the drone hovers when a motor breaks, and the policy saved all of those. When the drone was flying a route, it recovered in 84% and landed in 86%.

## Comparison

The same policy in Compare, seeds 2000 to 2199. No training used these worlds. The terrain follows from the seed, and the wind is 1.5 m/s with gusts. Ranges are 95% intervals.

| Pilot | No failure: finished | One motor lost: recovered | Two opposite lost: landed |
|---|---|---|---|
| Autopilot | 200 of 200 | 0 of 200 | 0 of 200 |
| Recovery autopilot, told which motor broke | 200 of 200 | 196 of 200 (95–99%) | 165 of 200 (77–87%) |
| Targets policy, no failure practice | 200 of 200 | 0 of 200 | 0 of 200 |
| Failures policy, not told | 200 of 200 | 170 of 200 (79–89%) | 167 of 200 (78–88%) |

| Failures policy | Result |
|---|---|
| Back motor lost | 93 of 93 recovered |
| Front motor lost | 77 of 107 recovered |
| Two motors lost, flat ground instead of terrain | 188 of 200 landed |
| One motor lost, 12 m/s wind | 49 of 100 recovered (recovery autopilot: 16) |

The front motors carry 56% of the weight, so losing one tips the drone harder. Policies practice on flat ground and do not sense slopes.

## Scope

- All results come from one training run. Another random seed can give a better or worse policy.
- The Targets policy had fewer training rounds in total than the Failures policy.
- The drone is a typical 0.78 kg quadcopter in simulation. Nothing here has been tested on real hardware.
- The policy practices losing one motor or two opposite motors. A drone that loses two neighboring motors, three or all four cannot hold its height.
- After a failure the policy holds its current target instead of continuing the route.
- Ground effect and collisions between drones are not simulated.

## Code map

![Diagram: how the packages depend on each other](docs/images/code-map.svg)

## License

The code is under the [MIT License](LICENSE). IBM Plex is included under the [SIL Open Font License](dronesim/app/page/fonts/OFL.txt). The Lucide icons are under the ISC License, with parts from Feather under MIT, in [ICONS-LICENSE.txt](dronesim/app/page/panels/ICONS-LICENSE.txt).
