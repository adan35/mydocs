// Browsers slow a background tab's own timers to once a minute, but not a worker's.
setInterval(() => postMessage(0), 10_000);
