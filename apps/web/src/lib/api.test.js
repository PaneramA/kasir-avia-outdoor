// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

function jsonResponse(data, { ok = true, status = 200, message } = {}) {
  return {
    ok,
    status,
    json: vi.fn().mockResolvedValue(ok ? { ok: true, data } : { ok: false, message }),
  };
}

async function loadApi() {
  return import('./api.js');
}

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn());
});

describe('web API client state and requests', () => {
  it('refuses authenticated requests without a stored token', async () => {
    const api = await loadApi();
    await expect(api.fetchItems()).rejects.toThrow('Unauthorized');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stores login sessions and normalizes user roles', async () => {
    fetch.mockResolvedValue(jsonResponse({
      token: 'token-1',
      user: { id: 'user-1', username: 'Admin', role: ' SUPERUSER ' },
    }));
    const api = await loadApi();

    await expect(api.login('Admin', 'secret')).resolves.toMatchObject({ role: 'superuser' });
    expect(api.getStoredSession()).toMatchObject({ token: 'token-1', user: { role: 'superuser' } });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ username: 'Admin', password: 'secret' });
  });

  it('attaches auth and active tenant context headers', async () => {
    localStorage.setItem('avia_api_token', 'token-tenant');
    fetch.mockResolvedValue(jsonResponse([{ id: 'item-1' }]));
    const api = await loadApi();
    api.setActiveTenantContext({ tenantId: 'tenant-1', branchId: 'branch-1' });

    await expect(api.fetchItems()).resolves.toEqual([{ id: 'item-1' }]);
    expect(fetch).toHaveBeenCalledWith('http://localhost:4000/api/items', expect.objectContaining({
      cache: 'no-store',
      headers: expect.objectContaining({
        Authorization: 'Bearer token-tenant',
        'x-tenant-id': 'tenant-1',
        'x-branch-id': 'branch-1',
      }),
    }));
  });

  it('clears the session and emits auth expiry after a 401', async () => {
    localStorage.setItem('avia_api_token', 'expired-token');
    localStorage.setItem('avia_api_user', JSON.stringify({ id: 'user-1' }));
    fetch.mockResolvedValue(jsonResponse(null, { ok: false, status: 401, message: 'Expired' }));
    const expiredListener = vi.fn();
    window.addEventListener('avia-auth-expired', expiredListener);
    const api = await loadApi();

    await expect(api.fetchItems()).rejects.toThrow('Expired');
    expect(api.getStoredSession()).toEqual({ token: '', user: null });
    expect(expiredListener).toHaveBeenCalledOnce();
  });

  it('does not let a stale 401 clear a newer login session', async () => {
    localStorage.setItem('avia_api_token', 'token-a');
    localStorage.setItem('avia_api_user', JSON.stringify({ id: 'user-a' }));
    let resolveOldRequest;
    fetch
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveOldRequest = resolve;
      }))
      .mockResolvedValueOnce(jsonResponse({
        token: 'token-b',
        user: { id: 'user-b', username: 'baru', role: 'kasir' },
      }));
    const expiredListener = vi.fn();
    window.addEventListener('avia-auth-expired', expiredListener);
    const api = await loadApi();

    const oldRequest = api.fetchItems();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    await api.login('baru', 'password-baru');
    resolveOldRequest(jsonResponse(null, { ok: false, status: 401, message: 'Expired' }));

    await expect(oldRequest).rejects.toThrow('Expired');
    expect(api.getStoredSession()).toMatchObject({
      token: 'token-b',
      user: { id: 'user-b' },
    });
    expect(expiredListener).not.toHaveBeenCalled();
  });

  it('requests and normalizes customer pages with optional sort order', async () => {
    localStorage.setItem('avia_api_token', 'token-1');
    fetch
      .mockResolvedValueOnce(jsonResponse({
        items: [{ id: 'customer-1', name: 'Fuad', rentalCount: 5, lastRentalDate: '2026-09-01T00:00:00.000Z' }],
        pagination: { page: 3, pageSize: 50, totalItems: 101, totalPages: 3 },
      }))
      .mockResolvedValueOnce(jsonResponse({
        items: [{ id: 'customer-1', name: 'Fuad', rentalCount: 5, lastRentalDate: '2026-09-01T00:00:00.000Z' }],
        pagination: { page: 1, pageSize: 50, totalItems: 101, totalPages: 3 },
      }));
    const api = await loadApi();

    await expect(api.fetchCustomers({ query: 'Fuad', page: 3, limit: 50 })).resolves.toEqual({
      items: [{ id: 'customer-1', name: 'Fuad', rentalCount: 5, lastRentalDate: '2026-09-01T00:00:00.000Z' }],
      pagination: { page: 3, pageSize: 50, totalItems: 101, totalPages: 3 },
    });
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/customers?q=Fuad&page=3&limit=50'),
      expect.anything(),
    );

    await api.fetchCustomers({ query: 'Fuad', page: 1, limit: 50, sort: 'rentals_desc' });
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining('/api/customers?q=Fuad&page=1&limit=50&sort=rentals_desc'),
      expect.anything(),
    );
  });

  it('requests archived inventory pages and restores an item', async () => {
    localStorage.setItem('avia_api_token', 'token-1');
    fetch
      .mockResolvedValueOnce(jsonResponse({ items: [], nextCursor: null }))
      .mockResolvedValueOnce(jsonResponse({ id: 'item-1', archivedAt: null }));
    const api = await loadApi();

    await api.fetchItemsPage({ query: 'tenda', status: 'archived', limit: 25 });
    expect(fetch.mock.calls[0][0]).toBe(
      'http://localhost:4000/api/items/page?query=tenda&limit=25&status=archived',
    );

    await expect(api.restoreItem('item-1')).resolves.toMatchObject({ id: 'item-1', archivedAt: null });
    expect(fetch.mock.calls[1]).toEqual([
      'http://localhost:4000/api/items/item-1/restore',
      expect.objectContaining({ method: 'POST' }),
    ]);
  });

  it('normalizes historical returned rental statuses', async () => {
    localStorage.setItem('avia_api_token', 'token-1');
    fetch.mockResolvedValue(jsonResponse([
      { id: 'r1', status: 'completed' },
      { id: 'r2', status: 'active' },
    ]));
    const api = await loadApi();

    await expect(api.fetchRentals()).resolves.toEqual([
      { id: 'r1', status: 'Returned', subtotal: 0, discount: { type: 'NOMINAL', value: 0, amount: 0 } },
      { id: 'r2', status: 'Active', subtotal: 0, discount: { type: 'NOMINAL', value: 0, amount: 0 } },
    ]);
  });

  it('requests and normalizes rentals for a calendar range', async () => {
    localStorage.setItem('avia_api_token', 'token-1');
    fetch.mockResolvedValue(jsonResponse([
      { id: 'rental-1', status: 'active', payment: { status: 'belum_bayar' } },
    ]));
    const api = await loadApi();

    await expect(api.fetchRentalCalendar({
      startDate: '2026-09-01',
      endDate: '2026-09-30',
      search: 'Bambang & Co',
      status: 'unpaid',
    })).resolves.toEqual([
      expect.objectContaining({ id: 'rental-1', status: 'Active' }),
    ]);

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:4000/api/rentals/calendar?startDate=2026-09-01&endDate=2026-09-30&search=Bambang+%26+Co&status=unpaid',
      expect.anything(),
    );
  });

  it('records a rental payment and normalizes the ledger-backed rental response', async () => {
    localStorage.setItem('avia_api_token', 'token-1');
    fetch.mockResolvedValue(jsonResponse({
      rental: {
        id: 'rental-1',
        status: 'active',
        payment: {
          status: 'sebagian',
          method: 'qris',
          paidAmount: '40000',
          remainingAmount: '60000',
          totalDue: '100000',
          records: [{ amount: '40000', method: 'qris' }],
        },
        charges: [{ amount: '0', quantity: '1', unitAmount: '0' }],
      },
      payment: { id: 'payment-1', amount: 40000, method: 'QRIS' },
    }));
    const api = await loadApi();
    api.setActiveTenantContext({ tenantId: 'tenant-1', branchId: 'branch-1' });

    await expect(api.recordRentalPayment('rental-1', {
      amount: 40000,
      method: 'QRIS',
      paidAt: '2026-09-09T10:00:00.000Z',
      note: 'DP',
      idempotencyKey: 'payment:rental-1:1',
    })).resolves.toMatchObject({
      rental: {
        id: 'rental-1',
        status: 'Active',
        payment: {
          status: 'SEBAGIAN',
          method: 'QRIS',
          paidAmount: 40000,
          remainingAmount: 60000,
          totalDue: 100000,
        },
      },
      payment: { id: 'payment-1', amount: 40000, method: 'QRIS' },
    });
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:4000/api/rentals/rental-1/payments',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          amount: 40000,
          method: 'QRIS',
          paidAt: '2026-09-09T10:00:00.000Z',
          note: 'DP',
          idempotencyKey: 'payment:rental-1:1',
        }),
      }),
    );
  });

  it('updates rentals through the active tenant context', async () => {
    localStorage.setItem('avia_api_token', 'token-1');
    fetch.mockResolvedValue(jsonResponse({ id: 'rental-1', status: 'active' }));
    const api = await loadApi();
    api.setActiveTenantContext({ tenantId: 'tenant-1', branchId: 'branch-1' });

    await expect(api.updateRental('rental-1', { editReason: 'Tambah barang' }))
      .resolves.toEqual({
        id: 'rental-1',
        status: 'Active',
        subtotal: 0,
        discount: { type: 'NOMINAL', value: 0, amount: 0 },
      });
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:4000/api/rentals/rental-1',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ editReason: 'Tambah barang' }),
        headers: expect.objectContaining({
          Authorization: 'Bearer token-1',
          'x-tenant-id': 'tenant-1',
          'x-branch-id': 'branch-1',
        }),
      }),
    );
  });

  it('removes corrupt stored user and tenant context values', async () => {
    localStorage.setItem('avia_api_user', '{bad}');
    localStorage.setItem('avia_tenant_context_v1', '{bad}');
    const api = await loadApi();

    expect(api.getStoredSession().user).toBeNull();
    expect(api.getActiveTenantContext()).toEqual({ tenantId: '', branchId: '' });
    expect(localStorage.getItem('avia_api_user')).toBeNull();
    expect(localStorage.getItem('avia_tenant_context_v1')).toBeNull();
  });

  it('uploads item images as multipart with auth and tenant context headers', async () => {
    localStorage.setItem('avia_api_token', 'token-1');
    fetch.mockResolvedValue(jsonResponse({
      image: '/uploads/item-images/tenant-1/upload-1/thumb.webp',
    }));
    const api = await loadApi();
    api.setActiveTenantContext({ tenantId: 'tenant-1', branchId: 'branch-1' });
    const file = new File(['raw-image'], 'tenda.png', { type: 'image/png' });

    await expect(api.uploadItemImage(file)).resolves.toEqual({
      image: '/uploads/item-images/tenant-1/upload-1/thumb.webp',
    });
    expect(fetch).toHaveBeenCalledWith('http://localhost:4000/api/items/images', expect.objectContaining({
      method: 'POST',
      body: expect.any(FormData),
      headers: expect.objectContaining({
        Authorization: 'Bearer token-1',
        'x-tenant-id': 'tenant-1',
        'x-branch-id': 'branch-1',
      }),
    }));
    expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('Content-Type');
  });

  it('resolves app upload paths against the API base URL', async () => {
    const api = await loadApi();

    expect(api.resolveApiAssetUrl('/uploads/item-images/tenant-1/item-1/thumb.webp'))
      .toBe('http://localhost:4000/uploads/item-images/tenant-1/item-1/thumb.webp');
  });

  it('keeps already absolute and inline image URLs unchanged', async () => {
    const api = await loadApi();

    expect(api.resolveApiAssetUrl('https://cdn.example.test/item.webp'))
      .toBe('https://cdn.example.test/item.webp');
    expect(api.resolveApiAssetUrl('data:image/png;base64,abc'))
      .toBe('data:image/png;base64,abc');
    expect(api.resolveApiAssetUrl('')).toBe('');
  });

  it('does not clear session or emit auth expiry on 401 when message is Invalid password', async () => {
    localStorage.setItem('avia_api_token', 'token-active');
    localStorage.setItem('avia_api_user', JSON.stringify({ id: 'user-1', role: 'kasir' }));
    fetch
      .mockResolvedValueOnce(jsonResponse(null, { ok: false, status: 401, message: 'Invalid password' }))
      .mockResolvedValueOnce(jsonResponse(null, { ok: false, status: 401, message: 'Invalid password' }));
    const expiredListener = vi.fn();
    window.addEventListener('avia-auth-expired', expiredListener);
    const api = await loadApi();

    await expect(api.verifyRentalDelete('rental-1', 'wrong')).rejects.toThrow('Invalid password');
    expect(api.getStoredSession()).toEqual({
      token: 'token-active',
      user: { id: 'user-1', role: 'kasir' },
    });
    expect(expiredListener).not.toHaveBeenCalled();

    const file = new File(['raw'], 'foto.png', { type: 'image/png' });
    await expect(api.uploadItemImage(file)).rejects.toThrow('Invalid password');
    expect(api.getStoredSession()).toEqual({
      token: 'token-active',
      user: { id: 'user-1', role: 'kasir' },
    });
    expect(expiredListener).not.toHaveBeenCalled();
  });

  it('normalizes rental subtotal and discount fields including legacy fallbacks', async () => {
    localStorage.setItem('avia_api_token', 'token-1');
    fetch.mockResolvedValue(jsonResponse([
      {
        id: 'r-percent',
        status: 'active',
        subtotal: 200000,
        total: 180000,
        discount: { type: 'percent', value: 10, amount: 20000 },
      },
      {
        id: 'r-legacy-discount',
        status: 'active',
        subtotal: null,
        total: 85000,
        discount: { type: 'NOMINAL', value: 15000, amount: 15000 },
      },
      {
        id: 'r-legacy-plain',
        status: 'returned',
        total: 50000,
      },
    ]));
    const api = await loadApi();

    await expect(api.fetchRentals()).resolves.toEqual([
      expect.objectContaining({
        id: 'r-percent',
        status: 'Active',
        subtotal: 200000,
        total: 180000,
        discount: { type: 'PERCENT', value: 10, amount: 20000 },
      }),
      expect.objectContaining({
        id: 'r-legacy-discount',
        status: 'Active',
        subtotal: 100000,
        total: 85000,
        discount: { type: 'NOMINAL', value: 15000, amount: 15000 },
      }),
      expect.objectContaining({
        id: 'r-legacy-plain',
        status: 'Returned',
        subtotal: 50000,
        total: 50000,
        discount: { type: 'NOMINAL', value: 0, amount: 0 },
      }),
    ]);
  });
});
