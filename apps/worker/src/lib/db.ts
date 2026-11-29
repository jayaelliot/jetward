import { Meter } from "./meter.ts";

/** Thin typed helper over D1 prepared statements (ADR 0005). Atomic writes go through batch(). */
export type Arg = string | number | null;

export class Db {
  /**
   * The invocation's subrequest meter (lib/meter.ts). Every query below counts 1, a batch counts
   * 1 whatever its size. Statements from `stmt()` only count when sent through `batch()`, so never
   * call `.run()`/`.first()` on them directly.
   */
  constructor(
    readonly d1: D1Database,
    readonly meter: Meter = new Meter(),
  ) {}

  stmt(sql: string, ...args: Arg[]): D1PreparedStatement {
    return args.length ? this.d1.prepare(sql).bind(...args) : this.d1.prepare(sql);
  }

  first<T>(sql: string, ...args: Arg[]): Promise<T | null> {
    this.meter.spend();
    return this.stmt(sql, ...args).first<T>();
  }

  async all<T>(sql: string, ...args: Arg[]): Promise<T[]> {
    this.meter.spend();
    return (await this.stmt(sql, ...args).all<T>()).results;
  }

  run(sql: string, ...args: Arg[]): Promise<D1Result> {
    this.meter.spend();
    return this.stmt(sql, ...args).run();
  }

  batch(stmts: D1PreparedStatement[]): Promise<D1Result[]> {
    this.meter.spend();
    return this.d1.batch(stmts);
  }
}
