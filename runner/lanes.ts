// Single-flight per service. An integration can stall only its own next run.
export class Lanes {
  private running = new Set<string>();
  get busy() {
    return this.running.size > 0;
  }
  start(name: string, task: () => Promise<void>) {
    if (this.running.has(name)) return false;
    this.running.add(name);
    void Promise.resolve()
      .then(task)
      .catch((error) => console.error(name, error))
      .finally(() => this.running.delete(name));
    return true;
  }
}
