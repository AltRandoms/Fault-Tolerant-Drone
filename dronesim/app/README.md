# App

A local web server and a 3D page for flying, training and comparing. [Back to the overview](../../README.md)

![Main menu with Sandbox, Train and Compare](../../docs/images/menu.png)

## Server

| File | Content |
|---|---|
| `server.py` | Serves the page and answers its requests on `127.0.0.1:8420` |
| `settings.py` | Every Sandbox setting with its limits, and the ready-made scenarios |
| `sandbox.py` | Turns the settings into a flight and describes the result |
| `trainer.py` | Starts, pauses and continues training runs |
| `compare.py` | Runs comparisons and saves selected ones in `runs/compare` |

The server uses Python's standard library. It accepts requests only from the same computer. Training runs in a separate process, so the page stays usable.

## Page

The page consists of plain JavaScript modules and has no build step.

| Path in `page/` | Content |
|---|---|
| `index.html`, `style.css` | Layout, help text and appearance |
| `app.js` | Sandbox controls and playback |
| `flight.js` | Position and events at any moment of a flight |
| `scene/` | 3D view |
| `panels/` | Everything around the 3D view |

| File in `scene/` | Content |
|---|---|
| `renderer.js`, `shapes.js`, `vectors.js` | WebGL2 drawing, basic shapes and vector math |
| `model.js`, `drone.js` | Drone model and its placement |
| `terrain.js` | Ground surface and areas too steep to land on |
| `viewport.js` | Camera, selection and editing in the 3D view |
| `crowd.js` | Playback of many drones |
| `journey.js` | Camera movement between sections |

| File in `panels/` | Content |
|---|---|
| `sections.js`, `menu.js`, `layout.js` | Switching sections, menus, panel sizes and tooltips |
| `settings.js`, `fields.js`, `motors.js` | Settings sidebar and its input fields |
| `timeline.js`, `graph.js` | Sandbox timeline, and the graphs in Train and Compare |
| `data.js`, `readout.js` | Live data and the numbers of a selected drone |
| `train.js`, `phases.js` | Train section and its wording |
| `compare.js`, `film.js` | Compare section and video recording |
| `theme.js`, `icons.js` | Colors and icons |

## Sandbox

Selecting an item in the outliner opens its settings. Double-clicking a motor breaks or repairs it. Areas and terrain shapes can be placed and dragged in the 3D view. The menu holds 22 scenarios, from hovering to landing on two motors.

![Sandbox during a recovery, with live data, timeline and settings](../../docs/images/sandbox.png)

## Train

Shows the progress of a run and plays its test flights. Clicking the graph opens the nearest recording. Auto set measures the computer for up to about 30 seconds and fills in the number of drones, rounds and tests.

![Train with the finished Failures phase](../../docs/images/train.png)

## Compare

Shows four pilots in one world. A flight can be saved in the app or recorded as a video.

![Compare with one pilot selected](../../docs/images/compare.png)

## Cameras

| Camera | Behavior |
|---|---|
| Free | Moved with the mouse or by touch |
| Follow | Keeps the selected drone in the center |
| Chase | Stays behind the drone and looks where it faces. While the drone spins quickly, it watches from above |

The Sandbox has the first two. Train and Compare have all three.

## Keys

| Key | Sandbox | Train | Compare |
|---|---|---|---|
| Space | Play or pause | Play or pause | Play or pause |
| R | Replay | Replay | Replay |
| ← → | Step through time | Last or next recording, with the graph selected | Step through time |
| [ ] | Slower or faster | Slower or faster | Slower or faster |
| , . | Last or next event | Last or next drone | Last or next pilot |
| C | Follow | Follow | Follow |
| V | | Chase | Chase |
| I | | Show one drone | Show one pilot |
| F | Zoom to the selection | Zoom to the drone | Zoom to the pilot |
| Home | Show the whole flight | Show every drone | Show the arena |
| T | Live or full graph | Live or full graph | Live or full graph |
| B | Break or repair the motor | | Back to the last world |
| D | | | New world |
| K | | | Save the flight |
| M | | | Record a video |
| N | Failure spotter on or off | | |

The help page in the menu lists every key.
