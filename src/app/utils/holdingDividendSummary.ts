import type { Holding } from "../data/mockData";
import { isMigratedHoldingDividendSummary, type PortfolioEvent } from "../services/portfolioEvents";

export interface HoldingDividendSummary {
  amount: number;
  count: number;
  countIncomplete: boolean;
  adjustedCostPrice: number | null;
}

const DIVIDEND_TYPES = new Set<PortfolioEvent["type"]>(["cash_dividend", "dividend_reinvest"]);
const WITHHOLDING_SUFFIX = ":withholding-tax";

export function holdingDisplayPnl(holding: Holding, dividendSummary?: HoldingDividendSummary | null) {
  const costPrice = dividendSummary?.adjustedCostPrice ?? holding.costPrice;
  const cost = holding.quantity * costPrice;
  const pnl = holding.quantity * holding.currentPrice - cost;
  return { costPrice, pnl, rate: cost > 0 ? pnl / cost : null };
}

export function summarizeHoldingDividends(
  holding: Holding,
  events: PortfolioEvent[],
  lastClosedAt?: string,
): HoldingDividendSummary | null {
  if (!(holding.market === "FUND" || holding.assetType === "fund" || holding.assetType === "stock" || holding.assetType === "etf")) {
    return null;
  }

  const actions = holding.corporateActions ?? [];
  const currentActionIds = new Set(actions.map((action) => action.id));
  const holdingEvents = events.filter((event) => {
    if (event.holdingId !== holding.id || event.currency !== holding.currency) return false;
    if (!lastClosedAt || (event.corporateActionId && currentActionIds.has(event.corporateActionId))) return true;
    const postingDate = isMigratedHoldingDividendSummary(event)
      ? event.createdAt.slice(0, 10)
      : (event.settlementDate ?? event.date);
    return postingDate > lastClosedAt;
  });
  const dividendEvents = [...new Map(holdingEvents.filter((event) => DIVIDEND_TYPES.has(event.type))
    .map((event) => [event.corporateActionId || event.id, event])).values()];
  const knownEvents = dividendEvents.filter((event) => (
    !isMigratedHoldingDividendSummary(event) && !/migrated cashdividendtotal summary/i.test(event.note ?? "")
  ));
  const sumDividendAmounts = (dividends: PortfolioEvent[]) => dividends.reduce((sum, event) => (
    Number.isFinite(event.amount) ? sum + Math.max(0, event.amount) : sum
  ), 0);
  const eventAmount = sumDividendAmounts(dividendEvents);
  const storedAmount = Number.isFinite(holding.cashDividendTotal)
    ? Math.max(0, holding.cashDividendTotal ?? 0)
    : 0;
  const amount = Math.max(storedAmount, eventAmount);
  if (!(amount > 0)) return null;

  const tolerance = Math.max(0.01, amount * 1e-8);
  const knownAmount = sumDividendAmounts(knownEvents);
  const cashByActionId = new Map<string, number>();
  const taxByActionId = new Map<string, number>();
  for (const action of actions) {
    if (action.type === "cash_dividend") cashByActionId.set(action.id, action.amount ?? 0);
    if (action.type === "tax") taxByActionId.set(action.id, action.amount ?? 0);
  }
  for (const event of holdingEvents) {
    if (!event.corporateActionId) continue;
    if (event.type === "cash_dividend") cashByActionId.set(event.corporateActionId, event.amount);
    if (event.type === "tax") taxByActionId.set(event.corporateActionId, event.amount);
  }
  // Reinvestment is recorded at its net amount, so only deduct tax paired with cash dividends.
  const withholding = [...cashByActionId].reduce((sum, [actionId, cash]) => {
    const tax = taxByActionId.get(`${actionId}${WITHHOLDING_SUFFIX}`) ?? 0;
    return Number.isFinite(cash) && Number.isFinite(tax) ? sum + Math.min(Math.max(0, cash), Math.abs(tax)) : sum;
  }, 0);
  const netAmount = Math.max(0, amount - withholding);
  let adjustedCostPrice = null;
  const bookCost = holding.costPrice * holding.quantity;
  if (netAmount > 0 && holding.quantity > 0 && Number.isFinite(bookCost) && bookCost > 0) {
    const adjustedCost = bookCost - netAmount;
    adjustedCostPrice = Math.abs(adjustedCost) <= bookCost * Number.EPSILON ? 0 : adjustedCost / holding.quantity;
  }
  return {
    amount,
    count: knownEvents.length,
    countIncomplete: dividendEvents.length !== knownEvents.length || knownAmount + tolerance < amount,
    adjustedCostPrice,
  };
}
