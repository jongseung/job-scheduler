import { JobQueue } from '../../runner/job-queue';
import type { QueuedJob } from '../../runner/job-queue';

function makeJob(executionId: string): QueuedJob {
  return {
    executionId,
    jobId: `job-${executionId}`,
    pluginName: 'test-plugin',
    params: {},
    resolve: jest.fn(),
    reject: jest.fn(),
  };
}

describe('JobQueue', () => {
  let queue: JobQueue;

  beforeEach(() => {
    queue = new JobQueue(3);
  });

  it('starts empty with depth 0', () => {
    expect(queue.depth).toBe(0);
    expect(queue.isFull).toBe(false);
    expect(queue.dequeue()).toBeUndefined();
  });

  it('enqueue returns true and increases depth', () => {
    const result = queue.enqueue(makeJob('e1'));
    expect(result).toBe(true);
    expect(queue.depth).toBe(1);
  });

  it('dequeue returns jobs in FIFO order', () => {
    queue.enqueue(makeJob('first'));
    queue.enqueue(makeJob('second'));
    queue.enqueue(makeJob('third'));

    expect(queue.dequeue()!.executionId).toBe('first');
    expect(queue.dequeue()!.executionId).toBe('second');
    expect(queue.dequeue()!.executionId).toBe('third');
    expect(queue.dequeue()).toBeUndefined();
  });

  it('isFull returns true at maxDepth', () => {
    queue.enqueue(makeJob('e1'));
    queue.enqueue(makeJob('e2'));
    expect(queue.isFull).toBe(false);
    queue.enqueue(makeJob('e3'));
    expect(queue.isFull).toBe(true);
  });

  it('enqueue returns false when full', () => {
    queue.enqueue(makeJob('e1'));
    queue.enqueue(makeJob('e2'));
    queue.enqueue(makeJob('e3'));

    const result = queue.enqueue(makeJob('e4'));
    expect(result).toBe(false);
    expect(queue.depth).toBe(3);
  });

  it('clear rejects all pending jobs and empties the queue', () => {
    const job1 = makeJob('e1');
    const job2 = makeJob('e2');
    queue.enqueue(job1);
    queue.enqueue(job2);

    queue.clear();

    expect(queue.depth).toBe(0);
    expect(job1.reject).toHaveBeenCalledWith(expect.any(Error));
    expect(job2.reject).toHaveBeenCalledWith(expect.any(Error));
  });

  it('depth decreases after dequeue', () => {
    queue.enqueue(makeJob('e1'));
    queue.enqueue(makeJob('e2'));
    expect(queue.depth).toBe(2);
    queue.dequeue();
    expect(queue.depth).toBe(1);
  });

  it('peek returns front item without removing it', () => {
    queue.enqueue(makeJob('first'));
    queue.enqueue(makeJob('second'));
    expect(queue.peek()!.executionId).toBe('first');
    expect(queue.depth).toBe(2);
  });
});
