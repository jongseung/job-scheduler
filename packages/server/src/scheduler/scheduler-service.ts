import { EventEmitter } from 'events';
import { parseExpression } from 'cron-parser';
import type { ScheduleConfig } from '@job-scheduler/core';
import { PriorityQueue } from './priority-queue';

export interface ScheduleEntry {
  id: string;
  type: 'job' | 'workflow';
  schedule: ScheduleConfig;
}

/**
 * Scheduler engine using min-heap priority queue + setTimeout.
 * Zero CPU between scheduled times — only wakes up when the next job is due.
 */
export class SchedulerService extends EventEmitter {
  private queue = new PriorityQueue();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;

  start(): void {
    this.running = true;
    this.scheduleNext();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /**
   * Add or update a scheduled item.
   */
  addSchedule(entry: ScheduleEntry): void {
    const nextRun = this.computeNextRun(entry.schedule);
    if (!nextRun) return; // Manual-only schedules don't get queued

    if (this.queue.has(entry.id)) {
      this.queue.update(entry.id, nextRun);
    } else {
      this.queue.insert({
        id: entry.id,
        type: entry.type,
        nextRun,
      });
    }

    // Reschedule timer if this new item is earlier than current next
    if (this.running) {
      this.scheduleNext();
    }
  }

  removeSchedule(id: string): void {
    this.queue.remove(id);
    if (this.running) {
      this.scheduleNext();
    }
  }

  /**
   * Load all schedules from the database on startup.
   * Also detects missed jobs if enabled.
   */
  loadSchedules(entries: ScheduleEntry[], detectMissed: boolean = true): void {
    for (const entry of entries) {
      const nextRun = this.computeNextRun(entry.schedule);
      if (!nextRun) continue;

      // Check for missed executions
      if (detectMissed && nextRun.getTime() < Date.now()) {
        this.emit('missed', entry.id, entry.type, nextRun);
      }

      this.queue.insert({
        id: entry.id,
        type: entry.type,
        nextRun: nextRun.getTime() < Date.now() ? this.computeNextRunAfterNow(entry.schedule) ?? nextRun : nextRun,
      });
    }

    if (this.running) {
      this.scheduleNext();
    }
  }

  private scheduleNext(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    const next = this.queue.peek();
    if (!next || !this.running) return;

    const delay = Math.max(0, next.nextRun.getTime() - Date.now());

    this.timer = setTimeout(() => {
      this.fire();
    }, delay);
  }

  private fire(): void {
    if (!this.running) return;

    const now = Date.now();
    let item = this.queue.peek();

    // Fire all items that are due
    while (item && item.nextRun.getTime() <= now) {
      this.queue.extract();
      this.emit('trigger', item.id, item.type);

      // Re-schedule for next occurrence (cron jobs repeat)
      // The caller is responsible for re-adding the schedule after handling
      item = this.queue.peek();
    }

    this.scheduleNext();
  }

  /**
   * Called after a triggered job completes to schedule the next occurrence.
   */
  reschedule(entry: ScheduleEntry): void {
    const nextRun = this.computeNextRunAfterNow(entry.schedule);
    if (!nextRun) return;

    if (this.queue.has(entry.id)) {
      this.queue.update(entry.id, nextRun);
    } else {
      this.queue.insert({
        id: entry.id,
        type: entry.type,
        nextRun,
      });
    }

    if (this.running) {
      this.scheduleNext();
    }
  }

  private computeNextRun(schedule: ScheduleConfig): Date | null {
    switch (schedule.type) {
      case 'cron': {
        if (!schedule.cronExpression) return null;
        try {
          const interval = parseExpression(schedule.cronExpression, {
            tz: schedule.timezone,
          });
          return interval.next().toDate();
        } catch {
          console.error(`Invalid cron expression: ${schedule.cronExpression}`);
          return null;
        }
      }
      case 'once': {
        if (!schedule.runAt) return null;
        const date = new Date(schedule.runAt);
        return date.getTime() > Date.now() ? date : null;
      }
      case 'manual':
        return null;
    }
  }

  private computeNextRunAfterNow(schedule: ScheduleConfig): Date | null {
    if (schedule.type !== 'cron' || !schedule.cronExpression) return null;
    try {
      const interval = parseExpression(schedule.cronExpression, {
        currentDate: new Date(),
        tz: schedule.timezone,
      });
      return interval.next().toDate();
    } catch {
      return null;
    }
  }

  // ─── Status ──────────────────────────────────────────────────────────────

  get scheduledCount(): number {
    return this.queue.size;
  }

  get nextScheduledTime(): Date | null {
    return this.queue.peek()?.nextRun ?? null;
  }
}
