import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

const dbMocks = vi.hoisted(() => ({
  findUserById: vi.fn(),
  findUserByUsername: vi.fn(),
  getUserTenantMembershipSummary: vi.fn(),
  updateUserByAdmin: vi.fn(),
  deleteUserByAdmin: vi.fn(),
  getSchemaSummary: vi.fn(),
  assertRentalInContext: vi.fn(),
  verifyUserPasswordById: vi.fn(),
  listTenantsForUser: vi.fn(),
  upsertCustomer: vi.fn(),
  resolveTenantBranchContextForUser: vi.fn(),
  createBranchForUser: vi.fn(),
  upsertTenantMembershipForUser: vi.fn(),
  upsertBranchAccessForUser: vi.fn(),
  createTenantUserForUser: vi.fn(),
}));

const passwordMocks = vi.hoisted(() => ({
  verifyPassword: vi.fn(),
}));

vi.mock('../data/db.js', async () => {
  const actual = await vi.importActual('../data/db.js');
  return {
    ...actual,
    findUserById: dbMocks.findUserById,
    findUserByUsername: dbMocks.findUserByUsername,
    getUserTenantMembershipSummary: dbMocks.getUserTenantMembershipSummary,
    updateUserByAdmin: dbMocks.updateUserByAdmin,
    deleteUserByAdmin: dbMocks.deleteUserByAdmin,
    getSchemaSummary: dbMocks.getSchemaSummary,
    assertRentalInContext: dbMocks.assertRentalInContext,
    verifyUserPasswordById: dbMocks.verifyUserPasswordById,
    listTenantsForUser: dbMocks.listTenantsForUser,
    upsertCustomer: dbMocks.upsertCustomer,
    resolveTenantBranchContextForUser: dbMocks.resolveTenantBranchContextForUser,
    createBranchForUser: dbMocks.createBranchForUser,
    upsertTenantMembershipForUser: dbMocks.upsertTenantMembershipForUser,
    upsertBranchAccessForUser: dbMocks.upsertBranchAccessForUser,
    createTenantUserForUser: dbMocks.createTenantUserForUser,
  };
});

vi.mock('../auth/password.js', async () => {
  const actual = await vi.importActual('../auth/password.js');
  return {
    ...actual,
    verifyPassword: passwordMocks.verifyPassword,
  };
});

const { createAccessToken } = await import('../auth/jwt.js');
const { apiRoute, DUMMY_LOGIN_PASSWORD_HASH } = await import('./api.js');

function createResponse() {
  let status = 0;
  let rawBody = '';
  const headers = new Map();

  return {
    headers,
    get status() {
      return status;
    },
    get body() {
      return rawBody ? JSON.parse(rawBody) : null;
    },
    setHeader(name, value) {
      headers.set(String(name).toLowerCase(), value);
    },
    writeHead(nextStatus, nextHeaders = {}) {
      status = nextStatus;
      Object.entries(nextHeaders).forEach(([name, value]) => {
        headers.set(String(name).toLowerCase(), value);
      });
    },
    end(value = '') {
      rawBody = String(value);
    },
  };
}

async function callApi(method, url, { body, headers = {} } = {}, env = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const req = Readable.from(chunks);
  req.method = method;
  req.url = url;
  req.headers = {
    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    ...headers,
  };
  req.socket = { remoteAddress: '127.0.0.1' };
  const res = createResponse();
  await apiRoute(req, res, {
    jwtSecret: 'test-jwt-secret-with-at-least-thirty-two-characters',
    passwordPepper: 'test-password-pepper-with-at-least-thirty-two-characters',
    adminUsername: 'admin@gmail.com',
    loginRateLimitWindowMs: 60_000,
    loginRateLimitBlockMs: 60_000,
    loginRateLimitMaxAttempts: 5,
    loginRateLimitMaxBuckets: 100,
    trustProxy: false,
    ...env,
  });
  return res;
}

afterEach(() => {
  vi.clearAllMocks();
  dbMocks.getUserTenantMembershipSummary.mockResolvedValue({ total: 0, activeOnActiveTenant: 0 });
});

