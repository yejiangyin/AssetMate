import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createHolding } from "../testUtils";
import type { PortfolioEvent } from "../services/portfolioEvents";
import { holdingDisplayPnl, summarizeHoldingDividends } from "./holdingDividendSummary";

function dividendEvent(patch: Partial<PortfolioEvent>): PortfolioEvent {
  return {
    id: "div-1",
    holdingId: "h1",
    date: "2026-08-01",
    type: "cash_dividend",
    amount: 10,
    amountInBase: 10,
    currency: "CNY",
    source: "auto",
    createdAt: "2026-08-01T00:00:00.000Z",
    ...patch,
  };
}

describe("holding dividend summary", () => {
  test("counts distinct cash and reinvested distributions", () => {
    const holding = createHolding({ id: "h1", market: "A", assetType: "stock", currency: "CNY", cashDividendTotal: 30 });
    const summary = summarizeHoldingDividends(holding, [
      dividendEvent({ id: "event-a", corporateActionId: "corp-a", amount: 10 }),
      dividendEvent({ id: "event-b", corporateActionId: "corp-b", type: "dividend_reinvest", amount: 20 }),
    ]);
    assert.deepEqual(summary, { amount: 30, count: 2, countIncomplete: false, adjustedCostPrice: 97 });
  });

  test("does not invent a count for a migrated aggregate", () => {
    const holding = createHolding({ id: "h1", market: "A", assetType: "stock", currency: "CNY", cashDividendTotal: 50 });
    const summary = summarizeHoldingDividends(holding, [
      dividendEvent({ id: "migration:cash-dividend-summary:h1:2026-08-01:50:50", amount: 50, source: "migration", note: "Corrected note" }),
    ]);
    assert.deepEqual(summary, { amount: 50, count: 0, countIncomplete: true, adjustedCostPrice: 95 });
  });

  test("deducts withholding from cash and uses the recorded net amount for reinvestment", () => {
    const holding = createHolding({ currency: "CNY", quantity: 100, costPrice: 10 });
    const cash = dividendEvent({ id: "cash", corporateActionId: "cash", amount: 100 });
    const summary = summarizeHoldingDividends(holding, [
      cash,
      { ...cash, id: "migrated-copy" },
      dividendEvent({ id: "cash-tax", corporateActionId: "cash:withholding-tax", type: "tax", amount: -20 }),
      dividendEvent({ id: "reinvest", corporateActionId: "reinvest", type: "dividend_reinvest", amount: 40 }),
      dividendEvent({ id: "reinvest-tax", corporateActionId: "reinvest:withholding-tax", type: "tax", amount: -10 }),
      dividendEvent({ id: "sell-tax", corporateActionId: "sell-tax", type: "tax", amount: -5 }),
    ]);
    assert.deepEqual(summary, { amount: 140, count: 2, countIncomplete: false, adjustedCostPrice: 8.8 });
    assert.equal(holding.costPrice, 10);
  });

  test("uses retained holding actions to recognize withheld tax after event compaction", () => {
    const holding = createHolding({ currency: "CNY", quantity: 10, costPrice: 2, cashDividendTotal: 50, corporateActions: [
      { id: "cash", type: "cash_dividend", date: "2026-08-01", amount: 50 },
      { id: "cash:withholding-tax", type: "tax", date: "2026-08-01", amount: -10 },
    ] });
    assert.equal(summarizeHoldingDividends(holding, [])?.adjustedCostPrice, -2);
  });

  test("excludes dividends from a prior full close when a pending purchase reuses the holding id", () => {
    const holding = createHolding({ currency: "CNY", cashDividendTotal: 0 });
    const oldDividend = dividendEvent({ id: "old", date: "2026-08-01", settlementDate: "2026-08-04" });
    assert.equal(summarizeHoldingDividends(holding, [oldDividend], "2026-08-04"), null);
    const newDividend = dividendEvent({ id: "new", date: "2026-08-05", amount: 20 });
    assert.equal(summarizeHoldingDividends(holding, [oldDividend, newDividend], "2026-08-04")?.adjustedCostPrice, 98);
    assert.equal(summarizeHoldingDividends({ ...holding, quantity: 0 }, [newDividend])?.adjustedCostPrice, null);
  });
});

describe("displayed holding P/L", () => {
  test("uses the dividend-adjusted cost for both P/L and return rate", () => {
    const holding = createHolding({
      market: "A", symbol: "600900", currency: "CNY", quantity: 5000,
      costPrice: 26.035, currentPrice: 30.94, cashDividendTotal: 3950,
    });
    const display = holdingDisplayPnl(holding, summarizeHoldingDividends(holding, []));
    assert.equal(display.costPrice.toFixed(4), "25.2450");
    assert.equal(display.pnl.toFixed(2), "28475.00");
    assert.equal(((display.rate ?? NaN) * 100).toFixed(2), "22.56");
    assert.equal(holdingDisplayPnl(holding).pnl.toFixed(2), "24525.00");
  });

  test("shows the amount without a percentage when dividends cover the whole cost", () => {
    const holding = createHolding({ quantity: 10, costPrice: 2, currentPrice: 3, cashDividendTotal: 30 });
    assert.deepEqual(holdingDisplayPnl(holding, summarizeHoldingDividends(holding, [])), {
      costPrice: -1, pnl: 40, rate: null,
    });
  });

  test("treats a fully recovered decimal cost as zero", () => {
    const holding = createHolding({ quantity: 3, costPrice: 0.1, currentPrice: 0.2, cashDividendTotal: 0.3 });
    const display = holdingDisplayPnl(holding, summarizeHoldingDividends(holding, []));
    assert.equal(display.costPrice, 0);
    assert.equal(display.rate, null);
    assert.equal(display.pnl.toFixed(2), "0.60");
  });
});
