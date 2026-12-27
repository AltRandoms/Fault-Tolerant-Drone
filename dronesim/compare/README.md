# Compare

Flies four pilots through the same world. [Back to the overview](../../README.md)

![Flowchart: one seed, one world, four pilots, one result each](../../docs/images/compare-worlds.svg)

## Files

| File | Content |
|---|---|
| `worlds.py` | Creates a world from a seed |
| `policy.py` | Flies a trained policy and measures what influences it |
| `flights.py` | Runs the flights and names the results |

## Worlds

A seed from 0 to 9,999 fixes the start position, four areas, wind direction, gusts, terrain and failure. The same seed always gives the same world. Failure, terrain and wind speed can also be set by hand.

| Property | Range |
|---|---|
| Failure | None 20%, one motor 50%, two opposite motors 30% |
| Time of failure | 2 to 10 s |
| Height of start and areas | 10 to 16 m above the ground |
| Wind | 1.5 m/s, adjustable from 0 to 12 m/s |
| Flight length | 30 s |

## Pilots

| Pilot | Knowledge of the failure |
|---|---|
| Autopilot | None |
| Recovery autopilot | Told which motors break and when |
| Targets policy | None, and no practice with failures |
| Failures policy | None, but practiced with failures |

All four read sensors with the same amount of random error, and their commands arrive 10 ms late. After a failure every pilot holds its current area.

## Results

| Result | Meaning |
|---|---|
| Finished | No failure, all areas reached |
| Unfinished | No failure, areas left over |
| Recovered | Motor lost, within 5 m of the target for the last 2 s |
| Strayed | Motor lost, in the air but farther away |
| Landed | Touched down within the landing limits |
| Landed late | Lost two motors and landed more than 20 s after the failure |
| Crashed | Touched down outside the landing limits |
| Left the arena | Flew past the border or the ceiling |

## Influence of each sense

For a selected policy, the panel lists what it senses and a bar for each sense. The bar shows how much the four motor powers would change if that sense reported a calm value instead.

![A selected policy seen from the chase camera, with its senses on the left](../../docs/images/chase-camera.gif)
