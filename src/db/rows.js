// @ts-check
/**
 * Rows of the database, as SQLite returns them: one type per table, used by the checked folders (tsconfig.json).
 * Only types: this file runs nothing. tests/151-types.test.js compares every column and every possible null with the migrations.
 *
 * @typedef {import('node:sqlite').DatabaseSync} Database
 *
 * @typedef {'active' | 'suspended' | 'shutdown'} Protection
 * @typedef {'buy' | 'sell'} Side
 * @typedef {'market' | 'limit' | 'stop'} OrderType
 * @typedef {'day' | 'gtc'} TimeInForce
 * @typedef {'created' | 'validated' | 'submitted' | 'accepted' | 'partially_filled' | 'filled' | 'rejected' | 'cancelled' | 'expired' | 'error'} OrderStatus
 */

/**
 * @typedef {object} RiskPolicyRow table risk_policies
 * @property {number} version
 * @property {string} policy_json
 * @property {string} actor
 * @property {string} reason
 * @property {string} created
 */

/**
 * @typedef {object} PortfolioRow table paper_portfolios
 * @property {string} id
 * @property {string} name
 * @property {'simulation'} mode
 * @property {string} currency
 * @property {number} initial_cash
 * @property {number} cash
 * @property {number} peak_equity
 * @property {Protection} protection
 * @property {string | null} protection_reason
 * @property {string | null} protection_since
 * @property {string} start_date
 * @property {string} last_session
 * @property {string | null} archived_at
 * @property {string} created
 * @property {string} updated
 */

/**
 * @typedef {object} OrderRow table paper_orders
 * @property {string} id
 * @property {string} portfolio_id
 * @property {string} client_order_id
 * @property {string} request_hash
 * @property {string} ticker
 * @property {Side} side
 * @property {OrderType} type
 * @property {number} quantity
 * @property {number} filled_quantity
 * @property {number | null} limit_price
 * @property {number | null} stop_price
 * @property {TimeInForce} time_in_force
 * @property {OrderStatus} status
 * @property {string} decision_date
 * @property {string | null} expires_on
 * @property {string | null} last_session
 * @property {number} attempts
 * @property {string | null} reason
 * @property {string} origin
 * @property {string | null} risk_json
 * @property {string} actor
 * @property {string} created
 * @property {string} updated
 */

/**
 * @typedef {object} FillRow table paper_fills
 * @property {string} id
 * @property {string} order_id
 * @property {string} portfolio_id
 * @property {string} ticker
 * @property {Side} side
 * @property {string} session_date
 * @property {number} quantity
 * @property {number} price
 * @property {number} fee
 * @property {number} slippage
 * @property {number} bar_close
 * @property {string} bar_source
 * @property {string} created
 * @property {number | null} tax null: recorded before the taxes were counted
 */

/**
 * @typedef {object} PositionRow table paper_positions
 * @property {string} portfolio_id
 * @property {string} ticker
 * @property {number} quantity
 * @property {number} cost_basis
 * @property {string} updated
 */

/**
 * @typedef {object} EquityRow table paper_equity
 * @property {string} portfolio_id
 * @property {string} date
 * @property {number} cash
 * @property {number} equity
 * @property {number} gross_exposure
 * @property {number} drawdown_pct
 * @property {number} stale_marks
 */

/**
 * @typedef {object} QuoteRow table quotes_daily
 * @property {string} id
 * @property {string} ticker
 * @property {string} date
 * @property {number | null} open
 * @property {number | null} high
 * @property {number | null} low
 * @property {number} close
 * @property {number | null} volume
 * @property {number | null} adj_close
 * @property {string} source
 * @property {number} schema_version
 * @property {string} created
 * @property {string} updated
 * @property {string | null} close_verified_at
 * @property {string | null} close_verification
 */

/**
 * @typedef {object} DividendRow table dividends
 * @property {string} id
 * @property {string} ticker
 * @property {number} fiscal_year
 * @property {string} label
 * @property {number} amount
 * @property {number | null} yield_pct
 * @property {string | null} announce_date
 * @property {string | null} ex_date
 * @property {string | null} pay_date
 * @property {string} currency
 * @property {string} status
 * @property {string} source
 * @property {number} schema_version
 * @property {string} created
 * @property {string} updated
 */

/**
 * @typedef {object} CompanyRow table companies, columns read by the checked folders
 * @property {string} ticker
 * @property {string} name
 * @property {string} sector
 * @property {string} currency
 * @property {string | null} isin
 */

/**
 * @typedef {object} ApiKeyRow table api_keys
 * @property {string} id
 * @property {string} name
 * @property {string} key_hash
 * @property {string} scopes_json
 * @property {number} active
 * @property {string} created
 * @property {string | null} revoked_at
 * @property {string | null} role
 * @property {string | null} last_used_at
 */

/**
 * @typedef {object} WebSessionRow table web_sessions
 * @property {string} id
 * @property {string} key_id
 * @property {string} created_at
 * @property {string} expires_at
 * @property {string | null} last_seen_at
 * @property {string | null} revoked_at
 * @property {string | null} revoked_reason
 * @property {string | null} user_agent
 * @property {string | null} ip_hash
 */

export {};
