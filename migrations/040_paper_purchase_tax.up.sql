-- Taxes on share purchases in the simulated portfolio (docs/PURCHASE-TAXES.md), apart from the broker fee.
-- NULL: fill recorded before the taxes were counted. Unknown is not zero, and past cash is not rewritten.
ALTER TABLE paper_fills ADD COLUMN tax REAL CHECK (tax IS NULL OR tax >= 0);
