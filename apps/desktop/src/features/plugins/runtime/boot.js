// Last lines of the worker's script: waits for the line to the app and starts.
(() => {
  const bring = self.importScripts.bind(self);
  const load = (code) => {
    const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    try {
      bring(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  const start = brixellWorker(self, load);
  self.onmessage = (e) => {
    self.onmessage = null;
    void start(e.ports[0], e.data);
  };
})();
