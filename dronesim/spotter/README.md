# Failure spotter

A small neural network that watches a flight and reports which motor has broken. It only observes. No pilot receives its output. [Back to the overview](../../README.md)

## Files

| File | Content |
|---|---|
| `network.py` | The network, its inputs and the alarm rule |
| `flights.py` | Random flights for training and testing |
| `train.py` | Trains the network |
| `exam.py` | Tests the saved network on new flights |
| `measure.py` | Share of failures found, delay and false alarms |
| `watch.py` | Runs the network on one Sandbox flight |
| `spotter.pt` | The trained network |

## Inputs and output

The network reads 13 numbers every 10 ms:

| Signal | Numbers |
|---|---|
| Velocity seen from the drone | 3 |
| Upward direction seen from the drone | 3 |
| Turning rate | 3 |
| Commanded motor powers | 4 |

The last 20 readings, 0.2 s of flight, go through two layers of 128 units. The output is one probability per motor. An alarm needs several readings in a row above a threshold. Both numbers are selected after training for a short delay with false alarms in at most 0.2% of flights.

## Results

Tested on 4,000 flights that were not used for training:

| Failure | Found |
|---|---|
| One motor | 99.9%, typically after 23 ms |
| All failures, including several motors | 95.1% |

The network is trained for the default drone. The Sandbox marks its output when the drone's settings differ.

![Sandbox with the spotter's result in the live data and the timeline](../../docs/images/sandbox.png)

## Commands

```
python -m dronesim.spotter.exam
python -m dronesim.spotter.train --save
```

The first tests the saved network. The second trains a new one and replaces `spotter.pt`.
