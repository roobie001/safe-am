export interface MockDbState {
  orders: Map<string, Record<string, unknown>>;
  secrets: Map<string, Record<string, unknown>>;
  failNextSecretUpdateMessage: string | null;
}

function getStore(): MockDbState {
  const g = globalThis as unknown as { __safeamMockDb?: MockDbState };
  if (!g.__safeamMockDb) {
    g.__safeamMockDb = {
      orders: new Map(),
      secrets: new Map(),
      failNextSecretUpdateMessage: null,
    };
  }
  return g.__safeamMockDb;
}

export function resetMockDb() {
  const store = getStore();
  store.orders.clear();
  store.secrets.clear();
  store.failNextSecretUpdateMessage = null;
}

export function setFailNextSecretUpdate(message: string | null) {
  getStore().failNextSecretUpdateMessage = message;
}

export function deleteMockSecret(id: string) {
  getStore().secrets.delete(id);
}

export function seedMockOrder(
  order: Record<string, unknown>,
  secret?: Record<string, unknown>
) {
  const store = getStore();
  const id = String(order.id);
  store.orders.set(id, { ...order });
  if (secret) {
    store.secrets.set(id, { order_id: id, ...secret });
  }
}

export function getMockOrder(id: string) {
  const row = getStore().orders.get(id);
  return row ? { ...row } : null;
}

export function getMockSecret(id: string) {
  const row = getStore().secrets.get(id);
  return row ? { ...row } : null;
}

type FilterFn = (row: Record<string, unknown>) => boolean;

function projectRow(row: Record<string, unknown>, selectClause: string | null) {
  if (!selectClause || selectClause.trim() === "*") {
    return { ...row };
  }
  const cols = selectClause
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  const projected: Record<string, unknown> = {};
  for (const col of cols) {
    projected[col] = row[col];
  }
  return projected;
}

class MockQueryBuilder {
  private table: "escrow_orders" | "escrow_order_secrets";
  private op: "select" | "insert" | "update" = "select";
  private selectClause: string | null = "*";
  private patch: Record<string, unknown> | null = null;
  private insertRows: Record<string, unknown>[] = [];
  private filters: FilterFn[] = [];
  private orderBy: { col: string; ascending: boolean } | null = null;

  constructor(table: "escrow_orders" | "escrow_order_secrets") {
    this.table = table;
  }

  select(columns = "*") {
    if (this.op === "select") {
      this.selectClause = columns;
    } else {
      this.selectClause = columns;
    }
    return this;
  }

  insert(values: Record<string, unknown> | Record<string, unknown>[]) {
    this.op = "insert";
    this.insertRows = Array.isArray(values) ? values : [values];
    return this;
  }

  update(patch: Record<string, unknown>) {
    this.op = "update";
    this.patch = { ...patch };
    return this;
  }

  eq(col: string, val: unknown) {
    this.filters.push((row) => row[col] === val);
    return this;
  }

  in(col: string, vals: unknown[]) {
    this.filters.push((row) => vals.includes(row[col]));
    return this;
  }

  is(col: string, val: unknown) {
    this.filters.push((row) =>
      val === null ? row[col] === null || row[col] === undefined : row[col] === val
    );
    return this;
  }

  ilike(col: string, pattern: string) {
    const clean = pattern.replace(/%/g, "").toLowerCase();
    this.filters.push((row) => String(row[col] ?? "").toLowerCase().includes(clean));
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.orderBy = { col, ascending: opts?.ascending !== false };
    return this;
  }

  private execute(): {
    data: Record<string, unknown>[] | null;
    error: { message: string; code?: string; details?: string; hint?: string } | null;
  } {
    const store = getStore();
    const map = this.table === "escrow_orders" ? store.orders : store.secrets;
    const keyField = this.table === "escrow_orders" ? "id" : "order_id";

    if (this.op === "insert") {
      const inserted: Record<string, unknown>[] = [];
      for (const row of this.insertRows) {
        const key = String(row[keyField] ?? "");
        const copy = { ...row };
        map.set(key, copy);
        inserted.push(projectRow(copy, this.selectClause));
      }
      return { data: inserted, error: null };
    }

    const matchingKeys: string[] = [];
    for (const [key, row] of map.entries()) {
      if (this.filters.every((fn) => fn(row))) {
        matchingKeys.push(key);
      }
    }

    if (this.op === "update" && this.patch) {
      if (
        this.table === "escrow_order_secrets" &&
        store.failNextSecretUpdateMessage
      ) {
        const message = store.failNextSecretUpdateMessage;
        store.failNextSecretUpdateMessage = null;
        return { data: null, error: { message } };
      }
      const updatedRows: Record<string, unknown>[] = [];
      for (const key of matchingKeys) {
        const current = map.get(key);
        if (!current) continue;
        const next = { ...current, ...this.patch };
        map.set(key, next);
        updatedRows.push(projectRow(next, this.selectClause));
      }
      return { data: updatedRows, error: null };
    }

    const selected = matchingKeys.map((k) => {
      const row = map.get(k)!;
      return projectRow(row, this.selectClause);
    });

    if (this.orderBy) {
      const { col, ascending } = this.orderBy;
      selected.sort((a, b) => {
        const av = String(a[col] ?? "");
        const bv = String(b[col] ?? "");
        return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }

    return { data: selected, error: null };
  }

  async maybeSingle() {
    const res = this.execute();
    if (res.error) return { data: null, error: res.error };
    const first = res.data?.[0] ?? null;
    return { data: first, error: null };
  }

  async single() {
    const res = this.execute();
    if (res.error) return { data: null, error: res.error };
    const first = res.data?.[0] ?? null;
    if (!first) {
      return { data: null, error: { message: "Row not found", code: "PGRST116" } };
    }
    return { data: first, error: null };
  }

  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: { data: Record<string, unknown>[] | null; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ) {
    return Promise.resolve(this.execute() as { data: Record<string, unknown>[] | null; error: null }).then(
      onfulfilled,
      onrejected
    );
  }
}

export function getSupabaseAdmin() {
  return {
    from(table: "escrow_orders" | "escrow_order_secrets") {
      return new MockQueryBuilder(table);
    },
  };
}
