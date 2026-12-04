export class QueueClosedError extends Error {
  constructor() {
    super('queue closed');
    this.name = 'QueueClosedError';
  }
}

/**
 * Tiny in-memory job queue with a global concurrency limit.
 * Lets the bot keep receiving updates while downloads run.
 */
export function createJobQueue({ concurrency = 2 } = {}) {
  const waiting = [];
  let running = 0;
  const idleWaiters = [];
  let closed = false;

  function next() {
    while (running < concurrency && waiting.length > 0) {
      const { fn, resolve, reject } = waiting.shift();
      running++;
      Promise.resolve()
        .then(fn)
        .then(resolve, reject)
        .finally(() => {
          running--;
          next();
          if (running === 0 && waiting.length === 0) idleWaiters.splice(0).forEach((r) => r());
        });
    }
  }

  return {
    /** Add a job; resolves/rejects with the job's result. */
    push(fn) {
      if (closed) return Promise.reject(new QueueClosedError());
      return new Promise((resolve, reject) => {
        waiting.push({ fn, resolve, reject });
        next();
      });
    },
    get size() {
      return waiting.length;
    },
    get running() {
      return running;
    },
    /** Stop accepting jobs and reject the ones still waiting. Running jobs continue. */
    close() {
      closed = true;
      for (const job of waiting.splice(0)) job.reject(new QueueClosedError());
      if (running === 0) idleWaiters.splice(0).forEach((r) => r());
    },
    /** Resolves when no jobs are running or waiting. */
    onIdle() {
      return running === 0 && waiting.length === 0 ? Promise.resolve() : new Promise((r) => idleWaiters.push(r));
    },
  };
}
