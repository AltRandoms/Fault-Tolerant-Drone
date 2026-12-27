# Tests

Checks for each package, run with pytest. [Back to the overview](../README.md)

```
pytest
pytest tests/engine
```

| Folder | Coverage |
|---|---|
| `engine/` | Physics against known formulas, agreement between the two physics versions, wind, terrain, wear, sensors, landing rules and unusual inputs |
| `pilots/` | Hovering, routes and landing, and recovery with one or two motors lost |
| `spotter/` | Inputs, alarms and accuracy of the saved network |
| `training/` | PPO, the three phases, their tests, and recordings |
| `app/` | Sandbox results, server requests, training runs and comparisons |

`typical.py` holds the default drone shared by the tests.
