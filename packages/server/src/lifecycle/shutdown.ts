/**
 * Graceful shutdown coordinator.
 * Ensures all components are shut down in the correct order.
 */

export type ShutdownHandler = () => Promise<void>;

export class ShutdownManager {
  private handlers: Array<{ name: string; handler: ShutdownHandler }> = [];
  private isShuttingDown = false;

  register(name: string, handler: ShutdownHandler): void {
    this.handlers.push({ name, handler });
  }

  async execute(): Promise<void> {
    if (this.isShuttingDown) return;
    this.isShuttingDown = true;

    console.log('Graceful shutdown initiated...');

    for (const { name, handler } of this.handlers) {
      try {
        console.log(`  Shutting down: ${name}`);
        await handler();
      } catch (err) {
        console.error(`  Failed to shut down ${name}:`, err);
      }
    }

    console.log('Shutdown complete.');
  }

  get shuttingDown(): boolean {
    return this.isShuttingDown;
  }
}
