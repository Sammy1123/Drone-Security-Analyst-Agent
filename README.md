# Drone Security Analyst Agent

An agent that watches a property through a docked drone. It logs what it sees, raises alerts, indexes every frame, answers questions, and keeps track of **where it was not looking**.

![Patrol view during a forced entry](docs/img/patrol.jpg)

**Live demo:** https://drone-security-analyst-agent-two.vercel.app

## Run it

Needs Node 22 or later.

```
npm install
npm run dev     # http://localhost:4173
npm test        # 34 tests
npm run eval    # ablation over 100 simulated days, about 30 s
```

The language model is optional. Set `AI_GATEWAY_API_KEY` to use it locally. Without it, a built-in planner answers questions.

## Deploy

```
npx vercel login
npx vercel deploy --prod
```

## Read more

- [Feature spec](docs/SPEC.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Report](docs/report.html)

The sample clip on the Real video tab is loaded from [intel-iot-devkit/sample-videos](https://github.com/intel-iot-devkit/sample-videos).
