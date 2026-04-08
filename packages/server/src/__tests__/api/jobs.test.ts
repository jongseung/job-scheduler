import { buildTestServer } from '../helpers/test-server';
import type { TestServer } from '../helpers/test-server';

const VALID_JOB_BODY = {
  name: 'My Job',
  pluginName: 'test-plugin',
  parameters: { key: 'value' },
};

describe('Jobs API', () => {
  let server: TestServer;

  beforeEach(async () => {
    server = await buildTestServer();
  });

  afterEach(async () => {
    await server.teardown();
  });

  // ─── POST /api/jobs ────────────────────────────────────────────────────

  it('POST /api/jobs creates a job and returns it', async () => {
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/jobs',
      payload: VALID_JOB_BODY,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.id).toBeDefined();
    expect(body.name).toBe('My Job');
    expect(body.pluginName).toBe('test-plugin');
    expect(body.parameters).toEqual({ key: 'value' });
    expect(body.enabled).toBe(true);
  });

  it('POST /api/jobs with invalid body returns 400', async () => {
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/jobs',
      payload: { pluginName: 'test-plugin' }, // missing required 'name'
    });
    expect(res.statusCode).toBe(400);
  });

  it('POST /api/jobs with empty name returns 400', async () => {
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/jobs',
      payload: { name: '', pluginName: 'test-plugin' },
    });
    expect(res.statusCode).toBe(400);
  });

  // ─── GET /api/jobs ────────────────────────────────────────────────────

  it('GET /api/jobs returns empty array initially', async () => {
    const res = await server.app.inject({ method: 'GET', url: '/api/jobs' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
  });

  it('GET /api/jobs returns list of created jobs', async () => {
    await server.app.inject({ method: 'POST', url: '/api/jobs', payload: VALID_JOB_BODY });
    await server.app.inject({
      method: 'POST',
      url: '/api/jobs',
      payload: { ...VALID_JOB_BODY, name: 'Second Job' },
    });

    const res = await server.app.inject({ method: 'GET', url: '/api/jobs' });
    expect(res.statusCode).toBe(200);
    const jobs = res.json();
    expect(jobs).toHaveLength(2);
  });

  // ─── GET /api/jobs/:id ────────────────────────────────────────────────

  it('GET /api/jobs/:id returns the job', async () => {
    const created = await server.app.inject({
      method: 'POST',
      url: '/api/jobs',
      payload: VALID_JOB_BODY,
    });
    const { id } = created.json();

    const res = await server.app.inject({ method: 'GET', url: `/api/jobs/${id}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().id).toBe(id);
  });

  it('GET /api/jobs/:id returns 404 for nonexistent job', async () => {
    const res = await server.app.inject({ method: 'GET', url: '/api/jobs/nonexistent-id' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe('Job not found');
  });

  // ─── PUT /api/jobs/:id ────────────────────────────────────────────────

  it('PUT /api/jobs/:id updates the job', async () => {
    const created = await server.app.inject({
      method: 'POST',
      url: '/api/jobs',
      payload: VALID_JOB_BODY,
    });
    const { id } = created.json();

    const res = await server.app.inject({
      method: 'PUT',
      url: `/api/jobs/${id}`,
      payload: { name: 'Updated Name', pluginName: 'new-plugin' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().name).toBe('Updated Name');
    expect(res.json().pluginName).toBe('new-plugin');
  });

  it('PUT /api/jobs/:id returns 404 for nonexistent job', async () => {
    const res = await server.app.inject({
      method: 'PUT',
      url: '/api/jobs/nonexistent-id',
      payload: { name: 'New Name' },
    });
    expect(res.statusCode).toBe(404);
  });

  // ─── PATCH /api/jobs/:id ──────────────────────────────────────────────

  it('PATCH /api/jobs/:id partially updates the job', async () => {
    const created = await server.app.inject({
      method: 'POST',
      url: '/api/jobs',
      payload: VALID_JOB_BODY,
    });
    const { id } = created.json();

    const res = await server.app.inject({
      method: 'PATCH',
      url: `/api/jobs/${id}`,
      payload: { enabled: false },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().enabled).toBe(false);
    expect(res.json().name).toBe('My Job'); // unchanged
  });

  it('PATCH /api/jobs/:id returns 404 for nonexistent job', async () => {
    const res = await server.app.inject({
      method: 'PATCH',
      url: '/api/jobs/nonexistent-id',
      payload: { enabled: false },
    });
    expect(res.statusCode).toBe(404);
  });

  // ─── DELETE /api/jobs/:id ─────────────────────────────────────────────

  it('DELETE /api/jobs/:id removes the job', async () => {
    const created = await server.app.inject({
      method: 'POST',
      url: '/api/jobs',
      payload: VALID_JOB_BODY,
    });
    const { id } = created.json();

    const del = await server.app.inject({ method: 'DELETE', url: `/api/jobs/${id}` });
    expect(del.statusCode).toBe(200);
    expect(del.json().success).toBe(true);

    // Confirm it's gone
    const get = await server.app.inject({ method: 'GET', url: `/api/jobs/${id}` });
    expect(get.statusCode).toBe(404);
  });

  it('DELETE /api/jobs/:id returns 404 for nonexistent job', async () => {
    const res = await server.app.inject({
      method: 'DELETE',
      url: '/api/jobs/nonexistent-id',
    });
    expect(res.statusCode).toBe(404);
  });
});