describe('runtime hardening routes', () => {
  it('uses a stable dummy hash for the first missing-user login path', async () => {
    dbMocks.findUserByUsername.mockResolvedValue(null);
    passwordMocks.verifyPassword.mockResolvedValue(false);

    const response = await callApi('POST', '/api/auth/login', {
      body: { username: 'missing-user', password: 'WrongPass123!' },
    });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ ok: false, message: 'Invalid username or password' });
    expect(passwordMocks.verifyPassword).toHaveBeenCalledWith(
      'WrongPass123!',
      DUMMY_LOGIN_PASSWORD_HASH,
      'test-password-pepper-with-at-least-thirty-two-characters',
    );
  });

  it('returns 409 instead of a generic 500 when demoting the last admin account', async () => {
    const actorUser = { id: 'platform-admin', username: 'admin@gmail.com', role: 'superuser' };
    const token = createAccessToken(
      { sub: actorUser.id, username: actorUser.username, role: actorUser.role },
      {
        jwtSecret: 'test-jwt-secret-with-at-least-thirty-two-characters',
        jwtExpiresIn: '8h',
      },
    );
    dbMocks.findUserById.mockResolvedValue(actorUser);
    dbMocks.updateUserByAdmin.mockRejectedValue(new Error('At least one admin account is required'));

    const response = await callApi('PATCH', '/api/users/user-1', {
      body: { username: 'target-admin', role: 'kasir' },
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ ok: false, message: 'At least one admin account is required' });
  });

  it('returns 409 instead of a generic 500 when deleting the last admin account', async () => {
    const actorUser = { id: 'platform-admin', username: 'admin@gmail.com', role: 'superuser' };
    const token = createAccessToken(
      { sub: actorUser.id, username: actorUser.username, role: actorUser.role },
      {
        jwtSecret: 'test-jwt-secret-with-at-least-thirty-two-characters',
        jwtExpiresIn: '8h',
      },
    );
    dbMocks.findUserById.mockResolvedValue(actorUser);
    dbMocks.deleteUserByAdmin.mockRejectedValue(new Error('At least one admin account is required'));

    const response = await callApi('DELETE', '/api/users/user-1', {
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ ok: false, message: 'At least one admin account is required' });
  });

  it('returns 409 when demoting or deleting the last superuser account', async () => {
    const actorUser = { id: 'platform-admin', username: 'admin@gmail.com', role: 'superuser' };
    const token = createAccessToken(
      { sub: actorUser.id, username: actorUser.username, role: actorUser.role },
      {
        jwtSecret: 'test-jwt-secret-with-at-least-thirty-two-characters',
        jwtExpiresIn: '8h',
      },
    );
    dbMocks.findUserById.mockResolvedValue(actorUser);
    dbMocks.updateUserByAdmin.mockRejectedValue(new Error('At least one superuser account is required'));
    dbMocks.deleteUserByAdmin.mockRejectedValue(new Error('At least one superuser account is required'));

    const patchRes = await callApi('PATCH', '/api/users/user-super', {
      body: { username: 'target-super', role: 'admin' },
      headers: { authorization: `Bearer ${token}` },
    });
    expect(patchRes.status).toBe(409);
    expect(patchRes.body).toMatchObject({ ok: false, message: 'At least one superuser account is required' });

    const delRes = await callApi('DELETE', '/api/users/user-super', {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(delRes.status).toBe(409);
    expect(delRes.body).toMatchObject({ ok: false, message: 'At least one superuser account is required' });
  });

  it('restricts GET /api/schema strictly to the configured platform superuser', async () => {
    const jwtConfig = {
      jwtSecret: 'test-jwt-secret-with-at-least-thirty-two-characters',
      jwtExpiresIn: '8h',
    };
    const adminUser = { id: 'u-admin', username: 'admin-local', role: 'admin' };
    const superUser = { id: 'u-super', username: 'admin@gmail.com', role: 'superuser' };
    dbMocks.getSchemaSummary.mockResolvedValue({ tables: {} });

    const unauth = await callApi('GET', '/api/schema');
    expect(unauth.status).toBe(401);

    dbMocks.findUserById.mockResolvedValueOnce(adminUser);
    const adminRes = await callApi('GET', '/api/schema', {
      headers: {
        authorization: `Bearer ${createAccessToken({ sub: adminUser.id, username: adminUser.username, role: adminUser.role }, jwtConfig)}`,
      },
    });
    expect(adminRes.status).toBe(403);

    dbMocks.findUserById.mockResolvedValueOnce(superUser);
    const superRes = await callApi('GET', '/api/schema', {
      headers: {
        authorization: `Bearer ${createAccessToken({ sub: superUser.id, username: superUser.username, role: superUser.role }, jwtConfig)}`,
      },
    });
    expect(superRes.status).toBe(200);
    expect(superRes.body).toMatchObject({ ok: true, data: { tables: {} } });
  });

  it('maps Invalid password on delete verification and tenant deletion to 403 instead of 401', async () => {
    const actorUser = { id: 'platform-admin', username: 'admin@gmail.com', role: 'superuser' };
    const token = createAccessToken(
      { sub: actorUser.id, username: actorUser.username, role: actorUser.role },
      {
        jwtSecret: 'test-jwt-secret-with-at-least-thirty-two-characters',
        jwtExpiresIn: '8h',
      },
    );
    dbMocks.findUserById.mockResolvedValue(actorUser);
    dbMocks.resolveTenantBranchContextForUser.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      membershipRole: 'admin',
      subscription: { features: {} },
    });
    dbMocks.assertRentalInContext.mockResolvedValue(undefined);
    dbMocks.verifyUserPasswordById.mockResolvedValue(false);
    dbMocks.listTenantsForUser.mockResolvedValue([{ id: 'tenant-1', name: 'Toko Satu' }]);

    const rentalVerifyRes = await callApi('POST', '/api/rentals/TX-1/delete-verify', {
      body: { password: 'wrong-password' },
      headers: {
        authorization: `Bearer ${token}`,
        'x-tenant-id': 'tenant-1',
        'x-branch-id': 'branch-1',
      },
    });
    expect(rentalVerifyRes.status).toBe(403);
    expect(rentalVerifyRes.body).toMatchObject({ ok: false, message: 'Invalid password' });

    const tenantDeleteRes = await callApi('DELETE', '/api/tenants/tenant-1', {
      body: { password: 'wrong-password', confirmationText: 'Toko Satu' },
      headers: { authorization: `Bearer ${token}` },
    });
    expect(tenantDeleteRes.status).toBe(403);
    expect(tenantDeleteRes.body).toMatchObject({ ok: false, message: 'Invalid password' });
  });

  it('maps Prisma P2002 duplicate phone errors safely to 409', async () => {
    const actorUser = { id: 'u-1', username: 'owner-1', role: 'kasir' };
    const token = createAccessToken(
      { sub: actorUser.id, username: actorUser.username, role: actorUser.role },
      {
        jwtSecret: 'test-jwt-secret-with-at-least-thirty-two-characters',
        jwtExpiresIn: '8h',
      },
    );
    dbMocks.findUserById.mockResolvedValue(actorUser);
    dbMocks.resolveTenantBranchContextForUser.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      membershipRole: 'owner',
      subscription: { features: {} },
    });
    const p2002Error = new Error('Unique constraint failed on the fields: (`tenantId`,`branchId`,`phone`)');
    p2002Error.code = 'P2002';
    p2002Error.meta = { target: ['tenantId', 'branchId', 'phone'] };
    dbMocks.upsertCustomer.mockRejectedValue(p2002Error);

    const res = await callApi('POST', '/api/customers', {
      body: { name: 'Budi', phone: '08123456789' },
      headers: {
        authorization: `Bearer ${token}`,
        'x-tenant-id': 'tenant-1',
        'x-branch-id': 'branch-1',
      },
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toContain('Nomor HP pelanggan');
  });

  it('passes resolved context.tenantId on tenant-manager mutations when body.tenantId is omitted', async () => {
    const actorUser = { id: 'u-owner', username: 'owner-1', role: 'kasir' };
    const token = createAccessToken(
      { sub: actorUser.id, username: actorUser.username, role: actorUser.role },
      {
        jwtSecret: 'test-jwt-secret-with-at-least-thirty-two-characters',
        jwtExpiresIn: '8h',
      },
    );
    dbMocks.findUserById.mockResolvedValue(actorUser);
    dbMocks.resolveTenantBranchContextForUser.mockResolvedValue({
      tenantId: 'tenant-from-header',
      branchId: 'branch-from-header',
      membershipRole: 'owner',
      subscription: { features: {} },
    });
    dbMocks.createBranchForUser.mockResolvedValue({ id: 'b-new' });
    dbMocks.upsertTenantMembershipForUser.mockResolvedValue({ id: 'm-new' });
    dbMocks.upsertBranchAccessForUser.mockResolvedValue({ id: 'ba-new' });
    dbMocks.createTenantUserForUser.mockResolvedValue({ id: 'u-new' });

    const headers = {
      authorization: `Bearer ${token}`,
      'x-tenant-id': 'tenant-from-header',
      'x-branch-id': 'branch-from-header',
    };

    expect((await callApi('POST', '/api/branches', {
      body: { code: 'cab2', name: 'Cabang 2' },
      headers,
    })).status).toBe(201);
    expect(dbMocks.createBranchForUser).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-from-header',
    }));

    expect((await callApi('POST', '/api/tenant-memberships', {
      body: { userId: 'u-2', role: 'kasir', status: 'active' },
      headers,
    })).status).toBe(201);
    expect(dbMocks.upsertTenantMembershipForUser).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-from-header',
    }));

    expect((await callApi('POST', '/api/branch-access', {
      body: { userId: 'u-2', branchId: 'branch-from-header', role: 'kasir' },
      headers,
    })).status).toBe(201);
    expect(dbMocks.upsertBranchAccessForUser).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-from-header',
    }));

    expect((await callApi('POST', '/api/users/tenant', {
      body: { username: 'kasirbaru', password: 'Password123!', tenantRole: 'kasir' },
      headers,
    })).status).toBe(201);
    expect(dbMocks.createTenantUserForUser).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-from-header',
    }));
  });
});
