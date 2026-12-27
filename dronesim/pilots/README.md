# Pilots

Classic autopilots written as control rules, without learning. They serve as the reference for the trained policies. [Back to the overview](../../README.md)

## Files

| File | Content |
|---|---|
| `ordinary.py` | Autopilot for a healthy drone |
| `recovery.py` | Autopilot for a drone with broken motors |
| `route.py` | List of areas and the current target |

## Ordinary autopilot

A chain of PID controllers. The distance and speed relative to the target set a push, the push sets a tilt, and the tilt sets four motor powers. It estimates the wind from unexpected movement and leans against it. It assumes that all motors work and is never told about a failure, so it loses control when a motor breaks.

## Recovery autopilot

Receives the broken motors and the time of the failure. A quadcopter with three or two opposite motors cannot stop its own spin. This pilot lets the drone spin around a fixed axis and moves by leaning that axis toward the target. Its control gains come from a linear model of the damaged drone.

It handles the loss of one motor or two opposite motors. Until the failure it flies like the ordinary autopilot. The Sandbox can delay the moment it is told.

![The recovery autopilot finishes a route on three motors](../../docs/images/sandbox.gif)

## Routes

An area counts as reached within its radius (1 m by default) and 1 m of its height. The route then moves to the next area. The last one is held, or used as the landing spot.
