# Architecture

```mermaid
flowchart LR
  T[Telemetry] --> L
  V[Video frame] --> P[Perceive<br>caption to objects]
  P --> L[Locate<br>pixel + pose to ground]
  L --> M[Remember<br>entities, visits, coverage]
  M --> J[Judge<br>rules + context]
  J --> A[Alert + recommendation]
  M --> D[(SQLite index)]
  J --> D
  M --> S[Steer<br>next place to look]
  S -. next target .-> T
  D --> Q[Answer questions<br>built-in planner]
```

| Stage | File | Notes |
|---|---|---|
| Simulate | `src/sim.js` | Drone, actors, noisy captions. Ground truth is kept away from the agent. |
| Perceive | `src/perceive.js` | Caption text to objects, attributes and behaviour. |
| Locate | `src/geo.js` | Projects pixels to the ground from position, altitude, heading and gimbal pitch. |
| Remember | `src/memory.js` | Identity, visits, dwell time, and when each 10 m cell was last seen. |
| Judge | `src/rules.js`, `src/agent.js` | Rules as data. Lesser repeats fold into the open alert. |
| Index | `src/store.js` | Frames, detections, entities, events, alerts, coverage, full-text captions. |
| Answer | `src/qa.js` | Turns a question into index lookups and remembers the subject for follow-ups. |
| Optional model | `src/llm.js`, `api/agent.js` | Switched off. Would query the index through two tools, with the key and prompts kept on the server. |

The agent core is plain ES modules with no browser or Node dependency, so tests, evaluation and dashboard run the same code.
