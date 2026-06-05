# Engram Training Pipeline

This package is not part of the default application product surface.

Current supported scope:

- trajectory JSONL writing
- batch configuration loading
- no-GPU smoke verification
- research or future remote-training integration points

Out of scope for the application product:

- local GPU training
- CUDA setup
- local VLLM serving
- Atropos/GRPO/PPO as a default runtime requirement
- model fine-tuning as a user-facing prerequisite

The Engram application runs without a local GPU. Any real model training must stay optional and remote or research-oriented.
