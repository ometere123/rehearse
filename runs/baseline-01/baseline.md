# Scheduled smoke restore baseline

Synthetic, small-n comparison over 5 seed(s) and 20 scenario-seed pairs. Baseline copies backup, applies the shipped recipe when needed, boots the service, and checks /health plus non-empty orders. REHEARSE uses local deterministic mode with business oracles and checkpointed operations.

| Measure | Count / denominator |
|---|---:|
| Detected failures (REHEARSE failed/blocked) | 10 / 20 |
| False passes (baseline passed with business data differing from truth) | 5 / 20 |
| False blocks (REHEARSE blocked while fixture is valid) | 0 / 20 |
| Duplicate effects after interruption (baseline restarts from scratch; S3) | 5 / 5 S3 cases |
| Wall time (baseline + REHEARSE) | 4158.8 ms total / 20 pairs |

Limitations: all data and timings are synthetic; sample size is n=5; this is not a production recovery benchmark. Baseline has no checkpoints or independent business oracle.
