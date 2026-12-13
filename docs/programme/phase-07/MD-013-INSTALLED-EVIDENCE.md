# Installed-product verification — MD-013 §13

Binary: `/home/user/p07installed/dist/index.js`, built from commit `80e130a` (`tsc -p tsconfig.build.json`).
Node modules symlinked from the repo root for the demonstration only; the binary is the compiled product.

## What ran

Three separate OS processes, real Ed25519 handshakes, real loopback transport, Free Only governing admission.

    coordinator pid 131134
    worker-A    pid 131147   authenticated, incarnation inc-131147-...
    worker-B    pid 131148   authenticated, incarnation inc-131148-...

    freeOnly: free_only | admitted: [worker-B, worker-A]

    task-1 -> worker-B  COMPLETED exit=0 harnessPid=131172  cwd ws/B/task-1-att-...-0
    task-2 -> worker-A  COMPLETED exit=0 harnessPid=131169  cwd ws/A/task-2-att-...-1
    task-3 -> worker-B  COMPLETED exit=0 harnessPid=131173  cwd ws/B/task-3-att-...-2
    task-4 -> worker-A  COMPLETED exit=0 harnessPid=131171  cwd ws/A/task-4-att-...-3

    runs=4  wall=0.411s  work=1.620s  PEAK CONCURRENT HARNESS PROCESSES=4

    durable replication, per worker:
      dA: att-...-1.json, att-...-3.json
      dB: att-...-0.json, att-...-2.json

## Failures found and fixed while demonstrating

1. The coordinator crashed with an uncaught `Mission not found` instead of refusing. Fixed before commit
   `1676718`.
2. Enrolment wrote to `$dir/state/worker-auth` while the coordinator read
   `$EAMILOS_STATE_DIR/worker-auth`. Two different stores both named "worker-auth" is a real trap: the
   workers reported `unknown_worker` while enrolment had" succeeded". Corrected in the demonstration; the
   CLI still derives its store from the state root, which is documented behaviour.

## What this does NOT establish

- Multi-machine execution. Every process is on this host and the transport binds loopback.
- Provider-backed Free Only. There are no provider credentials (F-02) and no provider observation was
  invented; workers are admitted as observed local processes.
- Windows. Not run on win32.
