# Engine

Simulates the drone and its surroundings. [Back to the overview](../../README.md)

![Flowchart: pilot, motors, physics, sensors and failure spotter](../../docs/images/flight-loop.svg)

## Files

| File | Content |
|---|---|
| `drone.py` | Drone description and the physics for many drones at once, in PyTorch |
| `quick_drone.py` | The same physics for a single drone, in plain Python |
| `typical_drone.py` | Measurements of the default drone |
| `wind.py` | Steady wind, natural gusts and one sudden gust |
| `terrain.py` | Generated ground and shapes added by hand |
| `sensors.py` | Random error on what a pilot reads |
| `wear.py` | Motor aging, lost lift and random breakdowns |
| `damage.py` | Power needed to stay up with the motors that still work |
| `landing.py` | Difference between a landing and a crash |
| `checks.py` | Checks on inputs |

Training uses the PyTorch version to fly thousands of drones together. The Sandbox and Compare use the single-drone version. Tests compare both on the same flights.

## Drone state

Each drone has 17 numbers: position, velocity, attitude as a quaternion, turning rate and four motor speeds. A fourth-order Runge-Kutta method advances them in steps of 5 ms.

Motors are numbered front right, front left, back left, back right.

## Forces

| Effect | Behavior |
|---|---|
| Lift | Grows with the square of the propeller speed |
| Climb and sideways airflow | Climbing reduces lift, moving sideways adds some |
| Propeller drag | Pushes against sideways movement |
| Body drag | Separate areas for the sides and the top |
| Twist | Each propeller turns the body the opposite way |
| Gyroscopic effect | Spinning propellers resist tilting |
| Motor delay | Speed approaches the command with a 30 ms time constant |

## Default drone

| Property | Value |
|---|---|
| Mass | 0.78 kg |
| Distance between opposite motors | 350 mm |
| Lift per motor | 433 g |
| Weight carried by the front | 56% |

## Sensor error

Typical random error per reading: 2 cm for position, 5 cm/s for speed, 0.01 rad for tilt and 0.05 rad/s for turning.

## Terrain

The kinds are Flat, Hills, Ridges, Rough, Cliffs and Mixed. A seed fixes the shape. Hills, dips, ridges, cliffs, plateaus and flat areas can be added on top. The arena measures 40 × 40 m with a ceiling of 30 m.

![Terrain settings and tools in the Sandbox](../../docs/images/terrain.png)

## Landing rules

Touching the ground counts as a landing when all limits are met. Anything else is a crash.

| Limit | Value |
|---|---|
| Speed into the ground | 1.5 m/s |
| Speed along the ground | 1 m/s |
| Tilt against the ground | 20° |
| Tumbling | 2 rad/s |
| Spin | 5.5 turns/s |
| Steepness of the ground | 20° |

## Damage

`damage.py` calculates how much power hovering needs with the remaining motors. Above 90% there is too little left for steering, so the drone has to land. The default drone needs 65 to 69% after losing one motor and 95% after losing two opposite ones.
