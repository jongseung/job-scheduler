/**
 * Min-heap priority queue for scheduled items.
 * Items with the earliest nextRun are dequeued first.
 */
export interface ScheduledItem {
  id: string;
  type: 'job' | 'workflow';
  nextRun: Date;
}

export class PriorityQueue {
  private heap: ScheduledItem[] = [];

  insert(item: ScheduledItem): void {
    this.heap.push(item);
    this.bubbleUp(this.heap.length - 1);
  }

  peek(): ScheduledItem | undefined {
    return this.heap[0];
  }

  extract(): ScheduledItem | undefined {
    if (this.heap.length === 0) return undefined;
    if (this.heap.length === 1) return this.heap.pop()!;

    const min = this.heap[0];
    this.heap[0] = this.heap.pop()!;
    this.sinkDown(0);
    return min;
  }

  remove(id: string): boolean {
    const idx = this.heap.findIndex((item) => item.id === id);
    if (idx === -1) return false;

    if (idx === this.heap.length - 1) {
      this.heap.pop();
    } else {
      this.heap[idx] = this.heap.pop()!;
      this.bubbleUp(idx);
      this.sinkDown(idx);
    }
    return true;
  }

  update(id: string, nextRun: Date): boolean {
    const idx = this.heap.findIndex((item) => item.id === id);
    if (idx === -1) return false;

    this.heap[idx].nextRun = nextRun;
    this.bubbleUp(idx);
    this.sinkDown(idx);
    return true;
  }

  get size(): number {
    return this.heap.length;
  }

  has(id: string): boolean {
    return this.heap.some((item) => item.id === id);
  }

  clear(): void {
    this.heap = [];
  }

  private bubbleUp(idx: number): void {
    while (idx > 0) {
      const parent = Math.floor((idx - 1) / 2);
      if (this.heap[parent].nextRun.getTime() <= this.heap[idx].nextRun.getTime()) break;
      [this.heap[parent], this.heap[idx]] = [this.heap[idx], this.heap[parent]];
      idx = parent;
    }
  }

  private sinkDown(idx: number): void {
    const length = this.heap.length;
    while (true) {
      let smallest = idx;
      const left = 2 * idx + 1;
      const right = 2 * idx + 2;

      if (left < length && this.heap[left].nextRun.getTime() < this.heap[smallest].nextRun.getTime()) {
        smallest = left;
      }
      if (right < length && this.heap[right].nextRun.getTime() < this.heap[smallest].nextRun.getTime()) {
        smallest = right;
      }

      if (smallest === idx) break;
      [this.heap[smallest], this.heap[idx]] = [this.heap[idx], this.heap[smallest]];
      idx = smallest;
    }
  }
}
