/** An instantaneous operating point asserts simultaneous delivered power, not a
 * time horizon, battery autonomy, recharge trajectory or zero idle consumption.
 * This contract is shared by official and sandbox evaluation; authority is a
 * separate injected concern. Default callers retain the scheduled proof scope. */
export interface OperatingPointIntent {
  readonly version: 'engineering-operating-point.v1';
  readonly ac_supply?: 'inversion' | 'shore_transfer';
  readonly coincident_load_ids: readonly string[];
  readonly external_supplies: readonly {
    readonly domain_id: string;
    readonly voltage_v: number;
    readonly current_limit_a: number;
    readonly power_limit_w: number;
    readonly assumption_id: string;
  }[];
}
