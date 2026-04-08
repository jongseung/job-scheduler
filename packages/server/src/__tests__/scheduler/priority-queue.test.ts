import { PriorityQueue } from '../../scheduler/priority-queue';
import type { ScheduledItem } from '../../scheduler/priority-queue';

function makeItem(id: string, offsetMs: number): ScheduledItem {
  return { id, type: 'job', nextRun: new Date(Date.now() + offsetMs) };
}

describe('PriorityQueue', () => {
  let pq: PriorityQueue;

  beforeEach(() => {
    pq = new PriorityQueue();
  });

  it('starts empty', () => {
    expect(pq.size).toBe(0);
    expect(pq.peek()).toBeUndefined();
    expect(pq.extract()).toBeUndefined();
  });

  it('inserts a single item and extracts it', () => {
    const item = makeItem('a', 1000);
    pq.insert(item);
    expect(pq.size).toBe(1);
    expect(pq.extract()).toEqual(item);
    expect(pq.size).toBe(0);
  });

  it('extracts items in earliest-first order', () => {
    const later = makeItem('later', 3000);
    const earliest = makeItem('earliest', 1000);
    const middle = makeItem('middle', 2000);

    pq.insert(later);
    pq.insert(earliest);
    pq.insert(middle);

    expect(pq.extract()!.id).toBe('earliest');
    expect(pq.extract()!.id).toBe('middle');
    expect(pq.extract()!.id).toBe('later');
    expect(pq.size).toBe(0);
  });

  it('remove by id returns true and removes the item', () => {
    pq.insert(makeItem('a', 1000));
    pq.insert(makeItem('b', 2000));
    pq.insert(makeItem('c', 3000));

    const removed = pq.remove('b');
    expect(removed).toBe(true);
    expect(pq.size).toBe(2);
    expect(pq.has('b')).toBe(false);
  });

  it('remove returns false for unknown id', () => {
    pq.insert(makeItem('a', 1000));
    expect(pq.remove('nonexistent')).toBe(false);
    expect(pq.size).toBe(1);
  });

  it('update changes position in the heap', () => {
    pq.insert(makeItem('a', 5000));
    pq.insert(makeItem('b', 3000));

    // Move 'a' to be earliest
    const veryEarly = new Date(Date.now() + 100);
    pq.update('a', veryEarly);

    expect(pq.peek()!.id).toBe('a');
  });

  it('update returns false for unknown id', () => {
    expect(pq.update('ghost', new Date())).toBe(false);
  });

  it('has returns correct boolean', () => {
    pq.insert(makeItem('x', 1000));
    expect(pq.has('x')).toBe(true);
    expect(pq.has('y')).toBe(false);
  });

  it('clear empties the queue', () => {
    pq.insert(makeItem('a', 1000));
    pq.insert(makeItem('b', 2000));
    pq.clear();
    expect(pq.size).toBe(0);
  });

  it('size tracks insertions and extractions', () => {
    pq.insert(makeItem('a', 1000));
    pq.insert(makeItem('b', 2000));
    expect(pq.size).toBe(2);
    pq.extract();
    expect(pq.size).toBe(1);
    pq.extract();
    expect(pq.size).toBe(0);
  });
});
